import { and, desc, eq, gt, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { presence, users, type User } from "@/db/schema";
import type { Ctx } from "../ctx";
import { runBatch, type Stmt } from "../batch";
import { creditStmts } from "../credits";
import { getSettings } from "../settings";
import { hmacHex } from "@/lib/crypto";

const VISIT_GAP_MS = 30 * 60 * 1000;

export function utcDay(ts: number) {
  return new Date(ts).toISOString().slice(0, 10);
}

/**
 * Records activity: last-active time (throttled to once a minute), the start of a new visit
 * (used by "new posts since last visit") and the daily login credit bonus.
 */
export async function touchUser(ctx: Ctx, user: User) {
  const now = ctx.now();
  const today = utcDay(now);
  const awardDaily = user.lastDailyCreditDay !== today && user.emailVerifiedAt != null && !user.deletedAt;
  if (!awardDaily && user.lastActiveAt && now - user.lastActiveAt < 60_000) return;
  const patch: Partial<User> = { lastActiveAt: now };
  if (!user.lastActiveAt || now - user.lastActiveAt > VISIT_GAP_MS) patch.lastVisitAt = user.lastActiveAt ?? now;
  const stmts: Stmt[] = [];
  if (awardDaily) {
    // Conditional update guarantees the bonus is paid once per day even under concurrency.
    const res = await ctx.db
      .update(users)
      .set({ ...patch, lastDailyCreditDay: today })
      .where(and(eq(users.id, user.id), or(isNull(users.lastDailyCreditDay), ne(users.lastDailyCreditDay, today))))
      .run();
    if (res.meta.changes) {
      const s = await getSettings(ctx);
      if (s.creditsDailyLogin > 0) stmts.push(...creditStmts(ctx, user.id, s.creditsDailyLogin, "daily", "Daily login bonus"));
    }
  } else {
    stmts.push(ctx.db.update(users).set(patch).where(eq(users.id, user.id)));
  }
  await runBatch(ctx.db, stmts);
}

/** Records where a viewer is ("index", "forum:3", "thread:12", ...) for online lists. */
export async function trackPresence(ctx: Ctx, userId: number | null, location: string, hidden = false) {
  const key = userId ? `u:${userId}` : `g:${(await hmacHex(ctx.env.SESSION_SECRET, `guest:${ctx.ip}:${ctx.userAgent}`)).slice(0, 24)}`;
  const now = ctx.now();
  await ctx.db
    .insert(presence)
    .values({ key, userId, location: hidden ? `hidden:${location}` : location, updatedAt: now })
    .onConflictDoUpdate({ target: presence.key, set: { location: hidden ? `hidden:${location}` : location, updatedAt: now, userId } })
    .run();
}

export async function onlineUsers(ctx: Ctx, minutes: number, location?: string) {
  const since = ctx.now() - minutes * 60_000;
  const where = location
    ? and(gt(presence.updatedAt, since), eq(presence.location, location))
    : gt(presence.updatedAt, since);
  const rows = await ctx.db
    .select({
      key: presence.key,
      userId: presence.userId,
      location: presence.location,
      updatedAt: presence.updatedAt,
      username: users.username,
      groupId: users.groupId,
      hideOnline: users.hideOnline,
    })
    .from(presence)
    .leftJoin(users, eq(users.id, presence.userId))
    .where(where)
    .orderBy(desc(presence.updatedAt))
    .limit(500);
  const members = rows.filter((r) => r.userId != null && r.username);
  const guests = rows.length - members.length;
  return { members, guests, total: rows.length };
}

export async function prunePresence(ctx: Ctx) {
  await ctx.db.delete(presence).where(sql`${presence.updatedAt} < ${ctx.now() - 2 * 3600 * 1000}`).run();
}

export async function newestMember(ctx: Ctx) {
  return ctx.db
    .select({ id: users.id, username: users.username, groupId: users.groupId })
    .from(users)
    .where(and(isNull(users.deletedAt), isNotNull(users.emailVerifiedAt)))
    .orderBy(desc(users.id))
    .limit(1)
    .get();
}
