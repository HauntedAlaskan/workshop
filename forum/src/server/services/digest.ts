import { and, eq, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { threadSubscriptions, threads, users } from "@/db/schema";
import type { Ctx } from "../ctx";
import { forumAccessFor, viewerForUser } from "../session";
import { sendTemplate, siteUrl } from "../email";

const DAY = 86400_000;
// A little slack so a daily cron at a fixed hour always qualifies.
const PERIOD = { daily: DAY - 2 * 3600_000, weekly: 7 * DAY - 2 * 3600_000 } as const;
const BATCH = 200;

/** Builds the digest items for one member: followed threads with new posts by others since `since`. */
export async function digestItems(ctx: Ctx, userId: number, since: number) {
  const user = await ctx.db.select().from(users).where(eq(users.id, userId)).get();
  if (!user) return [];
  const viewer = await viewerForUser(ctx, user);
  if (viewer.perms.isBanned) return [];
  const access = await forumAccessFor(ctx, viewer);
  const rows = await ctx.db.all<{ thread_id: number; title: string; forum_id: number; n: number; last_user: string | null; first_new: number }>(sql`
    SELECT t.id AS thread_id, t.title, t.forum_id,
           COUNT(p.id) AS n,
           (SELECT u.username FROM posts p2 LEFT JOIN users u ON u.id = p2.user_id
             WHERE p2.thread_id = t.id AND p2.status = 'visible' ORDER BY p2.id DESC LIMIT 1) AS last_user,
           MIN(p.id) AS first_new
    FROM ${threadSubscriptions} s
    JOIN ${threads} t ON t.id = s.thread_id AND t.status = 'visible'
    JOIN posts p ON p.thread_id = t.id AND p.status = 'visible' AND p.user_id != ${userId}
         AND p.created_at > MAX(${since}, s.created_at)
    WHERE s.user_id = ${userId}
    GROUP BY t.id
    ORDER BY MAX(p.created_at) DESC
    LIMIT 50
  `);
  return rows.filter((r) => access.get(r.forum_id).canRead);
}

export function formatDigest(ctx: Ctx, items: Awaited<ReturnType<typeof digestItems>>) {
  return items
    .map((i) => `• ${i.title} — ${i.n} new ${i.n === 1 ? "post" : "posts"}${i.last_user ? ` (latest by ${i.last_user})` : ""}\n  ${siteUrl(ctx)}/post/${i.first_new}`)
    .join("\n\n");
}

/** Sends due daily/weekly digests. Returns the number of emails sent. */
export async function runDigests(ctx: Ctx) {
  const now = ctx.now();
  const due = await ctx.db
    .select({ id: users.id, email: users.email, username: users.username, mode: users.emailDigest, lastDigestAt: users.lastDigestAt })
    .from(users)
    .where(
      and(
        isNull(users.deletedAt),
        isNotNull(users.emailVerifiedAt),
        or(
          and(eq(users.emailDigest, "daily"), or(isNull(users.lastDigestAt), lte(users.lastDigestAt, now - PERIOD.daily))),
          and(eq(users.emailDigest, "weekly"), or(isNull(users.lastDigestAt), lte(users.lastDigestAt, now - PERIOD.weekly))),
        ),
        // Only members who follow something.
        sql`EXISTS (SELECT 1 FROM thread_subscriptions s WHERE s.user_id = ${users.id})`,
      ),
    )
    .limit(BATCH);
  let sent = 0;
  for (const u of due) {
    try {
      const since = u.lastDigestAt ?? now - (u.mode === "weekly" ? 7 * DAY : DAY);
      const items = await digestItems(ctx, u.id, since);
      if (items.length) {
        await sendTemplate(ctx, "digest", u.email, { username: u.username, items: formatDigest(ctx, items) });
        sent++;
      }
      await ctx.db.update(users).set({ lastDigestAt: now }).where(eq(users.id, u.id)).run();
    } catch (e) {
      console.error("digest failed for user", u.id, e);
    }
  }
  return sent;
}
