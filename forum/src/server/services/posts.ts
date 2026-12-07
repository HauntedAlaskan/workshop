import { and, asc, count, desc, eq, inArray, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { HELD } from "@/lib/constants";
import { z } from "zod";
import {
  attachments,
  awards,
  postEdits,
  postReactions,
  posts,
  ranks,
  threadPrefixes,
  threads,
  threadSubscriptions,
  userAwards,
  users,
  type Group,
  type Post,
  type Thread,
  type User,
} from "@/db/schema";
import { buildQuote, countLinks, extractMentions, extractQuotedPostIds, renderBBCode } from "@/lib/bbcode";
import { REACTIONS, type ReactionKey } from "@/lib/constants";
import type { ForumAccess } from "@/lib/permissions";
import { threadTitleSchema } from "@/lib/validation";
import { AppError, ForbiddenError, NotFoundError, type Ctx } from "../ctx";
import { auditStmt, ipLogStmt } from "../audit";
import { runBatch, type Stmt } from "../batch";
import { creditStmts } from "../credits";
import { cooldown, enforce } from "../ratelimit";
import { getSettings, type SiteSettings } from "../settings";
import { forumAccessFor, isStaff, loadAllGroups, viewerForUser, type Viewer } from "../session";
import { filterText } from "./content";
import { getForum, prefixesForForum, recountForum, recountThread, recountUser, markThreadRead } from "./forum";
import { notifyMany, type NotifyInput } from "./notify";
import { indexPostStmt, reindexPost, setIndexedTitle } from "./search";

type UserViewer = Viewer & { user: User };

/* ─────────────── Guards ─────────────── */

export function assertCanPost(ctx: Ctx, viewer: Viewer, settings: SiteSettings): asserts viewer is UserViewer {
  if (!viewer.user) throw new AppError("You need to be logged in to post.", 401);
  if (viewer.perms.isBanned) throw new ForbiddenError("Your account is banned.");
  if (settings.requireEmailVerification && !viewer.user.emailVerifiedAt) throw new ForbiddenError("Please verify your email address before posting.");
  if (viewer.user.mutedUntil && viewer.user.mutedUntil > ctx.now()) throw new ForbiddenError("You are muted and cannot post right now.");
}

async function floodControl(ctx: Ctx, viewer: UserViewer, settings: SiteSettings) {
  if (viewer.perms.bypassFlood) return;
  await cooldown(ctx.env.KV, `post:${viewer.user.id}`, settings.postFloodSeconds, ctx.now());
  await enforce(ctx.env.KV, `posts-hour:${viewer.user.id}`, settings.postsPerHour, 3600, ctx.now());
}

function contentSchema(settings: SiteSettings) {
  return z
    .string()
    .trim()
    .min(2, "Your message is too short.")
    .max(settings.maxPostLength, `Your message is too long (max ${settings.maxPostLength} characters).`);
}

function checkNewUserLinks(viewer: UserViewer, settings: SiteSettings, content: string) {
  if (isStaff(viewer)) return;
  if (viewer.user.postCount >= settings.newUserPostThreshold) return;
  const n = countLinks(content);
  if (n > settings.newUserMaxLinks) {
    throw new AppError(
      settings.newUserMaxLinks === 0
        ? `New accounts cannot post links or images until they have ${settings.newUserPostThreshold} posts.`
        : `New accounts can post at most ${settings.newUserMaxLinks} links until they have ${settings.newUserPostThreshold} posts.`,
    );
  }
}

function needsApproval(viewer: UserViewer, settings: SiteSettings) {
  return !isStaff(viewer) && viewer.user.approvedPostCount < settings.newUserApprovalPosts;
}

/** Users (from `userIds`) who can read the forum — used to avoid leaking private forums via notifications. */
export async function filterForumReaders(ctx: Ctx, userIds: number[], forumId: number): Promise<number[]> {
  const ids = [...new Set(userIds)].slice(0, 300);
  if (!ids.length) return [];
  const us = await ctx.db.select().from(users).where(and(inArray(users.id, ids), isNull(users.deletedAt)));
  const out: number[] = [];
  const cache = new Map<string, boolean>();
  for (const u of us) {
    const v = await viewerForUser(ctx, u);
    const key = v.groups.map((g) => g.id).sort().join(",") + (v.perms.isBanned ? "b" : "");
    if (!cache.has(key)) cache.set(key, (await forumAccessFor(ctx, v)).get(forumId).canRead);
    if (cache.get(key)) out.push(u.id);
  }
  return out;
}

/* ─────────────── Attachments ─────────────── */

async function claimAttachments(ctx: Ctx, userId: number, postId: number, ids: number[], settings: SiteSettings) {
  const clean = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
  if (!clean.length) return;
  const existing = await ctx.db.select({ c: count() }).from(attachments).where(eq(attachments.postId, postId)).get();
  if ((existing?.c ?? 0) + clean.length > settings.attachmentsPerPost) {
    throw new AppError(`At most ${settings.attachmentsPerPost} attachments per post.`);
  }
  await ctx.db
    .update(attachments)
    .set({ postId })
    .where(and(inArray(attachments.id, clean), eq(attachments.userId, userId), isNull(attachments.postId)))
    .run();
}

function parseIds(v: unknown): number[] {
  if (Array.isArray(v)) return v.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 20);
  if (typeof v === "string" && v) return v.split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 20);
  return [];
}

/* ─────────────── Publishing effects ─────────────── */

/**
 * Side effects when a post becomes visible (on creation, or later on approval): counters,
 * credits, approval progress, search index, subscriptions and notifications.
 */
export async function publishEffects(ctx: Ctx, post: Post, thread: Thread, isFirst: boolean) {
  const settings = await getSettings(ctx);
  const stmts: Stmt[] = [ctx.db.update(users).set({ approvedPostCount: sql`${users.approvedPostCount} + 1` }).where(eq(users.id, post.userId))];
  const amount = isFirst ? settings.creditsPerThread : settings.creditsPerPost;
  if (amount > 0) stmts.push(...creditStmts(ctx, post.userId, amount, isFirst ? "thread" : "post", `${isFirst ? "Thread" : "Reply"} #${post.id}`));
  stmts.push(
    ctx.db.insert(threadSubscriptions).values({ userId: post.userId, threadId: thread.id, createdAt: ctx.now() }).onConflictDoNothing(),
  );
  await runBatch(ctx.db, stmts);
  await recountThread(ctx, thread.id);
  await recountForum(ctx, thread.forumId);
  await recountUser(ctx, post.userId);

  const author = await ctx.db.select({ username: users.username }).from(users).where(eq(users.id, post.userId)).get();
  const name = author?.username ?? "Someone";
  const items: NotifyInput[] = [];
  const quoted = extractQuotedPostIds(post.content);
  if (quoted.length) {
    const qp = await ctx.db.select({ userId: posts.userId }).from(posts).where(inArray(posts.id, quoted));
    for (const q of qp) items.push({ userId: q.userId, type: "quote", actorId: post.userId, threadId: thread.id, postId: post.id, text: `${name} quoted you in "${thread.title}"` });
  }
  const mentions = extractMentions(post.content);
  if (mentions.length) {
    const mu = await ctx.db.select({ id: users.id }).from(users).where(and(inArray(users.usernameLower, mentions), isNull(users.deletedAt)));
    for (const m of mu) items.push({ userId: m.id, type: "mention", actorId: post.userId, threadId: thread.id, postId: post.id, text: `${name} mentioned you in "${thread.title}"` });
  }
  if (!isFirst) {
    const subs = await ctx.db.select({ userId: threadSubscriptions.userId }).from(threadSubscriptions).where(eq(threadSubscriptions.threadId, thread.id)).limit(300);
    for (const s of subs) items.push({ userId: s.userId, type: "reply", actorId: post.userId, threadId: thread.id, postId: post.id, text: `${name} replied to "${thread.title}"` });
  }
  if (items.length) {
    const readers = new Set(await filterForumReaders(ctx, items.map((i) => i.userId), thread.forumId));
    await notifyMany(ctx, items.filter((i) => readers.has(i.userId)));
  }
}

/* ─────────────── Create ─────────────── */

export interface NewThreadInput {
  forumId: number;
  title: string;
  content: string;
  prefixId?: number | null;
  attachmentIds?: unknown;
  sticky?: boolean;
  locked?: boolean;
  announcement?: boolean;
}

export async function createThread(ctx: Ctx, viewer: Viewer, access: ForumAccess, input: NewThreadInput) {
  const settings = await getSettings(ctx);
  assertCanPost(ctx, viewer, settings);
  const forum = await getForum(ctx, input.forumId);
  if (!forum || !access.get(forum.id).canView) throw new NotFoundError("Forum not found.");
  const staff = isStaff(viewer);
  if (!access.get(forum.id).canPostThread) throw new ForbiddenError("You cannot start threads in this forum.");
  if (forum.isClosed && !staff) throw new ForbiddenError("This forum is closed.");

  const title = await filterText(ctx, threadTitleSchema.parse(input.title));
  const content = await filterText(ctx, contentSchema(settings).parse(input.content));
  let prefixId: number | null = null;
  if (input.prefixId) {
    const allowed = await prefixesForForum(ctx, forum.id);
    if (!allowed.some((p) => p.id === input.prefixId)) throw new AppError("That prefix is not available in this forum.");
    prefixId = input.prefixId;
  }
  checkNewUserLinks(viewer, settings, content);
  await floodControl(ctx, viewer, settings);

  const now = ctx.now();
  const pending = needsApproval(viewer, settings);
  const status = pending ? "pending" : "visible";
  const thread = await ctx.db
    .insert(threads)
    .values({
      forumId: forum.id,
      userId: viewer.user.id,
      title,
      prefixId,
      status,
      isSticky: staff && !!input.sticky,
      isLocked: staff && !!input.locked,
      isAnnouncement: staff && !!input.announcement,
      lastPostAt: now,
      lastPostUserId: viewer.user.id,
      createdAt: now,
    })
    .returning()
    .get();
  const post = await ctx.db
    .insert(posts)
    .values({ threadId: thread.id, forumId: forum.id, userId: viewer.user.id, content, status, createdAt: now, ip: ctx.ip })
    .returning()
    .get();
  await runBatch(ctx.db, [
    ctx.db.update(threads).set({ firstPostId: post.id, lastPostId: post.id }).where(eq(threads.id, thread.id)),
    indexPostStmt(ctx, post, title),
    ipLogStmt(ctx, viewer.user.id, "post"),
  ]);
  await claimAttachments(ctx, viewer.user.id, post.id, parseIds(input.attachmentIds), settings);
  const fresh = { ...thread, firstPostId: post.id, lastPostId: post.id };
  if (!pending) await publishEffects(ctx, post, fresh, true);
  return { thread: fresh, post, pending };
}

export async function createReply(ctx: Ctx, viewer: Viewer, access: ForumAccess, input: { threadId: number; content: string; attachmentIds?: unknown }) {
  const settings = await getSettings(ctx);
  assertCanPost(ctx, viewer, settings);
  const thread = await ctx.db.select().from(threads).where(eq(threads.id, input.threadId)).get();
  const staff = isStaff(viewer);
  if (!thread || !access.get(thread.forumId).canRead || (thread.status !== "visible" && !staff && thread.userId !== viewer.user.id)) {
    throw new NotFoundError("Thread not found.");
  }
  if (thread.status === "deleted") throw new ForbiddenError("This thread has been deleted.");
  if (!access.get(thread.forumId).canReply) throw new ForbiddenError("You cannot reply in this forum.");
  const forum = await getForum(ctx, thread.forumId);
  if (!staff && (thread.isLocked || forum?.isClosed)) throw new ForbiddenError("This thread is locked.");

  const content = await filterText(ctx, contentSchema(settings).parse(input.content));
  checkNewUserLinks(viewer, settings, content);
  await floodControl(ctx, viewer, settings);

  const pending = needsApproval(viewer, settings) || thread.status === "pending";
  const post = await ctx.db
    .insert(posts)
    .values({ threadId: thread.id, forumId: thread.forumId, userId: viewer.user.id, content, status: pending ? "pending" : "visible", createdAt: ctx.now(), ip: ctx.ip })
    .returning()
    .get();
  await runBatch(ctx.db, [indexPostStmt(ctx, post, null), ipLogStmt(ctx, viewer.user.id, "post")]);
  await claimAttachments(ctx, viewer.user.id, post.id, parseIds(input.attachmentIds), settings);
  if (!pending) {
    await publishEffects(ctx, post, thread, false);
    await markThreadRead(ctx, viewer.user.id, thread.id, ctx.now());
  }
  return { post, pending };
}

/* ─────────────── Edit / delete ─────────────── */

export async function loadPostContext(ctx: Ctx, postId: number) {
  const row = await ctx.db
    .select({ post: posts, thread: threads })
    .from(posts)
    .innerJoin(threads, eq(threads.id, posts.threadId))
    .where(eq(posts.id, postId))
    .get();
  // Content escalated to NCMEC is out of reach of every tool, staff included.
  if (!row || row.post.status === HELD || row.thread.status === HELD) return null;
  return row;
}

export function canEditPost(ctx: Ctx, viewer: Viewer, access: ForumAccess, post: Post, thread: Thread, settings: SiteSettings) {
  if (!viewer.user || viewer.perms.isBanned) return false;
  if (!access.get(thread.forumId).canRead) return false;
  if (isStaff(viewer)) return true;
  if (post.userId !== viewer.user.id || !viewer.perms.canEditOwnPosts) return false;
  if (post.status === "deleted" || thread.status === "deleted" || thread.isLocked) return false;
  if (viewer.user.mutedUntil && viewer.user.mutedUntil > ctx.now()) return false;
  if (settings.editWindowMinutes > 0 && ctx.now() - post.createdAt > settings.editWindowMinutes * 60_000) return false;
  return true;
}

export function canDeletePost(viewer: Viewer, access: ForumAccess, post: Post, thread: Thread) {
  if (!viewer.user || viewer.perms.isBanned) return false;
  if (!access.get(thread.forumId).canRead) return false;
  if (isStaff(viewer)) return true;
  return post.userId === viewer.user.id && viewer.perms.canDeleteOwnPosts && post.status !== "deleted" && !thread.isLocked;
}

export async function editPost(
  ctx: Ctx,
  viewer: Viewer,
  access: ForumAccess,
  input: { postId: number; content: string; reason?: string; title?: string; prefixId?: number | null; attachmentIds?: unknown; removeAttachmentIds?: unknown },
) {
  const settings = await getSettings(ctx);
  const row = await loadPostContext(ctx, input.postId);
  if (!row || !access.get(row.thread.forumId).canRead) throw new NotFoundError("Post not found.");
  const { post, thread } = row;
  if (!canEditPost(ctx, viewer, access, post, thread, settings)) throw new ForbiddenError("You cannot edit this post.");
  const user = viewer.user!;
  const content = await filterText(ctx, contentSchema(settings).parse(input.content));
  if (!isStaff(viewer)) checkNewUserLinks(viewer as UserViewer, settings, content);
  const reason = z.string().trim().max(200).parse(input.reason ?? "");
  const isFirst = thread.firstPostId === post.id;
  const stmts: Stmt[] = [];
  if (content !== post.content) {
    stmts.push(
      ctx.db.insert(postEdits).values({ postId: post.id, userId: user.id, oldContent: post.content, reason, createdAt: ctx.now() }),
      ctx.db
        .update(posts)
        .set({ content, editedAt: ctx.now(), editedBy: user.id, editCount: sql`${posts.editCount} + 1` })
        .where(eq(posts.id, post.id)),
    );
  }
  let newTitle: string | null = null;
  if (isFirst && input.title !== undefined) {
    newTitle = await filterText(ctx, threadTitleSchema.parse(input.title));
    let prefixId: number | null = input.prefixId ?? null;
    if (prefixId) {
      const allowed = await prefixesForForum(ctx, thread.forumId);
      if (!allowed.some((p) => p.id === prefixId)) prefixId = thread.prefixId;
    }
    stmts.push(ctx.db.update(threads).set({ title: newTitle, prefixId }).where(eq(threads.id, thread.id)));
  }
  if (isStaff(viewer) && post.userId !== user.id) stmts.push(auditStmt(ctx, user.id, "post.edit", "post", post.id, { reason }));
  const removeIds = parseIds(input.removeAttachmentIds);
  if (removeIds.length) {
    const rm = await ctx.db.select().from(attachments).where(and(eq(attachments.postId, post.id), inArray(attachments.id, removeIds)));
    if (rm.length) {
      await ctx.env.UPLOADS.delete(rm.map((a) => a.r2Key));
      stmts.push(ctx.db.delete(attachments).where(inArray(attachments.id, rm.map((a) => a.id))));
    }
  }
  await runBatch(ctx.db, stmts);
  await claimAttachments(ctx, post.userId, post.id, parseIds(input.attachmentIds), settings);
  if (content !== post.content) await reindexPost(ctx, { ...post, content }, isFirst ? (newTitle ?? thread.title) : null);
  else if (newTitle && isFirst) await setIndexedTitle(ctx, post.id, newTitle);
  if (newTitle && thread.status === "visible") await recountForum(ctx, thread.forumId);
  return { post: { ...post, content }, thread };
}

/**
 * Soft-deletes a post (or the whole thread when it is the first post). Staff can restore.
 * Credits earned for the content are revoked (clamped to the user's balance).
 */
export async function softDeletePost(ctx: Ctx, viewer: Viewer, access: ForumAccess, postId: number, reason = "") {
  const row = await loadPostContext(ctx, postId);
  if (!row) throw new NotFoundError("Post not found.");
  const { post, thread } = row;
  if (!canDeletePost(viewer, access, post, thread)) throw new ForbiddenError("You cannot delete this post.");
  const actor = viewer.user!;
  const now = ctx.now();
  const settings = await getSettings(ctx);
  if (thread.firstPostId === post.id) {
    await runBatch(ctx.db, [
      ctx.db.update(threads).set({ status: "deleted", deletedAt: now, deletedBy: actor.id }).where(eq(threads.id, thread.id)),
      ctx.db.update(posts).set({ status: "deleted", deletedAt: now, deletedBy: actor.id }).where(eq(posts.id, post.id)),
      auditStmt(ctx, actor.id, "thread.delete", "thread", thread.id, { reason, title: thread.title }),
    ]);
    if (thread.status === "visible") await revokeCredits(ctx, thread.userId, settings.creditsPerThread, `Thread #${thread.id} deleted`);
  } else {
    await runBatch(ctx.db, [
      ctx.db.update(posts).set({ status: "deleted", deletedAt: now, deletedBy: actor.id }).where(eq(posts.id, post.id)),
      auditStmt(ctx, actor.id, "post.delete", "post", post.id, { reason, threadId: thread.id }),
    ]);
    if (post.status === "visible") await revokeCredits(ctx, post.userId, settings.creditsPerPost, `Post #${post.id} deleted`);
  }
  await recountThread(ctx, thread.id);
  await recountForum(ctx, thread.forumId);
  await recountUser(ctx, post.userId);
  if (thread.userId !== post.userId) await recountUser(ctx, thread.userId);
  return { thread, post, threadDeleted: thread.firstPostId === post.id };
}

export async function revokeCredits(ctx: Ctx, userId: number, amount: number, note: string) {
  if (amount <= 0) return;
  const u = await ctx.db.select({ credits: users.credits }).from(users).where(eq(users.id, userId)).get();
  const take = Math.min(amount, u?.credits ?? 0);
  if (take > 0) await runBatch(ctx.db, [...creditStmts(ctx, userId, -take, "admin", note)]);
}

/* ─────────────── Reading ─────────────── */

export function rankFor(allRanks: { title: string; minPosts: number; stars: number; color: string }[], postCount: number) {
  let best: (typeof allRanks)[number] | null = null;
  for (const r of allRanks) if (postCount >= r.minPosts && (!best || r.minPosts > best.minPosts)) best = r;
  return best;
}

/** Whether the viewer may see [hide] content in this thread: staff, or anyone with a visible reply. */
export async function viewerHasReplied(ctx: Ctx, viewer: Viewer, threadId: number) {
  if (!viewer.user) return false;
  const r = await ctx.db
    .select({ id: posts.id })
    .from(posts)
    .where(and(eq(posts.threadId, threadId), eq(posts.userId, viewer.user.id), eq(posts.status, "visible")))
    .limit(1)
    .get();
  return !!r;
}

export function canSeeHiddenIn(viewer: Viewer, postAuthorId: number, replied: boolean) {
  return isStaff(viewer) || replied || (!!viewer.user && viewer.user.id === postAuthorId);
}

export type PostAuthor = Pick<
  User,
  "id" | "username" | "avatarKey" | "groupId" | "postCount" | "reputation" | "credits" | "createdAt" | "signature" | "displayTitle" | "deletedAt" | "warningPoints"
>;

export interface PostView {
  post: Post;
  author: PostAuthor | null;
  group: Group | null;
  rank: { title: string; stars: number; color: string } | null;
  awards: { name: string; icon: string; imageKey: string | null }[];
  html: string;
  signatureHtml: string;
  attachments: (typeof attachments.$inferSelect)[];
  reactions: { reaction: string; count: number }[];
  myReaction: string | null;
  editedByName: string | null;
  canEdit: boolean;
  canDelete: boolean;
  position: number;
}

export async function getThreadView(ctx: Ctx, viewer: Viewer, access: ForumAccess, threadId: number, page: number) {
  const settings = await getSettings(ctx);
  const thread = await ctx.db.select().from(threads).where(eq(threads.id, threadId)).get();
  const staff = isStaff(viewer);
  if (!thread || thread.status === HELD || !access.get(thread.forumId).canView) throw new NotFoundError("Thread not found.");
  if (!access.get(thread.forumId).canRead) throw new ForbiddenError("You do not have permission to read this forum.");
  if (thread.status === "deleted" && !staff) throw new NotFoundError("Thread not found.");
  if (thread.status === "pending" && !staff && thread.userId !== viewer.user?.id) throw new NotFoundError("Thread not found.");

  const statusCond = staff
    ? ne(posts.status, HELD)
    : viewer.user
      ? or(eq(posts.status, "visible"), and(eq(posts.status, "pending"), eq(posts.userId, viewer.user.id)))
      : eq(posts.status, "visible");
  const where = statusCond ? and(eq(posts.threadId, thread.id), statusCond) : eq(posts.threadId, thread.id);
  const total = (await ctx.db.select({ c: count() }).from(posts).where(where).get())?.c ?? 0;
  const perPage = settings.postsPerPage;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const p = Math.min(Math.max(1, page), pages);
  const rows = await ctx.db
    .select()
    .from(posts)
    .where(where)
    .orderBy(asc(posts.createdAt), asc(posts.id))
    .limit(perPage)
    .offset((p - 1) * perPage);

  const postIds = rows.map((r) => r.id);
  const authorIds = [...new Set(rows.flatMap((r) => [r.userId, r.editedBy ?? 0]).filter(Boolean))];
  const [authors, allGroups, allRanks, atts, reacts, mine, replied, awardRows] = await Promise.all([
    authorIds.length
      ? ctx.db
          .select({
            id: users.id,
            username: users.username,
            avatarKey: users.avatarKey,
            groupId: users.groupId,
            postCount: users.postCount,
            reputation: users.reputation,
            credits: users.credits,
            createdAt: users.createdAt,
            signature: users.signature,
            displayTitle: users.displayTitle,
            deletedAt: users.deletedAt,
            warningPoints: users.warningPoints,
          })
          .from(users)
          .where(inArray(users.id, authorIds))
      : Promise.resolve([] as PostAuthor[]),
    loadAllGroups(ctx),
    ctx.db.select().from(ranks),
    postIds.length ? ctx.db.select().from(attachments).where(inArray(attachments.postId, postIds)) : Promise.resolve([]),
    postIds.length
      ? ctx.db
          .select({ postId: postReactions.postId, reaction: postReactions.reaction, c: count() })
          .from(postReactions)
          .where(inArray(postReactions.postId, postIds))
          .groupBy(postReactions.postId, postReactions.reaction)
      : Promise.resolve([]),
    viewer.user && postIds.length
      ? ctx.db.select().from(postReactions).where(and(inArray(postReactions.postId, postIds), eq(postReactions.userId, viewer.user.id)))
      : Promise.resolve([]),
    viewerHasReplied(ctx, viewer, thread.id),
    authorIds.length
      ? ctx.db
          .select({ userId: userAwards.userId, name: awards.name, icon: awards.icon, imageKey: awards.imageKey })
          .from(userAwards)
          .innerJoin(awards, eq(awards.id, userAwards.awardId))
          .where(inArray(userAwards.userId, authorIds))
      : Promise.resolve([]),
  ]);
  const authorById = new Map(authors.map((a) => [a.id, a]));
  const groupById = new Map(allGroups.map((g) => [g.id, g]));
  const sigGroupAllowed = (gid: number) => groupById.get(gid)?.canUseSignature !== false;

  const views: PostView[] = rows.map((post, i) => {
    const author = authorById.get(post.userId) ?? null;
    const canSee = canSeeHiddenIn(viewer, post.userId, replied);
    return {
      post,
      author,
      group: author ? (groupById.get(author.groupId) ?? null) : null,
      rank: author ? rankFor(allRanks, author.postCount) : null,
      awards: awardRows.filter((a) => a.userId === post.userId).slice(0, 8),
      html: renderBBCode(post.content, { canSeeHidden: canSee, mentions: true }),
      signatureHtml:
        author?.signature && sigGroupAllowed(author.groupId)
          ? renderBBCode(author.signature, { canSeeHidden: false, disallow: ["hide", "quote", "spoiler", "code", "list"] })
          : "",
      attachments: atts.filter((a) => a.postId === post.id),
      reactions: reacts.filter((r) => r.postId === post.id).map((r) => ({ reaction: r.reaction, count: r.c })),
      myReaction: mine.find((m) => m.postId === post.id)?.reaction ?? null,
      editedByName: post.editedBy ? (authorById.get(post.editedBy)?.username ?? null) : null,
      canEdit: canEditPost(ctx, viewer, access, post, thread, settings),
      canDelete: canDeletePost(viewer, access, post, thread),
      position: (p - 1) * perPage + i + 1,
    };
  });

  const forum = (await getForum(ctx, thread.forumId))!;
  const prefix = thread.prefixId ? await ctx.db.select().from(threadPrefixes).where(eq(threadPrefixes.id, thread.prefixId)).get() : null;
  const subscribed = viewer.user
    ? !!(await ctx.db
        .select()
        .from(threadSubscriptions)
        .where(and(eq(threadSubscriptions.userId, viewer.user.id), eq(threadSubscriptions.threadId, thread.id)))
        .get())
    : false;
  const fp = access.get(thread.forumId);
  const canReply = !!viewer.user && fp.canReply && !viewer.perms.isBanned && (staff || (!thread.isLocked && !forum.isClosed)) && thread.status !== "deleted";

  if (viewer.user) {
    const lastShown = rows.length ? rows[rows.length - 1].createdAt : ctx.now();
    ctx.waitUntil(markThreadRead(ctx, viewer.user.id, thread.id, p === pages ? Math.max(lastShown, thread.lastPostAt) : lastShown).catch(() => {}));
  }
  ctx.waitUntil(
    ctx.db
      .update(threads)
      .set({ viewCount: sql`${threads.viewCount} + 1` })
      .where(eq(threads.id, thread.id))
      .run()
      .catch(() => {}),
  );

  return { thread, forum, prefix, posts: views, page: p, pages, total, canReply, subscribed, replied, staff, perPage };
}

/** Page number and anchor for a post (for /post/[id] permalinks). */
export async function locatePost(ctx: Ctx, viewer: Viewer, access: ForumAccess, postId: number) {
  const row = await loadPostContext(ctx, postId);
  if (!row || !access.get(row.thread.forumId).canRead) return null;
  const staff = isStaff(viewer);
  if (!staff && row.post.status !== "visible" && row.post.userId !== viewer.user?.id) return null;
  if (!staff && row.thread.status === "deleted") return null;
  const settings = await getSettings(ctx);
  const statusCond = staff ? ne(posts.status, HELD) : eq(posts.status, "visible");
  const before = await ctx.db
    .select({ c: count() })
    .from(posts)
    .where(
      and(
        eq(posts.threadId, row.thread.id),
        or(lt(posts.createdAt, row.post.createdAt), and(eq(posts.createdAt, row.post.createdAt), lt(posts.id, row.post.id))),
        statusCond,
      ),
    )
    .get();
  return { threadId: row.thread.id, page: Math.floor((before?.c ?? 0) / settings.postsPerPage) + 1 };
}

/** Quote BBCode for a set of posts the viewer may read. Hidden blocks are never included. */
export async function quotesFor(ctx: Ctx, viewer: Viewer, access: ForumAccess, postIds: number[]) {
  const ids = postIds.filter((n) => Number.isInteger(n) && n > 0).slice(0, 10);
  if (!ids.length) return "";
  const rows = await ctx.db
    .select({ post: posts, thread: threads, username: users.username })
    .from(posts)
    .innerJoin(threads, eq(threads.id, posts.threadId))
    .innerJoin(users, eq(users.id, posts.userId))
    .where(and(inArray(posts.id, ids), eq(posts.status, "visible"), eq(threads.status, "visible")))
    .orderBy(asc(posts.id));
  return rows
    .filter((r) => access.get(r.thread.forumId).canRead)
    .map((r) => buildQuote(r.username, r.post.id, r.post.content))
    .join("\n");
}

export async function postEditHistory(ctx: Ctx, viewer: Viewer, postId: number) {
  if (!isStaff(viewer)) throw new ForbiddenError("Only moderators can view edit history.");
  const row = await loadPostContext(ctx, postId);
  if (!row) throw new NotFoundError("Post not found.");
  const edits = await ctx.db
    .select({ edit: postEdits, username: users.username })
    .from(postEdits)
    .leftJoin(users, eq(users.id, postEdits.userId))
    .where(eq(postEdits.postId, postId))
    .orderBy(desc(postEdits.id));
  return { ...row, edits };
}

/* ─────────────── Reactions ─────────────── */

export async function toggleReaction(ctx: Ctx, viewer: Viewer, access: ForumAccess, postId: number, reaction: string) {
  if (!viewer.user || viewer.perms.isBanned) throw new AppError("You need to be logged in.", 401);
  if (!viewer.perms.canReact) throw new ForbiddenError("You cannot react to posts.");
  if (!(reaction in REACTIONS)) throw new AppError("Unknown reaction.");
  const row = await loadPostContext(ctx, postId);
  if (!row || row.post.status !== "visible" || row.thread.status !== "visible" || !access.get(row.thread.forumId).canRead) throw new NotFoundError("Post not found.");
  if (row.post.userId === viewer.user.id) throw new AppError("You cannot react to your own post.");
  await enforce(ctx.env.KV, `react:${viewer.user.id}`, 60, 60, ctx.now());
  const existing = await ctx.db
    .select()
    .from(postReactions)
    .where(and(eq(postReactions.postId, postId), eq(postReactions.userId, viewer.user.id)))
    .get();
  let result: ReactionKey | null;
  if (existing && existing.reaction === reaction) {
    await ctx.db.delete(postReactions).where(and(eq(postReactions.postId, postId), eq(postReactions.userId, viewer.user.id))).run();
    result = null;
  } else if (existing) {
    await ctx.db
      .update(postReactions)
      .set({ reaction, createdAt: ctx.now() })
      .where(and(eq(postReactions.postId, postId), eq(postReactions.userId, viewer.user.id)))
      .run();
    result = reaction as ReactionKey;
  } else {
    await ctx.db.insert(postReactions).values({ postId, userId: viewer.user.id, reaction, createdAt: ctx.now() }).run();
    result = reaction as ReactionKey;
    await notifyMany(ctx, [
      {
        userId: row.post.userId,
        type: "like",
        actorId: viewer.user.id,
        threadId: row.thread.id,
        postId,
        text: `${viewer.user.username} reacted ${REACTIONS[reaction as ReactionKey]} to your post in "${row.thread.title}"`,
      },
    ]);
  }
  const c = await ctx.db.select({ c: count() }).from(postReactions).where(eq(postReactions.postId, postId)).get();
  await ctx.db.update(posts).set({ likeCount: c?.c ?? 0 }).where(eq(posts.id, postId)).run();
  return result;
}

/* ─────────────── Forum listing ─────────────── */

export async function listForumThreads(ctx: Ctx, viewer: Viewer, forumId: number, page: number, perPage: number) {
  const staff = isStaff(viewer);
  const statusCond = staff
    ? notInArray(threads.status, ["deleted", HELD])
    : viewer.user
      ? or(eq(threads.status, "visible"), and(eq(threads.status, "pending"), eq(threads.userId, viewer.user.id)))
      : eq(threads.status, "visible");
  const where = and(eq(threads.forumId, forumId), eq(threads.isAnnouncement, false), statusCond);
  const total = (await ctx.db.select({ c: count() }).from(threads).where(where).get())?.c ?? 0;
  const rows = await ctx.db
    .select()
    .from(threads)
    .where(where)
    .orderBy(desc(threads.isSticky), desc(threads.lastPostAt))
    .limit(perPage)
    .offset((page - 1) * perPage);
  return { rows, total, pages: Math.max(1, Math.ceil(total / perPage)) };
}

/** Announcement threads shown at the top of every forum the viewer can read. */
export async function listAnnouncements(ctx: Ctx, access: ForumAccess) {
  const rows = await ctx.db
    .select()
    .from(threads)
    .where(and(eq(threads.isAnnouncement, true), eq(threads.status, "visible")))
    .orderBy(desc(threads.createdAt))
    .limit(10);
  return rows.filter((t) => access.get(t.forumId).canRead);
}

export async function usersByIds(ctx: Ctx, ids: number[]) {
  const clean = [...new Set(ids.filter(Boolean))];
  if (!clean.length) return new Map<number, { id: number; username: string; groupId: number }>();
  const rows = await ctx.db.select({ id: users.id, username: users.username, groupId: users.groupId }).from(users).where(inArray(users.id, clean));
  return new Map(rows.map((r) => [r.id, r]));
}

export async function subscribe(ctx: Ctx, viewer: Viewer, access: ForumAccess, threadId: number, on: boolean) {
  if (!viewer.user) throw new AppError("You need to be logged in.", 401);
  if (on) {
    const t = await ctx.db.select().from(threads).where(eq(threads.id, threadId)).get();
    if (!t || !access.get(t.forumId).canRead) throw new NotFoundError("Thread not found.");
    await ctx.db.insert(threadSubscriptions).values({ userId: viewer.user.id, threadId, createdAt: ctx.now() }).onConflictDoNothing().run();
  } else {
    await ctx.db.delete(threadSubscriptions).where(and(eq(threadSubscriptions.userId, viewer.user.id), eq(threadSubscriptions.threadId, threadId))).run();
  }
}
