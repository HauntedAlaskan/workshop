import { and, asc, count, desc, eq, gt, inArray, max, sql } from "drizzle-orm";
import { categories, forumReads, forums, posts, threadPrefixes, threadReads, threads, users, type Forum, type User } from "@/db/schema";
import type { ForumAccess } from "@/lib/permissions";
import type { Ctx } from "../ctx";
import { NotFoundError, ForbiddenError } from "../ctx";

export type ForumNode = Forum & { children: ForumNode[] };

/** Categories with their visible forum trees, in display order. */
export async function forumTree(ctx: Ctx, access: ForumAccess) {
  const [cats, fs] = await Promise.all([
    ctx.db.select().from(categories).orderBy(asc(categories.sortOrder), asc(categories.id)),
    ctx.db.select().from(forums).orderBy(asc(forums.sortOrder), asc(forums.id)),
  ]);
  const visible = fs.filter((f) => access.get(f.id).canView);
  const byParent = new Map<number | null, ForumNode[]>();
  for (const f of visible) {
    const node: ForumNode = { ...f, children: [] };
    const key = f.parentId ?? null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key)!.push(node);
  }
  const attach = (n: ForumNode): ForumNode => ({ ...n, children: (byParent.get(n.id) ?? []).map(attach) });
  return cats
    .map((c) => ({ ...c, forums: (byParent.get(null) ?? []).filter((f) => f.categoryId === c.id).map(attach) }))
    .filter((c) => c.forums.length > 0);
}

export async function getForum(ctx: Ctx, id: number) {
  return ctx.db.select().from(forums).where(eq(forums.id, id)).get();
}

export async function forumBreadcrumbs(ctx: Ctx, forumId: number) {
  const all = await ctx.db.select({ id: forums.id, title: forums.title, parentId: forums.parentId }).from(forums);
  const byId = new Map(all.map((f) => [f.id, f]));
  const out: { id: number; title: string }[] = [];
  let cur = byId.get(forumId);
  const seen = new Set<number>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.unshift({ id: cur.id, title: cur.title });
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return out;
}

export async function prefixesForForum(ctx: Ctx, forumId: number) {
  const all = await ctx.db.select().from(threadPrefixes).orderBy(asc(threadPrefixes.name));
  return all.filter((p) => {
    if (!p.forumIds) return true;
    try {
      return (JSON.parse(p.forumIds) as number[]).includes(forumId);
    } catch {
      return false;
    }
  });
}

export async function allPrefixes(ctx: Ctx) {
  return ctx.db.select().from(threadPrefixes);
}

export function requireForumRead(access: ForumAccess, forumId: number) {
  const p = access.get(forumId);
  if (!p.canView) throw new NotFoundError("Forum not found.");
  if (!p.canRead) throw new ForbiddenError("You do not have permission to read this forum.");
  return p;
}

/* ─────────────── Counters ─────────────── */

/** Recomputes a thread's reply count and last-post fields from its visible posts. */
export async function recountThread(ctx: Ctx, threadId: number) {
  const stats = await ctx.db
    .select({ c: count(), first: sql<number>`min(${posts.id})`, last: max(posts.id) })
    .from(posts)
    .where(and(eq(posts.threadId, threadId), eq(posts.status, "visible")))
    .get();
  const last = stats?.last ? await ctx.db.select().from(posts).where(eq(posts.id, stats.last)).get() : null;
  const firstAny = await ctx.db.select({ id: sql<number>`min(${posts.id})` }).from(posts).where(eq(posts.threadId, threadId)).get();
  await ctx.db
    .update(threads)
    .set({
      replyCount: Math.max(0, (stats?.c ?? 0) - 1),
      firstPostId: firstAny?.id ?? null,
      lastPostId: last?.id ?? null,
      lastPostUserId: last?.userId ?? null,
      ...(last ? { lastPostAt: last.createdAt } : {}),
    })
    .where(eq(threads.id, threadId))
    .run();
}

/** Recomputes a forum's thread/post counts and last-post pointer. */
export async function recountForum(ctx: Ctx, forumId: number) {
  const t = await ctx.db
    .select({ threads: count(), replies: sql<number>`coalesce(sum(${threads.replyCount}), 0)` })
    .from(threads)
    .where(and(eq(threads.forumId, forumId), eq(threads.status, "visible")))
    .get();
  const last = await ctx.db
    .select()
    .from(threads)
    .where(and(eq(threads.forumId, forumId), eq(threads.status, "visible")))
    .orderBy(desc(threads.lastPostAt))
    .limit(1)
    .get();
  await ctx.db
    .update(forums)
    .set({
      threadCount: t?.threads ?? 0,
      postCount: (t?.threads ?? 0) + Number(t?.replies ?? 0),
      lastPostId: last?.lastPostId ?? null,
      lastPostAt: last?.lastPostAt ?? null,
      lastPostUserId: last?.lastPostUserId ?? null,
      lastThreadId: last?.id ?? null,
      lastThreadTitle: last?.title ?? null,
    })
    .where(eq(forums.id, forumId))
    .run();
}

/** Recomputes a user's visible post/thread counts. */
export async function recountUser(ctx: Ctx, userId: number) {
  const p = await ctx.db
    .select({ c: count() })
    .from(posts)
    .innerJoin(threads, eq(threads.id, posts.threadId))
    .where(and(eq(posts.userId, userId), eq(posts.status, "visible"), eq(threads.status, "visible")))
    .get();
  const t = await ctx.db.select({ c: count() }).from(threads).where(and(eq(threads.userId, userId), eq(threads.status, "visible"))).get();
  await ctx.db.update(users).set({ postCount: p?.c ?? 0, threadCount: t?.c ?? 0 }).where(eq(users.id, userId)).run();
}

/* ─────────────── Read tracking ─────────────── */

export function readCutoff(user: Pick<User, "markAllReadAt" | "createdAt">) {
  return Math.max(user.markAllReadAt ?? 0, user.createdAt);
}

/** Map of forumId → number of unread threads for the user. */
export async function unreadByForum(ctx: Ctx, user: User): Promise<Map<number, number>> {
  const cutoff = readCutoff(user);
  const rows = await ctx.db.all<{ forum_id: number; c: number }>(sql`
    SELECT t.forum_id, count(*) AS c
    FROM threads t
    LEFT JOIN thread_reads tr ON tr.thread_id = t.id AND tr.user_id = ${user.id}
    LEFT JOIN forum_reads fr ON fr.forum_id = t.forum_id AND fr.user_id = ${user.id}
    WHERE t.status = 'visible' AND t.last_post_at > ${cutoff}
      AND t.last_post_at > coalesce(tr.read_at, 0) AND t.last_post_at > coalesce(fr.read_at, 0)
    GROUP BY t.forum_id
  `);
  return new Map(rows.map((r) => [r.forum_id, r.c]));
}

/** Set of thread ids (from the given list) that are unread for the user. */
export async function unreadThreadIds(ctx: Ctx, user: User, threadIds: number[]): Promise<Set<number>> {
  if (!threadIds.length) return new Set();
  const cutoff = readCutoff(user);
  const rows = await ctx.db.all<{ id: number }>(sql`
    SELECT t.id
    FROM threads t
    LEFT JOIN thread_reads tr ON tr.thread_id = t.id AND tr.user_id = ${user.id}
    LEFT JOIN forum_reads fr ON fr.forum_id = t.forum_id AND fr.user_id = ${user.id}
    WHERE t.id IN (${sql.join(threadIds.map((id) => sql`${id}`), sql`, `)})
      AND t.last_post_at > ${cutoff}
      AND t.last_post_at > coalesce(tr.read_at, 0) AND t.last_post_at > coalesce(fr.read_at, 0)
  `);
  return new Set(rows.map((r) => r.id));
}

export async function markThreadRead(ctx: Ctx, userId: number, threadId: number, at: number) {
  await ctx.db
    .insert(threadReads)
    .values({ userId, threadId, readAt: at })
    .onConflictDoUpdate({ target: [threadReads.userId, threadReads.threadId], set: { readAt: sql`max(${threadReads.readAt}, ${at})` } })
    .run();
}

export async function markForumRead(ctx: Ctx, userId: number, forumId: number) {
  const now = ctx.now();
  // Marking a forum read also marks its subforums.
  const all = await ctx.db.select({ id: forums.id, parentId: forums.parentId }).from(forums);
  const ids = [forumId];
  for (let i = 0; i < ids.length; i++) for (const f of all) if (f.parentId === ids[i]) ids.push(f.id);
  for (const id of ids) {
    await ctx.db
      .insert(forumReads)
      .values({ userId, forumId: id, readAt: now })
      .onConflictDoUpdate({ target: [forumReads.userId, forumReads.forumId], set: { readAt: now } })
      .run();
  }
}

export async function markAllRead(ctx: Ctx, userId: number) {
  await ctx.db.update(users).set({ markAllReadAt: ctx.now() }).where(eq(users.id, userId)).run();
}

/** Threads with activity since `since` in readable forums (for "new posts" and "unread"). */
export async function activeThreads(ctx: Ctx, opts: { forumIds: number[]; since: number; user?: User; unreadOnly?: boolean; page: number; perPage: number }) {
  if (!opts.forumIds.length) return { rows: [], hasMore: false };
  const conds = [eq(threads.status, "visible"), inArray(threads.forumId, opts.forumIds), gt(threads.lastPostAt, opts.since)];
  let rows = await ctx.db
    .select()
    .from(threads)
    .where(and(...conds))
    .orderBy(desc(threads.lastPostAt))
    .limit(opts.unreadOnly ? 500 : opts.perPage + 1)
    .offset(opts.unreadOnly ? 0 : (opts.page - 1) * opts.perPage);
  if (opts.unreadOnly && opts.user) {
    const unread = await unreadThreadIds(ctx, opts.user, rows.map((r) => r.id));
    rows = rows.filter((r) => unread.has(r.id)).slice((opts.page - 1) * opts.perPage, opts.page * opts.perPage + 1);
  }
  return { rows: rows.slice(0, opts.perPage), hasMore: rows.length > opts.perPage };
}

export async function boardStats(ctx: Ctx) {
  const [u, t, p] = await Promise.all([
    ctx.db.select({ c: count() }).from(users).where(sql`${users.deletedAt} IS NULL`).get(),
    ctx.db.select({ c: count() }).from(threads).where(eq(threads.status, "visible")).get(),
    ctx.db.select({ c: count() }).from(posts).where(eq(posts.status, "visible")).get(),
  ]);
  return { users: u?.c ?? 0, threads: t?.c ?? 0, posts: p?.c ?? 0 };
}
