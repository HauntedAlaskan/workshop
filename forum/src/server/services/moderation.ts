import { and, asc, desc, eq, inArray, isNotNull, ne, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { attachments, posts, threadReads, threadSubscriptions, threads, users, type Post, type Thread } from "@/db/schema";
import { threadTitleSchema } from "@/lib/validation";
import { HELD } from "@/lib/constants";
import type { ForumAccess } from "@/lib/permissions";
import { AppError, ForbiddenError, NotFoundError, type Ctx } from "../ctx";
import type { Viewer } from "../session";
import { runBatch, type Stmt } from "../batch";
import { auditStmt } from "../audit";
import { creditStmts } from "../credits";
import { getSettings } from "../settings";
import { getForum, recountForum, recountThread, recountUser } from "./forum";
import { publishEffects, revokeCredits } from "./posts";
import { setIndexedTitle, unindexPost } from "./search";
import { deleteObject } from "./uploads";
import { notify } from "./notify";

export type StaffViewer = Viewer & { user: NonNullable<Viewer["user"]> };

export function isMod(viewer: Viewer): viewer is StaffViewer {
  return !!viewer.user && !viewer.perms.isBanned && (viewer.perms.isModerator || viewer.perms.isAdmin);
}

export function requireMod(viewer: Viewer): asserts viewer is StaffViewer {
  if (!isMod(viewer)) throw new ForbiddenError("Moderators only.");
}

export function requireAdmin(viewer: Viewer): asserts viewer is StaffViewer {
  if (!viewer.user || !viewer.perms.isAdmin || viewer.perms.isBanned) throw new ForbiddenError("Administrators only.");
}

const idList = z.array(z.coerce.number().int().positive()).min(1, "Select at least one item.").max(200, "Too many items selected.");

async function loadThreads(ctx: Ctx, access: ForumAccess, ids: number[]) {
  const rows = await ctx.db.select().from(threads).where(inArray(threads.id, idList.parse(ids)));
  // Staff must still be able to see the forum (e.g. a moderator without access to an admin-only forum).
  // Held threads (escalated to NCMEC) are frozen as evidence: no moderation tool may touch them.
  return rows.filter((t) => t.status !== HELD && access.get(t.forumId).canView);
}

async function recountAll(ctx: Ctx, threadIds: number[], forumIds: number[], userIds: number[]) {
  for (const t of new Set(threadIds)) await recountThread(ctx, t);
  for (const f of new Set(forumIds)) await recountForum(ctx, f);
  for (const u of new Set(userIds)) await recountUser(ctx, u);
}

/* ─────────────── Thread flags ─────────────── */

export type ThreadFlag = "lock" | "unlock" | "stick" | "unstick" | "announce" | "unannounce";

export async function setThreadFlag(ctx: Ctx, viewer: Viewer, access: ForumAccess, threadIds: number[], flag: ThreadFlag) {
  requireMod(viewer);
  const ts = await loadThreads(ctx, access, threadIds);
  if (!ts.length) throw new NotFoundError("No threads found.");
  const set =
    flag === "lock" ? { isLocked: true } : flag === "unlock" ? { isLocked: false } : flag === "stick" ? { isSticky: true } : flag === "unstick" ? { isSticky: false } : { isAnnouncement: flag === "announce" };
  const ids = ts.map((t) => t.id);
  await runBatch(ctx.db, [ctx.db.update(threads).set(set).where(inArray(threads.id, ids)), ...ids.map((id) => auditStmt(ctx, viewer.user.id, `thread.${flag}`, "thread", id))]);
  return ids.length;
}

export async function setThreadPrefixAndTitle(ctx: Ctx, viewer: Viewer, access: ForumAccess, threadId: number, title: string, prefixId: number | null) {
  requireMod(viewer);
  const [t] = await loadThreads(ctx, access, [threadId]);
  if (!t) throw new NotFoundError("Thread not found.");
  const clean = threadTitleSchema.parse(title);
  await runBatch(ctx.db, [
    ctx.db.update(threads).set({ title: clean, prefixId }).where(eq(threads.id, t.id)),
    auditStmt(ctx, viewer.user.id, "thread.edit", "thread", t.id, { from: t.title, to: clean, prefixId }),
  ]);
  if (t.firstPostId) await setIndexedTitle(ctx, t.firstPostId, clean);
}

/* ─────────────── Move / merge / split ─────────────── */

export async function moveThreads(ctx: Ctx, viewer: Viewer, access: ForumAccess, threadIds: number[], toForumId: number) {
  requireMod(viewer);
  const dest = await getForum(ctx, toForumId);
  if (!dest || !access.get(dest.id).canView) throw new NotFoundError("Destination forum not found.");
  const ts = (await loadThreads(ctx, access, threadIds)).filter((t) => t.forumId !== dest.id);
  if (!ts.length) return 0;
  const ids = ts.map((t) => t.id);
  await runBatch(ctx.db, [
    ctx.db.update(threads).set({ forumId: dest.id }).where(inArray(threads.id, ids)),
    ctx.db.update(posts).set({ forumId: dest.id }).where(inArray(posts.threadId, ids)),
    ...ts.map((t) => auditStmt(ctx, viewer.user.id, "thread.move", "thread", t.id, { from: t.forumId, to: dest.id })),
  ]);
  await recountAll(ctx, [], [dest.id, ...ts.map((t) => t.forumId)], []);
  return ids.length;
}

/** Moves every post of `sourceIds` into `targetId` and removes the source threads. */
export async function mergeThreads(ctx: Ctx, viewer: Viewer, access: ForumAccess, targetId: number, sourceIds: number[]) {
  requireMod(viewer);
  const [target] = await loadThreads(ctx, access, [targetId]);
  if (!target) throw new NotFoundError("Target thread not found.");
  const sources = (await loadThreads(ctx, access, sourceIds)).filter((t) => t.id !== target.id);
  if (!sources.length) throw new AppError("Choose at least one other thread to merge.");
  const srcIds = sources.map((s) => s.id);
  const subs = await ctx.db.select({ userId: threadSubscriptions.userId }).from(threadSubscriptions).where(inArray(threadSubscriptions.threadId, srcIds));
  const stmts: Stmt[] = [
    ctx.db.update(posts).set({ threadId: target.id, forumId: target.forumId }).where(inArray(posts.threadId, srcIds)),
    ...subs.map((s) => ctx.db.insert(threadSubscriptions).values({ userId: s.userId, threadId: target.id, createdAt: ctx.now() }).onConflictDoNothing()),
    ctx.db.delete(threadReads).where(inArray(threadReads.threadId, srcIds)),
    ctx.db.delete(threads).where(inArray(threads.id, srcIds)),
    auditStmt(ctx, viewer.user.id, "thread.merge", "thread", target.id, { merged: sources.map((s) => ({ id: s.id, title: s.title })) }),
  ];
  await runBatch(ctx.db, stmts);
  for (const s of sources) if (s.firstPostId) await setIndexedTitle(ctx, s.firstPostId, "");
  await recountThread(ctx, target.id);
  const fresh = (await ctx.db.select().from(threads).where(eq(threads.id, target.id)).get())!;
  // The earliest post now leads the thread; make sure it carries the title in the index.
  if (fresh.firstPostId && fresh.firstPostId !== target.firstPostId) {
    if (target.firstPostId) await setIndexedTitle(ctx, target.firstPostId, "");
    await setIndexedTitle(ctx, fresh.firstPostId, fresh.title);
  }
  await recountAll(ctx, [], [target.forumId, ...sources.map((s) => s.forumId)], []);
  return fresh;
}

const splitSchema = z.object({
  title: threadTitleSchema,
  forumId: z.coerce.number().int().positive(),
  postIds: idList,
});

/** Moves selected replies into a new thread (the opening post cannot be split off). */
export async function splitThread(ctx: Ctx, viewer: Viewer, access: ForumAccess, threadId: number, input: unknown) {
  requireMod(viewer);
  const data = splitSchema.parse(input);
  const [src] = await loadThreads(ctx, access, [threadId]);
  if (!src) throw new NotFoundError("Thread not found.");
  const dest = await getForum(ctx, data.forumId);
  if (!dest || !access.get(dest.id).canView) throw new NotFoundError("Destination forum not found.");
  const selected = await ctx.db
    .select()
    .from(posts)
    .where(and(eq(posts.threadId, src.id), inArray(posts.id, data.postIds)))
    .orderBy(asc(posts.id));
  if (!selected.length) throw new AppError("Select posts from this thread to split.");
  if (selected.some((p) => p.id === src.firstPostId)) throw new AppError("The first post cannot be split off. Move the thread instead.");
  const first = selected[0];
  const now = ctx.now();
  const created = await ctx.db
    .insert(threads)
    .values({ forumId: dest.id, userId: first.userId, title: data.title, status: "visible", lastPostAt: now, createdAt: first.createdAt, firstPostId: first.id })
    .returning()
    .get();
  const ids = selected.map((p) => p.id);
  await runBatch(ctx.db, [
    ctx.db.update(posts).set({ threadId: created.id, forumId: dest.id }).where(inArray(posts.id, ids)),
    ctx.db.insert(threadSubscriptions).values({ userId: first.userId, threadId: created.id, createdAt: now }).onConflictDoNothing(),
    auditStmt(ctx, viewer.user.id, "thread.split", "thread", src.id, { newThreadId: created.id, posts: ids }),
  ]);
  await setIndexedTitle(ctx, first.id, data.title);
  // A split thread is visible only if its first post is.
  if (first.status !== "visible") await ctx.db.update(threads).set({ status: first.status }).where(eq(threads.id, created.id)).run();
  await recountAll(ctx, [src.id, created.id], [src.forumId, dest.id], []);
  return created;
}

/* ─────────────── Delete / restore / approve ─────────────── */

export async function softDeleteThreads(ctx: Ctx, viewer: Viewer, access: ForumAccess, threadIds: number[], reason = "") {
  requireMod(viewer);
  const ts = (await loadThreads(ctx, access, threadIds)).filter((t) => t.status !== "deleted");
  if (!ts.length) return 0;
  const now = ctx.now();
  const settings = await getSettings(ctx);
  await runBatch(ctx.db, [
    ctx.db.update(threads).set({ status: "deleted", deletedAt: now, deletedBy: viewer.user.id }).where(inArray(threads.id, ts.map((t) => t.id))),
    // The opening post shares the thread's fate (matches single-post deletion).
    ctx.db
      .update(posts)
      .set({ status: "deleted", deletedAt: now, deletedBy: viewer.user.id })
      .where(inArray(posts.id, ts.map((t) => t.firstPostId ?? 0))),
    ...ts.map((t) => auditStmt(ctx, viewer.user.id, "thread.delete", "thread", t.id, { title: t.title, reason })),
  ]);
  for (const t of ts) if (t.status === "visible") await revokeCredits(ctx, t.userId, settings.creditsPerThread, `Thread #${t.id} deleted`);
  const authors = await ctx.db.selectDistinct({ userId: posts.userId }).from(posts).where(inArray(posts.threadId, ts.map((t) => t.id)));
  await recountAll(ctx, [], ts.map((t) => t.forumId), authors.map((a) => a.userId));
  return ts.length;
}

export async function restoreThreads(ctx: Ctx, viewer: Viewer, access: ForumAccess, threadIds: number[]) {
  requireMod(viewer);
  const ts = (await loadThreads(ctx, access, threadIds)).filter((t) => t.status === "deleted");
  if (!ts.length) return 0;
  const settings = await getSettings(ctx);
  const stmts: Stmt[] = [];
  for (const t of ts) {
    stmts.push(ctx.db.update(threads).set({ status: "visible", deletedAt: null, deletedBy: null }).where(eq(threads.id, t.id)));
    // The opening post shares the thread's fate.
    if (t.firstPostId) stmts.push(ctx.db.update(posts).set({ status: "visible", deletedAt: null, deletedBy: null }).where(and(eq(posts.id, t.firstPostId), eq(posts.status, "deleted"))));
    if (settings.creditsPerThread > 0) stmts.push(...creditStmts(ctx, t.userId, settings.creditsPerThread, "admin", `Thread #${t.id} restored`));
    stmts.push(auditStmt(ctx, viewer.user.id, "thread.restore", "thread", t.id, { title: t.title }));
  }
  await runBatch(ctx.db, stmts);
  const authors = await ctx.db.selectDistinct({ userId: posts.userId }).from(posts).where(inArray(posts.threadId, ts.map((t) => t.id)));
  await recountAll(ctx, ts.map((t) => t.id), ts.map((t) => t.forumId), authors.map((a) => a.userId));
  return ts.length;
}

async function loadPosts(ctx: Ctx, access: ForumAccess, ids: number[]) {
  const rows = await ctx.db.select({ post: posts, thread: threads }).from(posts).innerJoin(threads, eq(threads.id, posts.threadId)).where(inArray(posts.id, idList.parse(ids)));
  return rows.filter((r) => r.post.status !== HELD && r.thread.status !== HELD && access.get(r.thread.forumId).canView);
}

export async function softDeletePosts(ctx: Ctx, viewer: Viewer, access: ForumAccess, postIds: number[], reason = "") {
  requireMod(viewer);
  const rows = (await loadPosts(ctx, access, postIds)).filter((r) => r.post.status !== "deleted");
  const firsts = rows.filter((r) => r.thread.firstPostId === r.post.id);
  if (firsts.length) await softDeleteThreads(ctx, viewer, access, firsts.map((r) => r.thread.id), reason);
  const replies = rows.filter((r) => r.thread.firstPostId !== r.post.id);
  if (!replies.length) return firsts.length;
  const now = ctx.now();
  const settings = await getSettings(ctx);
  await runBatch(ctx.db, [
    ctx.db.update(posts).set({ status: "deleted", deletedAt: now, deletedBy: viewer.user.id }).where(inArray(posts.id, replies.map((r) => r.post.id))),
    ...replies.map((r) => auditStmt(ctx, viewer.user.id, "post.delete", "post", r.post.id, { threadId: r.thread.id, reason })),
  ]);
  for (const r of replies) if (r.post.status === "visible") await revokeCredits(ctx, r.post.userId, settings.creditsPerPost, `Post #${r.post.id} deleted`);
  await recountAll(ctx, replies.map((r) => r.thread.id), replies.map((r) => r.thread.forumId), replies.map((r) => r.post.userId));
  return rows.length;
}

export async function restorePosts(ctx: Ctx, viewer: Viewer, access: ForumAccess, postIds: number[]) {
  requireMod(viewer);
  const rows = (await loadPosts(ctx, access, postIds)).filter((r) => r.post.status === "deleted");
  const firsts = rows.filter((r) => r.thread.firstPostId === r.post.id);
  if (firsts.length) await restoreThreads(ctx, viewer, access, firsts.map((r) => r.thread.id));
  const replies = rows.filter((r) => r.thread.firstPostId !== r.post.id);
  if (!replies.length) return firsts.length;
  const settings = await getSettings(ctx);
  const stmts: Stmt[] = [ctx.db.update(posts).set({ status: "visible", deletedAt: null, deletedBy: null }).where(inArray(posts.id, replies.map((r) => r.post.id)))];
  for (const r of replies) {
    if (settings.creditsPerPost > 0) stmts.push(...creditStmts(ctx, r.post.userId, settings.creditsPerPost, "admin", `Post #${r.post.id} restored`));
    stmts.push(auditStmt(ctx, viewer.user.id, "post.restore", "post", r.post.id, { threadId: r.thread.id }));
  }
  await runBatch(ctx.db, stmts);
  await recountAll(ctx, replies.map((r) => r.thread.id), replies.map((r) => r.thread.forumId), replies.map((r) => r.post.userId));
  return rows.length;
}

/** Approves pending posts (and pending threads via their first post), running the normal publish effects. */
export async function approvePosts(ctx: Ctx, viewer: Viewer, access: ForumAccess, postIds: number[]) {
  requireMod(viewer);
  const rows = (await loadPosts(ctx, access, postIds)).filter((r) => r.post.status === "pending");
  for (const r of rows) {
    const isFirst = r.thread.firstPostId === r.post.id;
    const stmts: Stmt[] = [
      ctx.db.update(posts).set({ status: "visible" }).where(eq(posts.id, r.post.id)),
      auditStmt(ctx, viewer.user.id, isFirst ? "thread.approve" : "post.approve", isFirst ? "thread" : "post", isFirst ? r.thread.id : r.post.id),
    ];
    if (isFirst) stmts.push(ctx.db.update(threads).set({ status: "visible" }).where(eq(threads.id, r.thread.id)));
    await runBatch(ctx.db, stmts);
    const thread: Thread = isFirst ? { ...r.thread, status: "visible" } : r.thread;
    await publishEffects(ctx, { ...r.post, status: "visible" }, thread, isFirst);
    await notify(ctx, { userId: r.post.userId, type: "moderation", actorId: viewer.user.id, postId: r.post.id, threadId: r.thread.id, text: `Your ${isFirst ? "thread" : "post"} in “${r.thread.title}” was approved.` });
  }
  return rows.length;
}

/** Rejecting a pending post soft-deletes it (it can still be restored later). */
export async function rejectPosts(ctx: Ctx, viewer: Viewer, access: ForumAccess, postIds: number[], reason = "") {
  requireMod(viewer);
  const rows = (await loadPosts(ctx, access, postIds)).filter((r) => r.post.status === "pending");
  if (!rows.length) return 0;
  await softDeletePosts(ctx, viewer, access, rows.map((r) => r.post.id), reason || "Rejected in moderation queue");
  for (const r of rows) {
    await notify(ctx, { userId: r.post.userId, type: "moderation", actorId: viewer.user.id, threadId: r.thread.id, text: `Your ${r.thread.firstPostId === r.post.id ? "thread" : "post"} in “${r.thread.title}” was not approved.${reason ? ` Reason: ${reason}` : ""}` });
  }
  return rows.length;
}

/** Permanently removes deleted posts (admins only): rows, search entries and attachments. */
export async function purgePosts(ctx: Ctx, viewer: Viewer, access: ForumAccess, postIds: number[]) {
  requireAdmin(viewer);
  const rows = (await loadPosts(ctx, access, postIds)).filter((r) => r.post.status === "deleted");
  for (const r of rows) {
    const isFirst = r.thread.firstPostId === r.post.id;
    const victims: Post[] = isFirst ? await ctx.db.select().from(posts).where(eq(posts.threadId, r.thread.id)) : [r.post];
    const atts = await ctx.db.select().from(attachments).where(inArray(attachments.postId, victims.map((v) => v.id)));
    for (const a of atts) await deleteObject(ctx, a.r2Key);
    for (const v of victims) await unindexPost(ctx, v.id);
    await runBatch(ctx.db, [
      isFirst ? ctx.db.delete(threads).where(eq(threads.id, r.thread.id)) : ctx.db.delete(posts).where(eq(posts.id, r.post.id)),
      auditStmt(ctx, viewer.user.id, isFirst ? "thread.purge" : "post.purge", isFirst ? "thread" : "post", isFirst ? r.thread.id : r.post.id, { title: r.thread.title }),
    ]);
    if (!isFirst) await recountThread(ctx, r.thread.id);
    await recountForum(ctx, r.thread.forumId);
    for (const u of new Set(victims.map((v) => v.userId))) await recountUser(ctx, u);
  }
  return rows.length;
}

/* ─────────────── Queues ─────────────── */

export async function pendingQueue(ctx: Ctx, access: ForumAccess, limit = 100) {
  const rows = await ctx.db
    .select({ post: posts, thread: threads, username: users.username, groupId: users.groupId, userPosts: users.postCount, userCreatedAt: users.createdAt })
    .from(posts)
    .innerJoin(threads, eq(threads.id, posts.threadId))
    .leftJoin(users, eq(users.id, posts.userId))
    .where(eq(posts.status, "pending"))
    .orderBy(asc(posts.createdAt))
    .limit(limit);
  return rows.filter((r) => access.get(r.thread.forumId).canView);
}

export async function deletedContent(ctx: Ctx, access: ForumAccess, page: number, perPage = 50) {
  const rows = await ctx.db
    .select({ post: posts, thread: threads, username: users.username, deleter: sql<string | null>`(SELECT username FROM users d WHERE d.id = ${posts.deletedBy})` })
    .from(posts)
    .innerJoin(threads, eq(threads.id, posts.threadId))
    .leftJoin(users, eq(users.id, posts.userId))
    .where(and(eq(posts.status, "deleted"), isNotNull(posts.deletedAt)))
    .orderBy(desc(posts.deletedAt))
    .limit(perPage + 1)
    .offset((page - 1) * perPage);
  return { rows: rows.slice(0, perPage).filter((r) => access.get(r.thread.forumId).canView), hasMore: rows.length > perPage };
}

/** Other threads in the same forum, for the merge picker. */
export async function mergeCandidates(ctx: Ctx, thread: Thread) {
  return ctx.db
    .select({ id: threads.id, title: threads.title })
    .from(threads)
    .where(and(eq(threads.forumId, thread.forumId), ne(threads.id, thread.id), notInArray(threads.status, ["deleted", HELD])))
    .orderBy(desc(threads.lastPostAt))
    .limit(50);
}
