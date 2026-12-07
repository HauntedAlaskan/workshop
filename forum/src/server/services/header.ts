import { and, count, eq, gt, isNull, or, sql } from "drizzle-orm";
import { conversationParticipants, conversations, notifications } from "@/db/schema";
import type { Ctx } from "../ctx";

/** Unread notification + unread conversation counts for the header badges. */
export async function headerCounts(ctx: Ctx, userId: number) {
  const [n, pm] = await Promise.all([
    ctx.db
      .select({ c: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)))
      .get(),
    ctx.db
      .select({ c: count() })
      .from(conversationParticipants)
      .innerJoin(conversations, eq(conversations.id, conversationParticipants.conversationId))
      .where(
        and(
          eq(conversationParticipants.userId, userId),
          isNull(conversationParticipants.deletedAt),
          or(isNull(conversationParticipants.lastReadAt), gt(conversations.lastMessageAt, conversationParticipants.lastReadAt)),
          // Only conversations where someone else wrote the latest message.
          sql`(SELECT user_id FROM messages m WHERE m.conversation_id = ${conversations.id} ORDER BY m.id DESC LIMIT 1) != ${userId}`,
        ),
      )
      .get(),
  ]);
  return { notifications: n?.c ?? 0, messages: pm?.c ?? 0 };
}
