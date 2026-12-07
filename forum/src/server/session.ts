import { and, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { bans, forumPermissions, forums, groups, sessions, userSecondaryGroups, users, type Group, type User } from "@/db/schema";
import { hmacHex, randomToken } from "@/lib/crypto";
import { GROUP, SESSION_TTL_MS } from "@/lib/constants";
import { ForumAccess, mergeGroupPerms, type GroupPerms } from "@/lib/permissions";
import type { Ctx } from "./ctx";

export interface ActiveBan {
  reason: string;
  expiresAt: number | null;
}

export interface Viewer {
  user: User | null;
  sessionId: string | null;
  mfaPending: boolean;
  group: Group; // primary (display) group
  groups: Group[]; // primary + active secondary groups
  perms: GroupPerms;
  ban: ActiveBan | null;
}

export function sessionCookieName(env: Pick<CloudflareEnv, "SITE_URL">) {
  return (env.SITE_URL ?? "").startsWith("https://") ? "__Host-sid" : "sid";
}

export function sessionCookieOptions(env: Pick<CloudflareEnv, "SITE_URL">, maxAgeSec: number) {
  return {
    httpOnly: true,
    secure: (env.SITE_URL ?? "").startsWith("https://"),
    sameSite: "lax" as const,
    path: "/",
    maxAge: maxAgeSec,
  };
}

export function sessionIdFromToken(env: Pick<CloudflareEnv, "SESSION_SECRET">, token: string) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new Error("SESSION_SECRET must be set (at least 32 characters).");
  return hmacHex(env.SESSION_SECRET, `session:${token}`);
}

export async function createSession(ctx: Ctx, userId: number, mfaPending = false): Promise<string> {
  const token = randomToken(32);
  const id = await sessionIdFromToken(ctx.env, token);
  const now = ctx.now();
  await ctx.db.insert(sessions).values({
    id,
    userId,
    mfaPending,
    createdAt: now,
    expiresAt: now + (mfaPending ? 10 * 60 * 1000 : SESSION_TTL_MS),
    lastSeenAt: now,
    ip: ctx.ip,
    userAgent: ctx.userAgent.slice(0, 300),
  });
  return token;
}

export async function destroySession(ctx: Ctx, token: string) {
  const id = await sessionIdFromToken(ctx.env, token);
  await ctx.db.delete(sessions).where(eq(sessions.id, id));
}

export async function destroyUserSessions(ctx: Ctx, userId: number, exceptId?: string) {
  const rows = await ctx.db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, userId));
  const ids = rows.map((r) => r.id).filter((id) => id !== exceptId);
  if (ids.length) await ctx.db.delete(sessions).where(inArray(sessions.id, ids));
}

export async function loadAllGroups(ctx: Pick<Ctx, "db">): Promise<Group[]> {
  return ctx.db.select().from(groups).orderBy(groups.sortOrder, groups.id);
}

async function guestViewer(ctx: Ctx, allGroups?: Group[]): Promise<Viewer> {
  const gs = allGroups ?? (await loadAllGroups(ctx));
  const guest = gs.find((g) => g.id === GROUP.GUEST) ?? gs[gs.length - 1];
  return { user: null, sessionId: null, mfaPending: false, group: guest, groups: [guest], perms: mergeGroupPerms(guest), ban: null };
}

/** Builds the viewer for a user id (used after session lookup and in tests). */
export async function viewerForUser(ctx: Ctx, user: User, sessionId: string | null = null, mfaPending = false): Promise<Viewer> {
  const now = ctx.now();
  const allGroups = await loadAllGroups(ctx);
  const byId = new Map(allGroups.map((g) => [g.id, g]));
  const primary = byId.get(user.groupId) ?? byId.get(GROUP.MEMBER)!;
  const sec = await ctx.db
    .select({ groupId: userSecondaryGroups.groupId })
    .from(userSecondaryGroups)
    .where(and(eq(userSecondaryGroups.userId, user.id), or(isNull(userSecondaryGroups.expiresAt), gt(userSecondaryGroups.expiresAt, now))));
  const secondary = sec.map((s) => byId.get(s.groupId)).filter((g): g is Group => !!g && g.id !== primary.id);
  let ban: ActiveBan | null = null;
  if (primary.isBanned) {
    const b = await ctx.db
      .select()
      .from(bans)
      .where(and(eq(bans.userId, user.id), isNull(bans.liftedAt)))
      .orderBy(bans.id)
      .all();
    const active = b.reverse().find((x) => x.expiresAt == null || x.expiresAt > now);
    ban = active ? { reason: active.reason, expiresAt: active.expiresAt } : { reason: "Your account is banned.", expiresAt: null };
  }
  return {
    user,
    sessionId,
    mfaPending,
    group: primary,
    groups: [primary, ...secondary],
    perms: mergeGroupPerms(primary, secondary),
    ban,
  };
}

/** Resolves the viewer from a raw session cookie token. Never throws for bad tokens. */
export async function loadViewer(ctx: Ctx, token: string | undefined | null): Promise<Viewer> {
  if (!token || token.length > 100) return guestViewer(ctx);
  const id = await sessionIdFromToken(ctx.env, token);
  const row = await ctx.db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, id))
    .get();
  const now = ctx.now();
  if (!row || row.session.expiresAt < now || row.user.deletedAt) return guestViewer(ctx);
  if (row.session.mfaPending) {
    // Half-authenticated: only usable by the 2FA step.
    const g = await guestViewer(ctx);
    return { ...g, sessionId: id, mfaPending: true };
  }
  if (now - row.session.lastSeenAt > 5 * 60 * 1000) {
    ctx.waitUntil(ctx.db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, id)).run());
  }
  return viewerForUser(ctx, row.user, id, false);
}

/** Loads forum tree + permission rows for the viewer's groups. */
export async function forumAccessFor(ctx: Pick<Ctx, "db">, viewer: Viewer): Promise<ForumAccess> {
  const groupIds = viewer.groups.map((g) => g.id);
  const [fs, rows] = await Promise.all([
    ctx.db.select({ id: forums.id, parentId: forums.parentId }).from(forums),
    ctx.db.select().from(forumPermissions).where(inArray(forumPermissions.groupId, groupIds)),
  ]);
  return new ForumAccess(fs, rows, viewer.groups, viewer.perms);
}

export function isStaff(v: Viewer) {
  return v.perms.isAdmin || v.perms.isModerator;
}
