import { and, asc, count, desc, eq, inArray, isNull, like, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { awards, posts, ranks, threads, userAwards, userSecondaryGroups, users, type User } from "@/db/schema";
import { countLinks } from "@/lib/bbcode";
import type { SiteSettings } from "../settings";
import { AppError, ForbiddenError, NotFoundError, type Ctx } from "../ctx";
import type { Viewer } from "../session";
import type { ForumAccess } from "@/lib/permissions";
import { runBatch } from "../batch";
import { auditStmt } from "../audit";
import { filterText } from "./content";
import { deleteObject, uploadImage } from "./uploads";
import { notify } from "./notify";
import { rankFor } from "./posts";

export async function allRanks(ctx: Ctx) {
  return ctx.db.select().from(ranks).orderBy(asc(ranks.minPosts));
}

export async function getProfileUser(ctx: Ctx, id: number) {
  const u = await ctx.db.select().from(users).where(eq(users.id, id)).get();
  if (!u) throw new NotFoundError("Member not found.");
  return u;
}

export async function userAwardsList(ctx: Ctx, userId: number) {
  return ctx.db
    .select({ id: userAwards.id, reason: userAwards.reason, createdAt: userAwards.createdAt, awardId: awards.id, name: awards.name, description: awards.description, icon: awards.icon, imageKey: awards.imageKey })
    .from(userAwards)
    .innerJoin(awards, eq(awards.id, userAwards.awardId))
    .where(eq(userAwards.userId, userId))
    .orderBy(desc(userAwards.createdAt));
}

export async function secondaryGroupIds(ctx: Ctx, userId: number) {
  const rows = await ctx.db
    .select({ groupId: userSecondaryGroups.groupId, expiresAt: userSecondaryGroups.expiresAt })
    .from(userSecondaryGroups)
    .where(eq(userSecondaryGroups.userId, userId));
  return rows.filter((r) => r.expiresAt == null || r.expiresAt > ctx.now()).map((r) => r.groupId);
}

/** Recent visible posts by a member in forums the viewer can read. */
export async function recentActivity(ctx: Ctx, access: ForumAccess, userId: number, limit = 10) {
  const forumIds = access.readableForumIds();
  if (!forumIds.length) return [];
  return ctx.db
    .select({ postId: posts.id, threadId: threads.id, title: threads.title, content: posts.content, createdAt: posts.createdAt, isFirst: sql<number>`${posts.id} = ${threads.firstPostId}` })
    .from(posts)
    .innerJoin(threads, eq(threads.id, posts.threadId))
    .where(and(eq(posts.userId, userId), eq(posts.status, "visible"), eq(threads.status, "visible"), inArray(posts.forumId, forumIds)))
    .orderBy(desc(posts.createdAt))
    .limit(limit);
}

export async function profileView(ctx: Ctx, access: ForumAccess, id: number) {
  const user = await getProfileUser(ctx, id);
  const [rankRows, awardsList, secondary, recent] = await Promise.all([allRanks(ctx), userAwardsList(ctx, id), secondaryGroupIds(ctx, id), recentActivity(ctx, access, id)]);
  return { user, rank: rankFor(rankRows, user.postCount), awards: awardsList, secondary, recent };
}

/* ───────────── Editing ───────────── */

const httpsUrl = z
  .string()
  .trim()
  .max(200)
  .refine((v) => v === "" || /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(v), "Enter a full http(s):// URL.");

export function profileSchema(s: SiteSettings) {
  return z.object({
    bio: z.string().max(s.maxBioLength, `Bio is too long (max ${s.maxBioLength}).`).default(""),
    signature: z.string().max(s.maxSignatureLength, `Signature is too long (max ${s.maxSignatureLength}).`).default(""),
    location: z.string().trim().max(60, "Location is too long.").default(""),
    website: httpsUrl.default(""),
    hideOnline: z.boolean().default(false),
    allowPms: z.boolean().default(true),
  });
}

export async function updateProfile(ctx: Ctx, viewer: Viewer, settings: SiteSettings, input: unknown) {
  const me = viewer.user;
  if (!me) throw new AppError("You need to be logged in.", 401);
  const data = profileSchema(settings).parse(input);
  if (data.signature && !viewer.perms.canUseSignature) throw new ForbiddenError("Your group cannot use a signature.");
  const isNew = me.postCount < settings.newUserPostThreshold && !viewer.perms.isModerator && !viewer.perms.isAdmin;
  if (isNew && (countLinks(data.signature) + countLinks(data.bio) > settings.newUserMaxLinks || (data.website && settings.newUserMaxLinks === 0))) {
    throw new AppError(`New members cannot add links to their profile until they have ${settings.newUserPostThreshold} posts.`);
  }
  await ctx.db
    .update(users)
    .set({
      bio: await filterText(ctx, data.bio),
      signature: await filterText(ctx, data.signature),
      location: await filterText(ctx, data.location),
      website: data.website,
      hideOnline: data.hideOnline,
      allowPms: data.allowPms,
    })
    .where(eq(users.id, me.id))
    .run();
}

export async function setProfileImage(ctx: Ctx, viewer: Viewer, settings: SiteSettings, kind: "avatar" | "banner", file: File | null) {
  const me = viewer.user;
  if (!me) throw new AppError("You need to be logged in.", 401);
  if (viewer.perms.isBanned) throw new ForbiddenError("Banned accounts cannot change their profile images.");
  const old = kind === "avatar" ? me.avatarKey : me.bannerKey;
  let key: string | null = null;
  if (file && file.size > 0) key = await uploadImage(ctx, kind === "avatar" ? "avatars" : "banners", me.id, file, kind === "avatar" ? settings.avatarMaxBytes : settings.bannerMaxBytes);
  await ctx.db.update(users).set(kind === "avatar" ? { avatarKey: key } : { bannerKey: key }).where(eq(users.id, me.id)).run();
  await deleteObject(ctx, old);
  return key;
}

/* ───────────── Awards (granted by staff) ───────────── */

export async function grantAward(ctx: Ctx, viewer: Viewer, userId: number, awardId: number, reason: string) {
  if (!viewer.user || !viewer.perms.isAdmin) throw new ForbiddenError();
  const a = await ctx.db.select().from(awards).where(eq(awards.id, awardId)).get();
  if (!a) throw new NotFoundError("Award not found.");
  const u = await ctx.db.select({ id: users.id }).from(users).where(and(eq(users.id, userId), isNull(users.deletedAt))).get();
  if (!u) throw new NotFoundError("Member not found.");
  const r = z.string().trim().max(200).parse(reason);
  await runBatch(ctx.db, [
    ctx.db.insert(userAwards).values({ userId, awardId, reason: r, grantedBy: viewer.user.id, createdAt: ctx.now() }),
    auditStmt(ctx, viewer.user.id, "award.grant", "user", userId, { awardId, reason: r }),
  ]);
  await notify(ctx, { userId, type: "award", actorId: viewer.user.id, text: `You received the award “${a.name}”${r ? `: ${r}` : ""}` });
}

export async function revokeAward(ctx: Ctx, viewer: Viewer, userAwardId: number) {
  if (!viewer.user || !viewer.perms.isAdmin) throw new ForbiddenError();
  const ua = await ctx.db.select().from(userAwards).where(eq(userAwards.id, userAwardId)).get();
  if (!ua) throw new NotFoundError();
  await runBatch(ctx.db, [ctx.db.delete(userAwards).where(eq(userAwards.id, userAwardId)), auditStmt(ctx, viewer.user.id, "award.revoke", "user", ua.userId, { awardId: ua.awardId })]);
}

/* ───────────── Member list ───────────── */

export const MEMBER_SORTS = {
  username: { label: "Username", col: users.usernameLower, dir: "asc" },
  joined: { label: "Join date", col: users.createdAt, dir: "desc" },
  posts: { label: "Posts", col: users.postCount, dir: "desc" },
  reputation: { label: "Reputation", col: users.reputation, dir: "desc" },
  active: { label: "Last active", col: users.lastActiveAt, dir: "desc" },
} as const;
export type MemberSort = keyof typeof MEMBER_SORTS;

export const memberQuerySchema = z.object({
  q: z.string().trim().max(30).catch(""),
  sort: z.enum(Object.keys(MEMBER_SORTS) as [MemberSort, ...MemberSort[]]).catch("joined"),
  order: z.enum(["asc", "desc"]).optional().catch(undefined),
  group: z.coerce.number().int().positive().optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10000).catch(1),
});

export async function listMembers(ctx: Ctx, input: unknown, perPage = 30) {
  const q = memberQuerySchema.parse(input);
  const sort = MEMBER_SORTS[q.sort];
  const dir = q.order ?? sort.dir;
  const conds: SQL[] = [isNull(users.deletedAt), sql`${users.emailVerifiedAt} IS NOT NULL OR ${users.postCount} > 0`];
  if (q.q) conds.push(like(users.usernameLower, `%${q.q.toLowerCase().replace(/[%_\\]/g, (c) => `\\${c}`)}%`));
  if (q.group) conds.push(eq(users.groupId, q.group));
  const where = and(...conds.map((c) => sql`(${c})`));
  const order = dir === "asc" ? sql`${sort.col} ASC NULLS LAST` : sql`${sort.col} DESC NULLS LAST`;
  const [rows, total] = await Promise.all([
    ctx.db
      .select({
        id: users.id,
        username: users.username,
        groupId: users.groupId,
        avatarKey: users.avatarKey,
        postCount: users.postCount,
        threadCount: users.threadCount,
        reputation: users.reputation,
        createdAt: users.createdAt,
        lastActiveAt: users.lastActiveAt,
        hideOnline: users.hideOnline,
      })
      .from(users)
      .where(where)
      .orderBy(order, asc(users.id))
      .limit(perPage)
      .offset((q.page - 1) * perPage),
    ctx.db.select({ n: count() }).from(users).where(where).get(),
  ]);
  return { rows, total: total?.n ?? 0, pages: Math.max(1, Math.ceil((total?.n ?? 0) / perPage)), query: { ...q, order: dir } };
}

export function memberLastActive(viewer: Viewer, u: Pick<User, "lastActiveAt" | "hideOnline">) {
  if (u.hideOnline && !(viewer.perms.isModerator || viewer.perms.isAdmin)) return null;
  return u.lastActiveAt;
}
