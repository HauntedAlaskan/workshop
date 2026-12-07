import { and, count, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { posts, reputation, users } from "@/db/schema";
import type { SiteSettings } from "../settings";
import { AppError, ForbiddenError, NotFoundError, type Ctx } from "../ctx";
import type { Viewer } from "../session";
import { runBatch } from "../batch";
import { enforce } from "../ratelimit";
import { auditStmt } from "../audit";
import { filterText } from "./content";
import { notify } from "./notify";

const DAY = 24 * 60 * 60 * 1000;
export const REP_RATE = { perHour: 30 };

export const giveRepSchema = (minComment: number) =>
  z.object({
    toUserId: z.coerce.number().int().positive(),
    value: z.coerce.number().refine((v) => v === 1 || v === -1, "Choose +1 or -1."),
    comment: z.string().trim().min(minComment, `Comment must be at least ${minComment} characters.`).max(500, "Comment is too long (max 500)."),
    postId: z.coerce.number().int().positive().optional().catch(undefined),
  });

/**
 * Gives ±1 reputation with a required comment. Rules: not to yourself, the giver needs
 * `canGiveRep` and enough posts, one rep per giver→receiver pair per 24 hours, a daily cap per
 * giver, and a KV rate limit.
 */
export async function giveReputation(ctx: Ctx, viewer: Viewer, settings: SiteSettings, input: unknown) {
  const me = viewer.user;
  if (!me) throw new AppError("You need to be logged in.", 401);
  if (!viewer.perms.canGiveRep || viewer.perms.isBanned) throw new ForbiddenError("You cannot give reputation.");
  if (me.mutedUntil && me.mutedUntil > ctx.now()) throw new ForbiddenError("You are muted and cannot give reputation right now.");
  const data = giveRepSchema(settings.repCommentMin).parse(input);
  if (data.toUserId === me.id) throw new AppError("You cannot give reputation to yourself.");
  if (me.postCount < settings.repMinPostsToGive) throw new ForbiddenError(`You need at least ${settings.repMinPostsToGive} posts to give reputation.`);
  const target = await ctx.db.select().from(users).where(and(eq(users.id, data.toUserId), isNull(users.deletedAt))).get();
  if (!target) throw new NotFoundError("Member not found.");

  const now = ctx.now();
  const recentPair = await ctx.db
    .select({ id: reputation.id })
    .from(reputation)
    .where(and(eq(reputation.fromUserId, me.id), eq(reputation.toUserId, target.id), gt(reputation.createdAt, now - DAY)))
    .get();
  if (recentPair) throw new AppError(`You already rated ${target.username} in the last 24 hours.`);
  const today = await ctx.db.select({ n: count() }).from(reputation).where(and(eq(reputation.fromUserId, me.id), gt(reputation.createdAt, now - DAY))).get();
  if ((today?.n ?? 0) >= settings.repPerDay) throw new AppError(`You can give at most ${settings.repPerDay} reputation per day.`);
  await enforce(ctx.env.KV, `rep:${me.id}`, REP_RATE.perHour, 3600, now);

  let postId: number | null = null;
  if (data.postId) {
    const p = await ctx.db.select({ id: posts.id, userId: posts.userId }).from(posts).where(eq(posts.id, data.postId)).get();
    if (p && p.userId === target.id) postId = p.id;
  }
  const comment = await filterText(ctx, data.comment);
  await runBatch(ctx.db, [
    ctx.db.insert(reputation).values({ fromUserId: me.id, toUserId: target.id, postId, value: data.value, comment, createdAt: now }),
    ctx.db.update(users).set({ reputation: sql`${users.reputation} + ${data.value}` }).where(eq(users.id, target.id)),
  ]);
  await notify(ctx, {
    userId: target.id,
    type: "rep",
    actorId: me.id,
    postId,
    text: `${me.username} gave you ${data.value > 0 ? "+1" : "-1"} reputation: “${comment.slice(0, 120)}”`,
  });
  return { value: data.value, target };
}

export async function repSummary(ctx: Ctx, userId: number) {
  const rows = await ctx.db
    .select({ value: reputation.value, n: count() })
    .from(reputation)
    .where(eq(reputation.toUserId, userId))
    .groupBy(reputation.value);
  const pos = rows.find((r) => r.value > 0)?.n ?? 0;
  const neg = rows.find((r) => r.value < 0)?.n ?? 0;
  return { positive: pos, negative: neg, total: pos - neg };
}

export async function listReputation(ctx: Ctx, userId: number, page: number, perPage = 25) {
  const rows = await ctx.db
    .select({
      id: reputation.id,
      value: reputation.value,
      comment: reputation.comment,
      postId: reputation.postId,
      createdAt: reputation.createdAt,
      fromUserId: reputation.fromUserId,
      fromUsername: users.username,
      fromGroupId: users.groupId,
    })
    .from(reputation)
    .leftJoin(users, eq(users.id, reputation.fromUserId))
    .where(eq(reputation.toUserId, userId))
    .orderBy(desc(reputation.createdAt), desc(reputation.id))
    .limit(perPage + 1)
    .offset((page - 1) * perPage);
  return { rows: rows.slice(0, perPage), hasMore: rows.length > perPage };
}

/** When the viewer may next rate this member (null = now), for UI hints. */
export async function nextRepAllowedAt(ctx: Ctx, fromUserId: number, toUserId: number) {
  const last = await ctx.db
    .select({ createdAt: reputation.createdAt })
    .from(reputation)
    .where(and(eq(reputation.fromUserId, fromUserId), eq(reputation.toUserId, toUserId)))
    .orderBy(desc(reputation.createdAt))
    .get();
  if (!last || last.createdAt + DAY <= ctx.now()) return null;
  return last.createdAt + DAY;
}

/** Staff removal of an abusive rep entry; recomputes the receiver's total. */
export async function deleteReputation(ctx: Ctx, viewer: Viewer, repId: number) {
  if (!viewer.user || !(viewer.perms.isModerator || viewer.perms.isAdmin)) throw new ForbiddenError();
  const r = await ctx.db.select().from(reputation).where(eq(reputation.id, repId)).get();
  if (!r) throw new NotFoundError("Reputation entry not found.");
  await runBatch(ctx.db, [
    ctx.db.delete(reputation).where(eq(reputation.id, repId)),
    ctx.db.update(users).set({ reputation: sql`${users.reputation} - ${r.value}` }).where(eq(users.id, r.toUserId)),
    auditStmt(ctx, viewer.user.id, "rep.delete", "user", r.toUserId, { from: r.fromUserId, value: r.value, comment: r.comment }),
  ]);
  return r;
}
