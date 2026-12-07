import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { bans, groups, ipLogs, posts, users, warningLevels, warnings, type User } from "@/db/schema";
import { GROUP } from "@/lib/constants";
import { AppError, ForbiddenError, NotFoundError, type Ctx } from "../ctx";
import { viewerForUser, type Viewer } from "../session";
import { runBatch, type Stmt } from "../batch";
import { auditStmt } from "../audit";
import { notify } from "./notify";
import { requireAdmin, requireMod, type StaffViewer } from "./moderation";

const HOUR = 3600_000;

async function loadTarget(ctx: Ctx, viewer: StaffViewer, userId: number) {
  const target = await ctx.db.select().from(users).where(eq(users.id, userId)).get();
  if (!target || target.deletedAt) throw new NotFoundError("Member not found.");
  if (target.id === viewer.user.id) throw new AppError("You cannot moderate yourself.");
  const tv = await viewerForUser(ctx, target);
  // Moderators cannot act on other staff; admins can act on moderators but not other admins.
  if (tv.perms.isAdmin) throw new ForbiddenError("Administrators cannot be moderated.");
  if (tv.perms.isModerator && !viewer.perms.isAdmin) throw new ForbiddenError("Only administrators can moderate staff.");
  return target;
}

/* ─────────────── Warnings ─────────────── */

export const warnSchema = z.object({
  points: z.coerce.number().int().min(1, "At least 1 point.").max(100),
  reason: z.string().trim().min(3, "Give a reason.").max(500),
  expiresDays: z.coerce.number().int().min(0).max(3650).default(30), // 0 = never
  postId: z.coerce.number().int().positive().optional().catch(undefined),
});

/** Sum of a member's active (not revoked, not expired) warning points. */
export async function activeWarningPoints(ctx: Ctx, userId: number) {
  const r = await ctx.db
    .select({ n: sql<number>`coalesce(sum(${warnings.points}), 0)` })
    .from(warnings)
    .where(and(eq(warnings.userId, userId), isNull(warnings.revokedAt), or(isNull(warnings.expiresAt), gt(warnings.expiresAt, ctx.now()))))
    .get();
  return r?.n ?? 0;
}

async function storePoints(ctx: Ctx, userId: number) {
  const pts = await activeWarningPoints(ctx, userId);
  await ctx.db.update(users).set({ warningPoints: pts }).where(eq(users.id, userId)).run();
  return pts;
}

export async function warnUser(ctx: Ctx, viewer: Viewer, userId: number, input: unknown) {
  requireMod(viewer);
  const target = await loadTarget(ctx, viewer, userId);
  const data = warnSchema.parse(input);
  const now = ctx.now();
  const before = target.warningPoints;
  await runBatch(ctx.db, [
    ctx.db.insert(warnings).values({ userId, issuedBy: viewer.user.id, points: data.points, reason: data.reason, postId: data.postId ?? null, createdAt: now, expiresAt: data.expiresDays ? now + data.expiresDays * 24 * HOUR : null }),
    auditStmt(ctx, viewer.user.id, "user.warn", "user", userId, { points: data.points, reason: data.reason }),
  ]);
  const after = await storePoints(ctx, userId);
  await notify(ctx, { userId, type: "warning", actorId: viewer.user.id, postId: data.postId ?? null, text: `You received a warning (${data.points} points): ${data.reason}` });
  const applied = await applyWarningLevels(ctx, viewer, target, before, after);
  return { points: after, applied };
}

/**
 * Applies the strongest warning-level action whose threshold was crossed by this warning:
 * mute (no posting/PMs/shouts/rep), temporary ban or permanent ban.
 */
async function applyWarningLevels(ctx: Ctx, viewer: StaffViewer, target: User, before: number, after: number) {
  const levels = await ctx.db.select().from(warningLevels).orderBy(desc(warningLevels.points));
  const crossed = levels.find((l) => after >= l.points && before < l.points);
  if (!crossed) return null;
  const reason = `Automatic: reached ${after} warning points.`;
  if (crossed.action === "mute") {
    const until = ctx.now() + (crossed.durationHours ?? 24) * HOUR;
    await muteUser(ctx, viewer, target.id, { hours: crossed.durationHours ?? 24, reason }, true);
    return { action: "mute", until };
  }
  await banUser(ctx, viewer, target.id, { reason, hours: crossed.action === "temp_ban" ? (crossed.durationHours ?? 168) : 0 }, true);
  return { action: crossed.action };
}

export async function revokeWarning(ctx: Ctx, viewer: Viewer, warningId: number) {
  requireMod(viewer);
  const w = await ctx.db.select().from(warnings).where(eq(warnings.id, warningId)).get();
  if (!w || w.revokedAt) throw new NotFoundError("Warning not found.");
  await loadTarget(ctx, viewer, w.userId);
  await runBatch(ctx.db, [
    ctx.db.update(warnings).set({ revokedAt: ctx.now(), revokedBy: viewer.user.id }).where(eq(warnings.id, warningId)),
    auditStmt(ctx, viewer.user.id, "user.warn_revoke", "user", w.userId, { warningId, points: w.points }),
  ]);
  return storePoints(ctx, w.userId);
}

export async function listWarnings(ctx: Ctx, userId: number) {
  return ctx.db
    .select({ warning: warnings, issuer: users.username })
    .from(warnings)
    .leftJoin(users, eq(users.id, warnings.issuedBy))
    .where(eq(warnings.userId, userId))
    .orderBy(desc(warnings.createdAt));
}

/* ─────────────── Mutes ─────────────── */

const muteSchema = z.object({ hours: z.coerce.number().int().min(1).max(24 * 365), reason: z.string().trim().min(3, "Give a reason.").max(500) });

export async function muteUser(ctx: Ctx, viewer: Viewer, userId: number, input: unknown, skipTargetCheck = false) {
  requireMod(viewer);
  if (!skipTargetCheck) await loadTarget(ctx, viewer, userId);
  const data = muteSchema.parse(input);
  const until = ctx.now() + data.hours * HOUR;
  await runBatch(ctx.db, [
    ctx.db.update(users).set({ mutedUntil: until }).where(eq(users.id, userId)),
    auditStmt(ctx, viewer.user.id, "user.mute", "user", userId, { hours: data.hours, reason: data.reason }),
  ]);
  await notify(ctx, { userId, type: "moderation", actorId: viewer.user.id, text: `You are muted for ${data.hours} hours: ${data.reason}` });
  return until;
}

export async function unmuteUser(ctx: Ctx, viewer: Viewer, userId: number) {
  requireMod(viewer);
  await loadTarget(ctx, viewer, userId);
  await runBatch(ctx.db, [ctx.db.update(users).set({ mutedUntil: null }).where(eq(users.id, userId)), auditStmt(ctx, viewer.user.id, "user.unmute", "user", userId)]);
}

/* ─────────────── Bans ─────────────── */

const banSchema = z.object({ reason: z.string().trim().min(3, "Give a reason (it is shown to the member).").max(500), hours: z.coerce.number().int().min(0).max(24 * 3650) });

/** Bans a member (hours = 0 → permanent). The member keeps read access and sees the reason. */
export async function banUser(ctx: Ctx, viewer: Viewer, userId: number, input: unknown, skipTargetCheck = false) {
  requireMod(viewer);
  const target = skipTargetCheck ? (await ctx.db.select().from(users).where(eq(users.id, userId)).get())! : await loadTarget(ctx, viewer, userId);
  const data = banSchema.parse(input);
  const now = ctx.now();
  const active = await ctx.db.select().from(bans).where(and(eq(bans.userId, userId), isNull(bans.liftedAt))).orderBy(desc(bans.id)).get();
  const previousGroupId = active ? active.previousGroupId : target.groupId === GROUP.BANNED ? GROUP.MEMBER : target.groupId;
  const stmts: Stmt[] = [];
  if (active) stmts.push(ctx.db.update(bans).set({ liftedAt: now, liftedBy: viewer.user.id }).where(eq(bans.id, active.id)));
  stmts.push(
    ctx.db.insert(bans).values({ userId, reason: data.reason, bannedBy: viewer.user.id, previousGroupId, createdAt: now, expiresAt: data.hours ? now + data.hours * HOUR : null }),
    ctx.db.update(users).set({ groupId: GROUP.BANNED }).where(eq(users.id, userId)),
    auditStmt(ctx, viewer.user.id, "user.ban", "user", userId, { reason: data.reason, hours: data.hours }),
  );
  await runBatch(ctx.db, stmts);
}

export async function liftBan(ctx: Ctx, viewer: Viewer | null, userId: number, systemNote?: string) {
  if (viewer) requireMod(viewer);
  const active = await ctx.db.select().from(bans).where(and(eq(bans.userId, userId), isNull(bans.liftedAt))).orderBy(desc(bans.id)).all();
  if (!active.length) throw new NotFoundError("This member is not banned.");
  const restore = active[active.length - 1].previousGroupId;
  const groupExists = await ctx.db.select({ id: groups.id }).from(groups).where(eq(groups.id, restore)).get();
  const actorId = viewer?.user?.id ?? null;
  await runBatch(ctx.db, [
    ctx.db.update(bans).set({ liftedAt: ctx.now(), liftedBy: actorId }).where(and(eq(bans.userId, userId), isNull(bans.liftedAt))),
    ctx.db.update(users).set({ groupId: groupExists ? restore : GROUP.MEMBER }).where(and(eq(users.id, userId), eq(users.groupId, GROUP.BANNED))),
    auditStmt(ctx, actorId, "user.unban", "user", userId, systemNote ? { note: systemNote } : {}),
  ]);
  await notify(ctx, { userId, type: "moderation", actorId, text: "Your ban has been lifted. Welcome back." });
}

export async function listBans(ctx: Ctx, activeOnly = true) {
  return ctx.db
    .select({ ban: bans, username: users.username, by: sql<string | null>`(SELECT username FROM users b WHERE b.id = ${bans.bannedBy})` })
    .from(bans)
    .innerJoin(users, eq(users.id, bans.userId))
    .where(activeOnly ? isNull(bans.liftedAt) : undefined)
    .orderBy(desc(bans.createdAt))
    .limit(200);
}

/* ─────────────── Cron ─────────────── */

/** Lifts expired bans and refreshes stored warning points as warnings expire. */
export async function runDisciplineMaintenance(ctx: Ctx) {
  const now = ctx.now();
  const expired = await ctx.db
    .select({ userId: bans.userId })
    .from(bans)
    .where(and(isNull(bans.liftedAt), isNotNull(bans.expiresAt), lte(bans.expiresAt, now)));
  for (const b of expired) {
    // Only lift when no other active (permanent or longer) ban remains.
    const other = await ctx.db
      .select({ id: bans.id })
      .from(bans)
      .where(and(eq(bans.userId, b.userId), isNull(bans.liftedAt), or(isNull(bans.expiresAt), gt(bans.expiresAt, now))))
      .get();
    if (!other) await liftBan(ctx, null, b.userId, "Ban expired").catch((e) => console.error("lift ban failed", e));
  }
  const withPoints = await ctx.db.select({ id: users.id }).from(users).where(gt(users.warningPoints, 0)).limit(1000);
  for (const u of withPoints) await storePoints(ctx, u.id);
  await ctx.db.update(users).set({ mutedUntil: null }).where(and(isNotNull(users.mutedUntil), lte(users.mutedUntil, now))).run();
}

/* ─────────────── IP logs (admins only) ─────────────── */

export async function ipLookupForUser(ctx: Ctx, viewer: Viewer, userId: number) {
  requireAdmin(viewer);
  const logs = await ctx.db
    .select({ ip: ipLogs.ip, n: sql<number>`count(*)`, last: sql<number>`max(${ipLogs.createdAt})`, actions: sql<string>`group_concat(DISTINCT ${ipLogs.action})` })
    .from(ipLogs)
    .where(eq(ipLogs.userId, userId))
    .groupBy(ipLogs.ip)
    .orderBy(desc(sql`max(${ipLogs.createdAt})`))
    .limit(100);
  const ips = logs.map((l) => l.ip);
  const shared = ips.length
    ? await ctx.db
        .selectDistinct({ id: users.id, username: users.username, ip: ipLogs.ip })
        .from(ipLogs)
        .innerJoin(users, eq(users.id, ipLogs.userId))
        .where(and(inArray(ipLogs.ip, ips), ne(ipLogs.userId, userId)))
        .limit(100)
    : [];
  const u = await ctx.db.select({ registerIp: users.registerIp }).from(users).where(eq(users.id, userId)).get();
  return { registerIp: u?.registerIp ?? null, logs, shared };
}

export async function ipLookup(ctx: Ctx, viewer: Viewer, ip: string) {
  requireAdmin(viewer);
  const clean = z.string().trim().min(3).max(64).regex(/^[0-9a-fA-F:.]+$/, "Enter an IP address.").parse(ip);
  const fromLogs = await ctx.db
    .select({ id: users.id, username: users.username, n: sql<number>`count(*)`, last: sql<number>`max(${ipLogs.createdAt})` })
    .from(ipLogs)
    .innerJoin(users, eq(users.id, ipLogs.userId))
    .where(eq(ipLogs.ip, clean))
    .groupBy(users.id)
    .orderBy(desc(sql`max(${ipLogs.createdAt})`))
    .limit(200);
  const postCount = await ctx.db.select({ n: sql<number>`count(*)` }).from(posts).where(eq(posts.ip, clean)).get();
  return { ip: clean, users: fromLogs, posts: postCount?.n ?? 0 };
}

export async function warningLevelList(ctx: Ctx) {
  return ctx.db.select().from(warningLevels).orderBy(asc(warningLevels.points));
}
