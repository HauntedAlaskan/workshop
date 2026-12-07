import { z } from "zod";
import { settings as settingsTable } from "@/db/schema";
import type { Ctx } from "./ctx";
import { runBatch } from "./batch";

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const settingsSchema = z.object({
  siteName: z.string().min(1).max(60),
  siteDescription: z.string().max(300),
  logoUrl: z.string().max(500), // "" = text logo; otherwise /files/... or https URL
  accentColor: color,
  registrationOpen: z.boolean(),
  requireEmailVerification: z.boolean(),
  announcementEnabled: z.boolean(),
  announcementText: z.string().max(1000),
  announcementStyle: z.enum(["info", "warning", "success"]),
  // Credits
  creditsPerPost: z.number().int().min(0).max(100000),
  creditsPerThread: z.number().int().min(0).max(100000),
  creditsDailyLogin: z.number().int().min(0).max(100000),
  creditsStarting: z.number().int().min(0).max(1000000),
  creditTransferMin: z.number().int().min(1).max(1000000),
  // Reputation
  repPerDay: z.number().int().min(1).max(1000),
  repMinPostsToGive: z.number().int().min(0).max(100000),
  repCommentMin: z.number().int().min(1).max(500),
  // Limits
  threadsPerPage: z.number().int().min(5).max(100),
  postsPerPage: z.number().int().min(5).max(100),
  maxPostLength: z.number().int().min(100).max(200000),
  maxSignatureLength: z.number().int().min(0).max(5000),
  maxBioLength: z.number().int().min(0).max(10000),
  postFloodSeconds: z.number().int().min(0).max(3600),
  postsPerHour: z.number().int().min(1).max(10000),
  pmsPerHour: z.number().int().min(1).max(10000),
  maxPmRecipients: z.number().int().min(1).max(50),
  editWindowMinutes: z.number().int().min(0).max(1000000), // 0 = unlimited
  // New-user restrictions
  newUserApprovalPosts: z.number().int().min(0).max(1000),
  newUserPostThreshold: z.number().int().min(0).max(1000),
  newUserMaxLinks: z.number().int().min(0).max(100),
  // Shoutbox
  shoutboxEnabled: z.boolean(),
  shoutSlowModeSeconds: z.number().int().min(0).max(3600),
  shoutMaxLength: z.number().int().min(10).max(1000),
  shoutsPerMinute: z.number().int().min(1).max(120),
  // Uploads
  attachmentMaxBytes: z.number().int().min(1024).max(100 * 1024 * 1024),
  attachmentAllowedTypes: z.array(z.string().regex(/^[a-z0-9]{1,10}$/)).max(50),
  attachmentsPerPost: z.number().int().min(0).max(20),
  avatarMaxBytes: z.number().int().min(1024).max(10 * 1024 * 1024),
  bannerMaxBytes: z.number().int().min(1024).max(20 * 1024 * 1024),
  onlineMinutes: z.number().int().min(1).max(120),
});
export type SiteSettings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: SiteSettings = {
  siteName: "Haunted Forum",
  siteDescription: "A community forum.",
  logoUrl: "",
  accentColor: "#f97316",
  registrationOpen: true,
  requireEmailVerification: true,
  announcementEnabled: false,
  announcementText: "",
  announcementStyle: "info",
  creditsPerPost: 2,
  creditsPerThread: 5,
  creditsDailyLogin: 10,
  creditsStarting: 50,
  creditTransferMin: 1,
  repPerDay: 10,
  repMinPostsToGive: 5,
  repCommentMin: 3,
  threadsPerPage: 20,
  postsPerPage: 15,
  maxPostLength: 30000,
  maxSignatureLength: 500,
  maxBioLength: 2000,
  postFloodSeconds: 15,
  postsPerHour: 60,
  pmsPerHour: 20,
  maxPmRecipients: 5,
  editWindowMinutes: 0,
  newUserApprovalPosts: 2,
  newUserPostThreshold: 10,
  newUserMaxLinks: 0,
  shoutboxEnabled: true,
  shoutSlowModeSeconds: 3,
  shoutMaxLength: 300,
  shoutsPerMinute: 10,
  attachmentMaxBytes: 5 * 1024 * 1024,
  attachmentAllowedTypes: ["png", "jpg", "jpeg", "gif", "webp", "pdf", "txt", "zip"],
  attachmentsPerPost: 5,
  avatarMaxBytes: 1024 * 1024,
  bannerMaxBytes: 3 * 1024 * 1024,
  onlineMinutes: 15,
};

const KV_KEY = "settings:v1";

/** Reads settings from KV (5 minute TTL), falling back to D1, merged over defaults. */
export async function getSettings(ctx: Pick<Ctx, "db" | "env">): Promise<SiteSettings> {
  try {
    const cached = await ctx.env.KV.get(KV_KEY, "json");
    if (cached) return { ...DEFAULT_SETTINGS, ...(cached as Partial<SiteSettings>) };
  } catch {
    /* KV unavailable: fall through to D1 */
  }
  const rows = await ctx.db.select().from(settingsTable);
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    if (r.key in DEFAULT_SETTINGS) {
      try {
        merged[r.key] = JSON.parse(r.value);
      } catch {
        /* ignore corrupt value */
      }
    }
  }
  const parsed = settingsSchema.safeParse(merged);
  const result = parsed.success ? parsed.data : DEFAULT_SETTINGS;
  try {
    await ctx.env.KV.put(KV_KEY, JSON.stringify(result), { expirationTtl: 300 });
  } catch {
    /* ignore */
  }
  return result;
}

export async function saveSettings(ctx: Pick<Ctx, "db" | "env">, patch: Partial<SiteSettings>) {
  const current = await getSettings(ctx);
  const next = settingsSchema.parse({ ...current, ...patch });
  const stmts = Object.entries(next).map(([key, value]) =>
    ctx.db
      .insert(settingsTable)
      .values({ key, value: JSON.stringify(value) })
      .onConflictDoUpdate({ target: settingsTable.key, set: { value: JSON.stringify(value) } }),
  );
  await runBatch(ctx.db, stmts);
  await ctx.env.KV.delete(KV_KEY);
  return next;
}
