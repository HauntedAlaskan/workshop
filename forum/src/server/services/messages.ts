import { and, asc, count, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { conversationParticipants, conversations, messages, userBlocks, users, type User } from "@/db/schema";
import type { SiteSettings } from "../settings";
import { AppError, ForbiddenError, NotFoundError, type Ctx } from "../ctx";
import type { Viewer } from "../session";
import { runBatch, type Stmt } from "../batch";
import { enforce } from "../ratelimit";
import { sendTemplate, siteUrl } from "../email";
import { filterText } from "./content";
import { notifyMany } from "./notify";

export type Folder = "inbox" | "sent" | "all";

function requirePmUser(viewer: Viewer) {
  const me = viewer.user;
  if (!me) throw new AppError("You need to be logged in.", 401);
  if (viewer.perms.isBanned) throw new ForbiddenError("Banned accounts cannot send messages.");
  if (!viewer.perms.canUsePm) throw new ForbiddenError("Your group cannot use private messages.");
  if (!me.emailVerifiedAt) throw new ForbiddenError("Verify your email address before sending messages.");
  return me;
}

async function blockedBy(ctx: Ctx, senderId: number, recipientIds: number[]) {
  if (!recipientIds.length) return new Set<number>();
  const rows = await ctx.db
    .select({ userId: userBlocks.userId })
    .from(userBlocks)
    .where(and(eq(userBlocks.blockedUserId, senderId), inArray(userBlocks.userId, recipientIds)));
  return new Set(rows.map((r) => r.userId));
}

function contentSchema(s: SiteSettings) {
  return z.string().trim().min(1, "Write a message.").max(s.maxPostLength, `Message is too long (max ${s.maxPostLength}).`);
}

async function checkSendLimits(ctx: Ctx, viewer: Viewer, me: User, settings: SiteSettings) {
  if (me.mutedUntil && me.mutedUntil > ctx.now()) throw new ForbiddenError("You are muted and cannot send messages right now.");
  if (!viewer.perms.bypassFlood) await enforce(ctx.env.KV, `pm:${me.id}`, settings.pmsPerHour, 3600, ctx.now());
}

/** Sends PM notifications (live + persisted) and optional emails to recipients who opted in. */
async function deliver(ctx: Ctx, me: User, conversationId: number, subject: string, recipients: Pick<User, "id" | "email" | "username" | "emailOnPm" | "deletedAt">[]) {
  await notifyMany(
    ctx,
    recipients.map((r) => ({ userId: r.id, type: "pm" as const, actorId: me.id, conversationId, text: `${me.username} sent you a message: ${subject}` })),
  );
  const blocked = await blockedBy(ctx, me.id, recipients.map((r) => r.id));
  for (const r of recipients) {
    if (!r.emailOnPm || r.deletedAt || blocked.has(r.id)) continue;
    ctx.waitUntil(
      sendTemplate(ctx, "notification", r.email, {
        username: r.username,
        title: `New message from ${me.username}`,
        message: `${me.username} sent you a private message: “${subject}”.`,
        link: `${siteUrl(ctx)}/messages/${conversationId}`,
      }).catch((e) => console.error("pm email failed", e)),
    );
  }
}

export async function startConversation(ctx: Ctx, viewer: Viewer, settings: SiteSettings, input: { to: string; subject: string; content: string }) {
  const me = requirePmUser(viewer);
  const data = z
    .object({
      to: z.string().trim().min(1, "Enter at least one recipient."),
      subject: z.string().trim().min(1, "Enter a subject.").max(120, "Subject is too long."),
      content: contentSchema(settings),
    })
    .parse(input);
  const names = [...new Set(data.to.split(/[,;\s]+/).map((n) => n.trim().toLowerCase()).filter(Boolean))];
  if (names.length > settings.maxPmRecipients) throw new AppError(`You can message at most ${settings.maxPmRecipients} people at once.`, 400);
  const found = names.length ? await ctx.db.select().from(users).where(and(inArray(users.usernameLower, names), isNull(users.deletedAt))) : [];
  const missing = names.filter((n) => !found.some((u) => u.usernameLower === n));
  if (missing.length) throw new AppError(`No member named ${missing.map((m) => `“${m}”`).join(", ")}.`);
  const recipients = found.filter((u) => u.id !== me.id);
  if (!recipients.length) throw new AppError("You cannot send a message only to yourself.");
  const staff = viewer.perms.isModerator || viewer.perms.isAdmin;
  const blocked = await blockedBy(ctx, me.id, recipients.map((r) => r.id));
  for (const r of recipients) {
    if (blocked.has(r.id) && !staff) throw new ForbiddenError(`${r.username} is not accepting messages from you.`);
    if (!r.allowPms && !staff) throw new ForbiddenError(`${r.username} does not accept private messages.`);
  }
  await checkSendLimits(ctx, viewer, me, settings);
  const now = ctx.now();
  const subject = await filterText(ctx, data.subject);
  const content = await filterText(ctx, data.content);
  const conv = await ctx.db.insert(conversations).values({ subject, createdBy: me.id, createdAt: now, lastMessageAt: now }).returning({ id: conversations.id }).get();
  try {
    await runBatch(ctx.db, [
      ctx.db.insert(conversationParticipants).values([{ conversationId: conv.id, userId: me.id, lastReadAt: now }, ...recipients.map((r) => ({ conversationId: conv.id, userId: r.id, lastReadAt: null }))]),
      ctx.db.insert(messages).values({ conversationId: conv.id, userId: me.id, content, createdAt: now }),
    ]);
  } catch (e) {
    await ctx.db.delete(conversations).where(eq(conversations.id, conv.id)).run();
    throw e;
  }
  await deliver(ctx, me, conv.id, subject, recipients);
  return conv.id;
}

export async function replyToConversation(ctx: Ctx, viewer: Viewer, settings: SiteSettings, conversationId: number, rawContent: string) {
  const me = requirePmUser(viewer);
  const content = await filterText(ctx, contentSchema(settings).parse(rawContent));
  const conv = await ctx.db.select().from(conversations).where(eq(conversations.id, conversationId)).get();
  if (!conv) throw new NotFoundError("Conversation not found.");
  const parts = await ctx.db
    .select({ userId: conversationParticipants.userId, deletedAt: conversationParticipants.deletedAt, user: users })
    .from(conversationParticipants)
    .innerJoin(users, eq(users.id, conversationParticipants.userId))
    .where(eq(conversationParticipants.conversationId, conversationId));
  const mine = parts.find((p) => p.userId === me.id);
  if (!mine) throw new NotFoundError("Conversation not found.");
  const others = parts.filter((p) => p.userId !== me.id && !p.user.deletedAt);
  if (!others.length) throw new AppError("Nobody else is left in this conversation.");
  const staff = viewer.perms.isModerator || viewer.perms.isAdmin;
  const blocked = await blockedBy(ctx, me.id, others.map((o) => o.userId));
  if (!staff && others.every((o) => blocked.has(o.userId))) throw new ForbiddenError("The other participants are not accepting messages from you.");
  await checkSendLimits(ctx, viewer, me, settings);
  const now = ctx.now();
  const stmts: Stmt[] = [
    ctx.db.insert(messages).values({ conversationId, userId: me.id, content, createdAt: now }),
    ctx.db.update(conversations).set({ lastMessageAt: now }).where(eq(conversations.id, conversationId)),
    ctx.db.update(conversationParticipants).set({ lastReadAt: now }).where(and(eq(conversationParticipants.conversationId, conversationId), eq(conversationParticipants.userId, me.id))),
    // A new message brings the conversation back for anyone who had deleted it.
    ctx.db.update(conversationParticipants).set({ deletedAt: null }).where(eq(conversationParticipants.conversationId, conversationId)),
  ];
  await runBatch(ctx.db, stmts);
  await deliver(ctx, me, conversationId, conv.subject, others.filter((o) => !blocked.has(o.userId)).map((o) => o.user));
}

export async function listConversations(ctx: Ctx, userId: number, folder: Folder, page: number, perPage = 25) {
  const conds = [eq(conversationParticipants.userId, userId), isNull(conversationParticipants.deletedAt)];
  if (folder === "sent") conds.push(eq(conversations.createdBy, userId));
  if (folder === "inbox") conds.push(sql`EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = ${conversations.id} AND m.user_id != ${userId})`);
  const rows = await ctx.db
    .select({
      id: conversations.id,
      subject: conversations.subject,
      createdBy: conversations.createdBy,
      lastMessageAt: conversations.lastMessageAt,
      lastReadAt: conversationParticipants.lastReadAt,
      lastSenderId: sql<number>`(SELECT user_id FROM messages m WHERE m.conversation_id = ${conversations.id} ORDER BY m.id DESC LIMIT 1)`,
      messageCount: sql<number>`(SELECT COUNT(*) FROM messages m WHERE m.conversation_id = ${conversations.id})`,
    })
    .from(conversationParticipants)
    .innerJoin(conversations, eq(conversations.id, conversationParticipants.conversationId))
    .where(and(...conds))
    .orderBy(desc(conversations.lastMessageAt))
    .limit(perPage + 1)
    .offset((page - 1) * perPage);
  const ids = rows.map((r) => r.id);
  const participants = ids.length
    ? await ctx.db
        .select({ conversationId: conversationParticipants.conversationId, userId: users.id, username: users.username, groupId: users.groupId, lastReadAt: conversationParticipants.lastReadAt })
        .from(conversationParticipants)
        .innerJoin(users, eq(users.id, conversationParticipants.userId))
        .where(inArray(conversationParticipants.conversationId, ids))
    : [];
  return {
    rows: rows.slice(0, perPage).map((r) => ({
      ...r,
      unread: r.lastSenderId !== userId && (r.lastReadAt == null || r.lastMessageAt > r.lastReadAt),
      participants: participants.filter((p) => p.conversationId === r.id),
    })),
    hasMore: rows.length > perPage,
  };
}

/** Loads a conversation for a participant and marks it read (read receipts for the others). */
export async function getConversation(ctx: Ctx, viewer: Viewer, conversationId: number, page: number, perPage = 30) {
  const me = viewer.user;
  if (!me) throw new AppError("You need to be logged in.", 401);
  const conv = await ctx.db.select().from(conversations).where(eq(conversations.id, conversationId)).get();
  if (!conv) throw new NotFoundError("Conversation not found.");
  const participants = await ctx.db
    .select({
      userId: users.id,
      username: users.username,
      groupId: users.groupId,
      avatarKey: users.avatarKey,
      deleted: users.deletedAt,
      lastReadAt: conversationParticipants.lastReadAt,
      leftAt: conversationParticipants.deletedAt,
    })
    .from(conversationParticipants)
    .innerJoin(users, eq(users.id, conversationParticipants.userId))
    .where(eq(conversationParticipants.conversationId, conversationId));
  if (!participants.some((p) => p.userId === me.id)) throw new NotFoundError("Conversation not found.");
  const total = (await ctx.db.select({ n: count() }).from(messages).where(eq(messages.conversationId, conversationId)).get())?.n ?? 0;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const p = Math.min(Math.max(1, page), pages);
  const list = await ctx.db
    .select({ id: messages.id, userId: messages.userId, content: messages.content, createdAt: messages.createdAt, username: users.username, groupId: users.groupId, avatarKey: users.avatarKey })
    .from(messages)
    .leftJoin(users, eq(users.id, messages.userId))
    .where(eq(messages.conversationId, conversationId))
    .orderBy(asc(messages.id))
    .limit(perPage)
    .offset((p - 1) * perPage);
  const myBlocks = await ctx.db.select({ id: userBlocks.blockedUserId }).from(userBlocks).where(eq(userBlocks.userId, me.id));
  await ctx.db
    .update(conversationParticipants)
    .set({ lastReadAt: ctx.now() })
    .where(and(eq(conversationParticipants.conversationId, conversationId), eq(conversationParticipants.userId, me.id)))
    .run();
  return { conversation: conv, participants, messages: list, page: p, pages, blockedIds: new Set(myBlocks.map((b) => b.id)) };
}

/** Read receipt for one message: who among the other participants has read it. */
export function readBy(msg: { userId: number; createdAt: number }, participants: { userId: number; username: string; lastReadAt: number | null }[]) {
  return participants.filter((p) => p.userId !== msg.userId && p.lastReadAt != null && p.lastReadAt >= msg.createdAt).map((p) => p.username);
}

export async function leaveConversations(ctx: Ctx, viewer: Viewer, ids: number[]) {
  if (!viewer.user) throw new AppError("You need to be logged in.", 401);
  const clean = ids.filter((n) => Number.isInteger(n) && n > 0).slice(0, 100);
  if (!clean.length) return;
  await ctx.db
    .update(conversationParticipants)
    .set({ deletedAt: ctx.now() })
    .where(and(eq(conversationParticipants.userId, viewer.user.id), inArray(conversationParticipants.conversationId, clean)))
    .run();
  // Remove conversations that every participant has deleted.
  await ctx.db
    .delete(conversations)
    .where(
      and(
        inArray(conversations.id, clean),
        sql`NOT EXISTS (SELECT 1 FROM conversation_participants cp WHERE cp.conversation_id = ${conversations.id} AND cp.deleted_at IS NULL)`,
      ),
    )
    .run();
}

export async function markAllConversationsRead(ctx: Ctx, userId: number) {
  await ctx.db.update(conversationParticipants).set({ lastReadAt: ctx.now() }).where(eq(conversationParticipants.userId, userId)).run();
}

/* ───────────── Blocking ───────────── */

export async function blockUser(ctx: Ctx, viewer: Viewer, username: string) {
  const me = viewer.user;
  if (!me) throw new AppError("You need to be logged in.", 401);
  const target = await ctx.db.select().from(users).where(and(eq(users.usernameLower, username.trim().toLowerCase()), isNull(users.deletedAt))).get();
  if (!target) throw new NotFoundError(`No member named “${username}”.`);
  if (target.id === me.id) throw new AppError("You cannot block yourself.");
  const existing = await ctx.db.select({ n: count() }).from(userBlocks).where(eq(userBlocks.userId, me.id)).get();
  if ((existing?.n ?? 0) >= 500) throw new AppError("You have blocked too many members.");
  await ctx.db.insert(userBlocks).values({ userId: me.id, blockedUserId: target.id, createdAt: ctx.now() }).onConflictDoNothing().run();
  return target;
}

export async function unblockUser(ctx: Ctx, viewer: Viewer, blockedUserId: number) {
  if (!viewer.user) throw new AppError("You need to be logged in.", 401);
  await ctx.db.delete(userBlocks).where(and(eq(userBlocks.userId, viewer.user.id), eq(userBlocks.blockedUserId, blockedUserId))).run();
}

export async function listBlocks(ctx: Ctx, userId: number) {
  return ctx.db
    .select({ id: users.id, username: users.username, groupId: users.groupId, createdAt: userBlocks.createdAt })
    .from(userBlocks)
    .innerJoin(users, eq(users.id, userBlocks.blockedUserId))
    .where(and(eq(userBlocks.userId, userId), ne(users.id, userId)))
    .orderBy(asc(users.usernameLower));
}
