import { and, asc, count, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { awards, emailTemplates, groups, posts, ranks, reports, threads, upgrades, userAwards, users, warningLevels, wordFilters } from "@/db/schema";
import { colorSchema } from "@/lib/validation";
import { AppError, NotFoundError, type Ctx } from "../ctx";
import type { Viewer } from "../session";
import { runBatch } from "../batch";
import { auditStmt } from "../audit";
import { DEFAULT_SETTINGS, getSettings, saveSettings, settingsSchema, type SiteSettings } from "../settings";
import { DEFAULT_TEMPLATES, TEMPLATE_KEYS, fillTemplate, sendEmail, siteUrl, textToHtml, type TemplateKey } from "../email";
import { invalidateWordFilters } from "./content";
import { requireAdmin } from "./moderation";
import { deleteObject, uploadImage } from "./uploads";

const id = z.coerce.number().int().positive();

async function audited(ctx: Ctx, viewer: Viewer, action: string, type: string, targetId: number | null, details: Record<string, unknown> = {}) {
  await auditStmt(ctx, viewer.user!.id, action, type, targetId, details).run();
}

/* ─────────────── Ranks ─────────────── */

const rankSchema = z.object({
  title: z.string().trim().min(1, "Enter a title.").max(40),
  minPosts: z.coerce.number().int().min(0).max(10_000_000),
  stars: z.coerce.number().int().min(0).max(10),
  color: colorSchema,
});

export async function saveRank(ctx: Ctx, viewer: Viewer, rankId: number | null, input: unknown) {
  requireAdmin(viewer);
  const data = rankSchema.parse(input);
  if (rankId) {
    const r = await ctx.db.update(ranks).set(data).where(eq(ranks.id, rankId)).returning({ id: ranks.id });
    if (!r.length) throw new NotFoundError("Rank not found.");
  } else rankId = (await ctx.db.insert(ranks).values(data).returning({ id: ranks.id }).get()).id;
  await audited(ctx, viewer, "admin.rank.save", "rank", rankId, data);
}

export async function deleteRank(ctx: Ctx, viewer: Viewer, rankId: number) {
  requireAdmin(viewer);
  await ctx.db.delete(ranks).where(eq(ranks.id, id.parse(rankId))).run();
  await audited(ctx, viewer, "admin.rank.delete", "rank", rankId);
}

/* ─────────────── Awards ─────────────── */

const awardSchema = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(60),
  description: z.string().trim().max(300).default(""),
  icon: z.string().trim().min(1, "Enter an emoji.").max(8),
});

export async function saveAward(ctx: Ctx, viewer: Viewer, awardId: number | null, input: unknown, image: File | null) {
  requireAdmin(viewer);
  const data = awardSchema.parse(input);
  if (awardId) {
    const r = await ctx.db.update(awards).set(data).where(eq(awards.id, awardId)).returning();
    if (!r.length) throw new NotFoundError("Award not found.");
  } else awardId = (await ctx.db.insert(awards).values(data).returning({ id: awards.id }).get()).id;
  if (image && image.size > 0) {
    const old = await ctx.db.select({ k: awards.imageKey }).from(awards).where(eq(awards.id, awardId)).get();
    const key = await uploadImage(ctx, "awards", awardId, image, 256 * 1024);
    await ctx.db.update(awards).set({ imageKey: key }).where(eq(awards.id, awardId)).run();
    await deleteObject(ctx, old?.k);
  }
  await audited(ctx, viewer, "admin.award.save", "award", awardId, data);
  return awardId;
}

export async function deleteAward(ctx: Ctx, viewer: Viewer, awardId: number) {
  requireAdmin(viewer);
  const a = await ctx.db.select().from(awards).where(eq(awards.id, awardId)).get();
  if (!a) throw new NotFoundError("Award not found.");
  await runBatch(ctx.db, [ctx.db.delete(awards).where(eq(awards.id, awardId)), auditStmt(ctx, viewer.user!.id, "admin.award.delete", "award", awardId, { name: a.name })]);
  await deleteObject(ctx, a.imageKey);
}

export async function listAwardsWithCounts(ctx: Ctx) {
  const [list, counts] = await Promise.all([
    ctx.db.select().from(awards).orderBy(asc(awards.name)),
    ctx.db.select({ awardId: userAwards.awardId, n: count() }).from(userAwards).groupBy(userAwards.awardId),
  ]);
  const byId = new Map(counts.map((c) => [c.awardId, c.n]));
  return list.map((a) => ({ ...a, holders: byId.get(a.id) ?? 0 }));
}

/* ─────────────── Upgrades ─────────────── */

const upgradeSchema = z.object({
  title: z.string().trim().min(1, "Enter a title.").max(80),
  description: z.string().trim().max(500).default(""),
  groupId: id,
  price: z.coerce.number().int().min(0).max(100_000_000),
  durationDays: z.coerce.number().int().min(1).max(36500).nullable(),
  isActive: z.boolean(),
  sortOrder: z.coerce.number().int().min(-1000).max(1000).default(0),
});

export async function saveUpgrade(ctx: Ctx, viewer: Viewer, upgradeId: number | null, input: unknown) {
  requireAdmin(viewer);
  const data = upgradeSchema.parse(input);
  const g = await ctx.db.select().from(groups).where(eq(groups.id, data.groupId)).get();
  if (!g || g.isAdmin || g.isModerator || g.isBanned) throw new AppError("Choose a regular (non-staff, non-banned) group for upgrades.");
  if (upgradeId) {
    const r = await ctx.db.update(upgrades).set(data).where(eq(upgrades.id, upgradeId)).returning({ id: upgrades.id });
    if (!r.length) throw new NotFoundError("Upgrade not found.");
  } else upgradeId = (await ctx.db.insert(upgrades).values(data).returning({ id: upgrades.id }).get()).id;
  await audited(ctx, viewer, "admin.upgrade.save", "upgrade", upgradeId, data);
}

export async function deleteUpgrade(ctx: Ctx, viewer: Viewer, upgradeId: number) {
  requireAdmin(viewer);
  // Purchases keep their history; deactivate instead of deleting when an upgrade was ever sold.
  await ctx.db.update(upgrades).set({ isActive: false }).where(eq(upgrades.id, upgradeId)).run();
  await audited(ctx, viewer, "admin.upgrade.disable", "upgrade", upgradeId);
}

/* ─────────────── Warning levels ─────────────── */

const levelSchema = z
  .object({
    points: z.coerce.number().int().min(1).max(1000),
    action: z.enum(["mute", "temp_ban", "perm_ban"]),
    durationHours: z.coerce.number().int().min(1).max(24 * 3650).nullable(),
  })
  .refine((d) => d.action === "perm_ban" || d.durationHours != null, { message: "Mutes and temporary bans need a duration.", path: ["durationHours"] });

export async function saveWarningLevel(ctx: Ctx, viewer: Viewer, levelId: number | null, input: unknown) {
  requireAdmin(viewer);
  const data = levelSchema.parse(input);
  const values = { ...data, durationHours: data.action === "perm_ban" ? null : data.durationHours };
  if (levelId) await ctx.db.update(warningLevels).set(values).where(eq(warningLevels.id, levelId)).run();
  else levelId = (await ctx.db.insert(warningLevels).values(values).returning({ id: warningLevels.id }).get()).id;
  await audited(ctx, viewer, "admin.warning_level.save", "warning_level", levelId, values);
}

export async function deleteWarningLevel(ctx: Ctx, viewer: Viewer, levelId: number) {
  requireAdmin(viewer);
  await ctx.db.delete(warningLevels).where(eq(warningLevels.id, levelId)).run();
  await audited(ctx, viewer, "admin.warning_level.delete", "warning_level", levelId);
}

/* ─────────────── Word filters ─────────────── */

const filterSchema = z.object({
  find: z.string().trim().min(1, "Enter a word.").max(100).regex(/^[^\s]+$/, "One word (use * as a wildcard)."),
  replacement: z.string().max(100).default("****"),
});

export async function saveWordFilter(ctx: Ctx, viewer: Viewer, filterId: number | null, input: unknown) {
  requireAdmin(viewer);
  const data = filterSchema.parse(input);
  if (filterId) await ctx.db.update(wordFilters).set(data).where(eq(wordFilters.id, filterId)).run();
  else filterId = (await ctx.db.insert(wordFilters).values(data).returning({ id: wordFilters.id }).get()).id;
  invalidateWordFilters(ctx);
  await audited(ctx, viewer, "admin.word_filter.save", "word_filter", filterId, data);
}

export async function deleteWordFilter(ctx: Ctx, viewer: Viewer, filterId: number) {
  requireAdmin(viewer);
  await ctx.db.delete(wordFilters).where(eq(wordFilters.id, filterId)).run();
  invalidateWordFilters(ctx);
  await audited(ctx, viewer, "admin.word_filter.delete", "word_filter", filterId);
}

/* ─────────────── Settings ─────────────── */

type Shape = typeof settingsSchema.shape;

/** Converts the settings form into typed values using the schema's field types. */
export function parseSettingsForm(form: FormData): Partial<SiteSettings> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(settingsSchema.shape) as (keyof Shape)[]) {
    const def = DEFAULT_SETTINGS[key];
    const raw = form.get(key);
    if (typeof def === "boolean") out[key] = raw === "on";
    else if (raw === null) continue;
    else if (typeof def === "number") out[key] = raw === "" ? NaN : Number(raw);
    else if (Array.isArray(def))
      out[key] = String(raw)
        .split(/[,\s]+/)
        .map((s) => s.trim().toLowerCase().replace(/^\./, ""))
        .filter(Boolean);
    else out[key] = String(raw);
  }
  return out as Partial<SiteSettings>;
}

export async function updateSettings(ctx: Ctx, viewer: Viewer, patch: Partial<SiteSettings>) {
  requireAdmin(viewer);
  const before = await getSettings(ctx);
  await saveSettings(ctx, patch);
  const changed = Object.keys(patch).filter((k) => JSON.stringify(before[k as keyof SiteSettings]) !== JSON.stringify(patch[k as keyof SiteSettings]));
  await audited(ctx, viewer, "settings.update", "settings", null, { changed });
}

/* ─────────────── Email templates ─────────────── */

const templateSchema = z.object({
  subject: z.string().trim().min(1, "Enter a subject.").max(200),
  body: z.string().trim().min(1, "Enter a body.").max(10000),
});

export async function saveTemplate(ctx: Ctx, viewer: Viewer, key: string, input: unknown) {
  requireAdmin(viewer);
  const k = z.enum(TEMPLATE_KEYS).parse(key);
  const data = templateSchema.parse(input);
  const missing = DEFAULT_TEMPLATES[k].vars.filter((v) => (v === "link" || v === "items") && !data.body.includes(`{{${v}}}`));
  if (missing.length) throw new AppError(`The body must include ${missing.map((m) => `{{${m}}}`).join(", ")}.`);
  await ctx.db.insert(emailTemplates).values({ key: k, ...data }).onConflictDoUpdate({ target: emailTemplates.key, set: data }).run();
  await audited(ctx, viewer, "admin.email_template.save", "email_template", null, { key: k });
}

export async function resetTemplate(ctx: Ctx, viewer: Viewer, key: string) {
  requireAdmin(viewer);
  const k = z.enum(TEMPLATE_KEYS).parse(key);
  await ctx.db.delete(emailTemplates).where(eq(emailTemplates.key, k)).run();
  await audited(ctx, viewer, "admin.email_template.reset", "email_template", null, { key: k });
}

/** Sends the (unsaved or saved) template to the admin's own address with sample values. */
export async function sendTestTemplate(ctx: Ctx, viewer: Viewer, settings: SiteSettings, key: string, input: unknown) {
  requireAdmin(viewer);
  const k = z.enum(TEMPLATE_KEYS).parse(key) as TemplateKey;
  const data = templateSchema.parse(input);
  const sample: Record<string, string> = {
    site_name: settings.siteName,
    username: viewer.user!.username,
    link: `${siteUrl(ctx)}/`,
    title: "Sample notification",
    message: "This is a sample message.",
    items: "• Sample thread — 3 new posts\n  " + `${siteUrl(ctx)}/`,
    settings_link: `${siteUrl(ctx)}/settings/notifications`,
  };
  const text = fillTemplate(data.body, sample);
  try {
    await sendEmail(ctx, { to: viewer.user!.email, subject: `[TEST] ${fillTemplate(data.subject, sample)}`, text, html: textToHtml(text, settings.siteName) });
  } catch (e) {
    // Surface the provider's error to the admin; this is the point of a test send.
    throw new AppError(e instanceof Error ? e.message : "Email send failed.");
  }
  return viewer.user!.email;
}

/* ─────────────── Dashboard ─────────────── */

export async function dashboardStats(ctx: Ctx) {
  const dayAgo = ctx.now() - 86400_000;
  const [usersN, newUsers, threadsN, postsN, postsToday, pending, openReports, unverified] = await Promise.all([
    ctx.db.select({ n: count() }).from(users).where(isNull(users.deletedAt)).get(),
    ctx.db.select({ n: count() }).from(users).where(and(gt(users.createdAt, dayAgo), isNull(users.deletedAt))).get(),
    ctx.db.select({ n: count() }).from(threads).where(eq(threads.status, "visible")).get(),
    ctx.db.select({ n: count() }).from(posts).where(eq(posts.status, "visible")).get(),
    ctx.db.select({ n: count() }).from(posts).where(gt(posts.createdAt, dayAgo)).get(),
    ctx.db.select({ n: count() }).from(posts).where(eq(posts.status, "pending")).get(),
    ctx.db.select({ n: count() }).from(reports).where(eq(reports.status, "open")).get(),
    ctx.db.select({ n: count() }).from(users).where(and(isNull(users.emailVerifiedAt), isNull(users.deletedAt))).get(),
  ]);
  const recent = await ctx.db
    .select({ id: users.id, username: users.username, email: users.email, createdAt: users.createdAt, verified: sql<number>`${users.emailVerifiedAt} IS NOT NULL` })
    .from(users)
    .where(isNull(users.deletedAt))
    .orderBy(sql`${users.id} DESC`)
    .limit(10);
  return {
    users: usersN?.n ?? 0,
    newUsers: newUsers?.n ?? 0,
    threads: threadsN?.n ?? 0,
    posts: postsN?.n ?? 0,
    postsToday: postsToday?.n ?? 0,
    pending: pending?.n ?? 0,
    openReports: openReports?.n ?? 0,
    unverified: unverified?.n ?? 0,
    recent,
  };
}
