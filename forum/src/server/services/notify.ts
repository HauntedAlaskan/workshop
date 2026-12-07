import { and, desc, eq, inArray, lt } from "drizzle-orm";
import { notifications, userBlocks } from "@/db/schema";
import type { Ctx } from "../ctx";
import { pushToUser } from "../realtime";

export type NotificationType = "reply" | "quote" | "mention" | "rep" | "pm" | "like" | "warning" | "award" | "credits" | "moderation";

export interface NotifyInput {
  userId: number;
  type: NotificationType;
  actorId?: number | null;
  threadId?: number | null;
  postId?: number | null;
  conversationId?: number | null;
  text: string;
}

export function notificationLink(n: { type: string; postId: number | null; threadId: number | null; conversationId: number | null; userId: number }) {
  if (n.conversationId) return `/messages/${n.conversationId}`;
  if (n.postId) return `/post/${n.postId}`;
  if (n.threadId) return `/thread/${n.threadId}`;
  if (n.type === "rep") return `/user/${n.userId}/reputation`;
  if (n.type === "credits") return `/credits`;
  return `/notifications`;
}

/**
 * Persists notifications and pushes them live. Recipients who blocked the actor, and the actor
 * themselves, are skipped.
 */
export async function notifyMany(ctx: Ctx, items: NotifyInput[]) {
  const actorIds = [...new Set(items.map((i) => i.actorId).filter((x): x is number => !!x))];
  let blocked = new Set<string>();
  if (actorIds.length) {
    const rows = await ctx.db
      .select()
      .from(userBlocks)
      .where(and(inArray(userBlocks.blockedUserId, actorIds), inArray(userBlocks.userId, items.map((i) => i.userId))));
    blocked = new Set(rows.map((r) => `${r.userId}:${r.blockedUserId}`));
  }
  const seen = new Set<string>();
  const toInsert = items.filter((i) => {
    if (i.actorId && i.actorId === i.userId) return false;
    if (i.actorId && blocked.has(`${i.userId}:${i.actorId}`)) return false;
    const k = `${i.userId}:${i.postId ?? ""}:${i.conversationId ?? ""}`; // one notification per recipient per post
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (!toInsert.length) return;
  const now = ctx.now();
  for (let i = 0; i < toInsert.length; i += 50) {
    const chunk = toInsert.slice(i, i + 50);
    await ctx.db.insert(notifications).values(
      chunk.map((n) => ({
        userId: n.userId,
        type: n.type,
        actorId: n.actorId ?? null,
        threadId: n.threadId ?? null,
        postId: n.postId ?? null,
        conversationId: n.conversationId ?? null,
        text: n.text.slice(0, 300),
        createdAt: now,
      })),
    );
  }
  for (const n of toInsert) {
    pushToUser(ctx, n.userId, {
      type: "notification",
      text: n.text.slice(0, 300),
      link: notificationLink({ type: n.type, postId: n.postId ?? null, threadId: n.threadId ?? null, conversationId: n.conversationId ?? null, userId: n.userId }),
    });
  }
}

export async function notify(ctx: Ctx, n: NotifyInput) {
  await notifyMany(ctx, [n]);
}

export async function listNotifications(ctx: Ctx, userId: number, page: number, perPage = 30) {
  return ctx.db
    .select()
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.id))
    .limit(perPage + 1)
    .offset((page - 1) * perPage);
}

export async function markNotificationsRead(ctx: Ctx, userId: number, ids?: number[]) {
  const where = ids?.length
    ? and(eq(notifications.userId, userId), inArray(notifications.id, ids))
    : eq(notifications.userId, userId);
  await ctx.db.update(notifications).set({ isRead: true }).where(where).run();
  pushToUser(ctx, userId, { type: "count", count: 0 });
}

export async function deleteReadNotifications(ctx: Ctx, userId: number) {
  await ctx.db.delete(notifications).where(and(eq(notifications.userId, userId), eq(notifications.isRead, true))).run();
}

export async function pruneNotifications(ctx: Ctx) {
  await ctx.db.delete(notifications).where(and(eq(notifications.isRead, true), lt(notifications.createdAt, ctx.now() - 90 * 86400_000))).run();
}
