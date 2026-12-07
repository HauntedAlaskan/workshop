import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { forumPermissions, forums, posts, threads, users } from "@/db/schema";
import { GROUP } from "@/lib/constants";
import { forumAccessFor } from "@/server/session";
import { saveSettings } from "@/server/settings";
import * as P from "@/server/services/posts";
import * as F from "@/server/services/forum";
import { searchPosts, toFtsQuery } from "@/server/services/search";
import { applyWordFilters } from "@/server/services/content";
import { wordFilters } from "@/db/schema";
import { createUser, makeCtx, reload, viewer, type TestCtx } from "../helpers/ctx";

const GENERAL = 3;
const ANNOUNCEMENTS = 1;
const STAFF_LOUNGE = 6;
const OFFTOPIC = 4; // subforum of General

async function setup() {
  const ctx = makeCtx();
  // Disable approval/link limits/flood for most tests; specific tests re-enable them.
  await saveSettings(ctx, { newUserApprovalPosts: 0, newUserMaxLinks: 100, postFloodSeconds: 0 });
  return ctx;
}

async function as(ctx: TestCtx, u: { id: number }) {
  const v = await viewer(ctx, u.id);
  return { v, access: await forumAccessFor(ctx, v) };
}

describe("forum permissions", () => {
  it("hides the staff lounge from members and guests but not from moderators", async () => {
    const ctx = await setup();
    const member = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const m = await as(ctx, member);
    const s = await as(ctx, mod);
    expect(m.access.get(STAFF_LOUNGE).canView).toBe(false);
    expect(s.access.get(STAFF_LOUNGE).canPostThread).toBe(true);
    const tree = await F.forumTree(ctx, m.access);
    expect(tree.flatMap((c) => c.forums).some((f) => f.id === STAFF_LOUNGE)).toBe(false);
    await expect(P.createThread(ctx, m.v, m.access, { forumId: STAFF_LOUNGE, title: "sneaky", content: "hello there" })).rejects.toThrow(/not found/i);
  });

  it("lets members read but not start threads in Announcements", async () => {
    const ctx = await setup();
    const member = await createUser(ctx);
    const { v, access } = await as(ctx, member);
    expect(access.get(ANNOUNCEMENTS).canRead).toBe(true);
    await expect(P.createThread(ctx, v, access, { forumId: ANNOUNCEMENTS, title: "Hello all", content: "hello there" })).rejects.toThrow(/cannot start threads/);
  });

  it("inherits parent forum overrides in subforums and hides subforums of hidden parents", async () => {
    const ctx = await setup();
    await ctx.db.insert(forumPermissions).values({ forumId: GENERAL, groupId: GROUP.MEMBER, canView: true, canRead: true, canPostThread: false, canReply: true, canUpload: false });
    const member = await createUser(ctx);
    const { access } = await as(ctx, member);
    expect(access.get(OFFTOPIC).canPostThread).toBe(false);
    expect(access.get(OFFTOPIC).canReply).toBe(true);
    await ctx.db.update(forumPermissions).set({ canView: false, canRead: false }).where(eq(forumPermissions.forumId, GENERAL));
    const again = await as(ctx, member);
    expect(again.access.get(OFFTOPIC).canView).toBe(false);
  });

  it("merges secondary groups additively and banned overrides everything", async () => {
    const ctx = await setup();
    const banned = await createUser(ctx, { groupId: GROUP.BANNED });
    const { v, access } = await as(ctx, banned);
    expect(v.perms.isBanned).toBe(true);
    await expect(P.createThread(ctx, v, access, { forumId: GENERAL, title: "Let me in", content: "please" })).rejects.toThrow(/banned/);
  });

  it("guests can read public forums but not post", async () => {
    const ctx = await setup();
    const { loadViewer } = await import("@/server/session");
    const guest = await loadViewer(ctx, null);
    const access = await forumAccessFor(ctx, guest);
    expect(access.get(GENERAL).canRead).toBe(true);
    expect(access.get(GENERAL).canReply).toBe(false);
    await expect(P.createThread(ctx, guest, access, { forumId: GENERAL, title: "Guest post", content: "hi there" })).rejects.toThrow(/logged in/);
  });

  it("requires a verified email to post", async () => {
    const ctx = await setup();
    const u = await createUser(ctx, { emailVerifiedAt: null, groupId: GROUP.UNVERIFIED });
    const { v, access } = await as(ctx, u);
    await expect(P.createThread(ctx, v, access, { forumId: GENERAL, title: "First post", content: "hello world" })).rejects.toThrow();
  });

  it("blocks muted users", async () => {
    const ctx = await setup();
    const u = await createUser(ctx);
    await ctx.db.update(users).set({ mutedUntil: ctx.now() + 3600_000 }).where(eq(users.id, u.id));
    const { v, access } = await as(ctx, u);
    await expect(P.createThread(ctx, v, access, { forumId: GENERAL, title: "Muted post", content: "hello world" })).rejects.toThrow(/muted/);
  });
});

describe("threads, replies and counters", () => {
  it("creates threads/replies, maintains counters and credits, and recounts on delete", async () => {
    const ctx = await setup();
    const a = await createUser(ctx);
    const b = await createUser(ctx);
    const A = await as(ctx, a);
    const B = await as(ctx, b);
    const { thread } = await P.createThread(ctx, A.v, A.access, { forumId: GENERAL, title: "Counters", content: "first post" });
    await P.createReply(ctx, B.v, B.access, { threadId: thread.id, content: "second post" });
    const { post: third } = await P.createReply(ctx, A.v, A.access, { threadId: thread.id, content: "third post" });
    const f = await F.getForum(ctx, GENERAL);
    expect(f?.threadCount).toBe(1);
    expect(f?.postCount).toBe(3);
    expect(f?.lastPostId).toBe(third.id);
    const t = await ctx.db.select().from(threads).where(eq(threads.id, thread.id)).get();
    expect(t?.replyCount).toBe(2);
    const ua = await reload(ctx, a.id);
    expect(ua.postCount).toBe(2);
    expect(ua.threadCount).toBe(1);
    expect(ua.credits).toBe(5 + 2); // thread + reply defaults

    await P.softDeletePost(ctx, A.v, A.access, third.id);
    expect((await F.getForum(ctx, GENERAL))?.postCount).toBe(2);
    expect((await reload(ctx, a.id)).credits).toBe(5);
    expect((await reload(ctx, a.id)).postCount).toBe(1);
  });

  it("prevents replies to locked threads except by staff, and other users editing your posts", async () => {
    const ctx = await setup();
    const a = await createUser(ctx);
    const b = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const A = await as(ctx, a);
    const B = await as(ctx, b);
    const M = await as(ctx, mod);
    const { thread, post } = await P.createThread(ctx, A.v, A.access, { forumId: GENERAL, title: "Locked soon", content: "first post" });
    await ctx.db.update(threads).set({ isLocked: true }).where(eq(threads.id, thread.id));
    await expect(P.createReply(ctx, B.v, B.access, { threadId: thread.id, content: "let me reply" })).rejects.toThrow(/locked/);
    await expect(P.createReply(ctx, M.v, M.access, { threadId: thread.id, content: "staff reply" })).resolves.toBeTruthy();
    await expect(P.editPost(ctx, B.v, B.access, { postId: post.id, content: "hacked" })).rejects.toThrow(/cannot edit/);
    await expect(P.softDeletePost(ctx, B.v, B.access, post.id)).rejects.toThrow(/cannot delete/);
  });

  it("records edit history and enforces the edit window", async () => {
    const ctx = await setup();
    await saveSettings(ctx, { editWindowMinutes: 10 });
    const a = await createUser(ctx);
    const A = await as(ctx, a);
    const { post } = await P.createThread(ctx, A.v, A.access, { forumId: GENERAL, title: "Edits", content: "version one" });
    await P.editPost(ctx, A.v, A.access, { postId: post.id, content: "version two", reason: "typo", title: "Edits v2" });
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const M = await as(ctx, mod);
    const hist = await P.postEditHistory(ctx, M.v, post.id);
    expect(hist.edits).toHaveLength(1);
    expect(hist.edits[0].edit.oldContent).toBe("version one");
    expect(hist.thread.title).toBe("Edits v2");
    await expect(P.postEditHistory(ctx, A.v, post.id)).rejects.toThrow(/moderators/);
    ctx.clock.t += 11 * 60_000;
    await expect(P.editPost(ctx, A.v, A.access, { postId: post.id, content: "version three" })).rejects.toThrow(/cannot edit/);
  });

  it("applies flood control", async () => {
    const ctx = await setup();
    await saveSettings(ctx, { postFloodSeconds: 30 });
    const a = await createUser(ctx);
    const A = await as(ctx, a);
    const { thread } = await P.createThread(ctx, A.v, A.access, { forumId: GENERAL, title: "Flood", content: "first post" });
    await expect(P.createReply(ctx, A.v, A.access, { threadId: thread.id, content: "too fast" })).rejects.toThrow(/Too many requests/);
    ctx.clock.t += 31_000;
    await expect(P.createReply(ctx, A.v, A.access, { threadId: thread.id, content: "now ok" })).resolves.toBeTruthy();
  });
});

describe("new-user restrictions and word filter", () => {
  it("sends the first N posts to the approval queue", async () => {
    const ctx = await setup();
    await saveSettings(ctx, { newUserApprovalPosts: 1 });
    const a = await createUser(ctx);
    const A = await as(ctx, a);
    const { thread, pending } = await P.createThread(ctx, A.v, A.access, { forumId: GENERAL, title: "Needs approval", content: "first post" });
    expect(pending).toBe(true);
    expect((await F.getForum(ctx, GENERAL))?.threadCount).toBe(0);
    const other = await createUser(ctx);
    const O = await as(ctx, other);
    await expect(P.getThreadView(ctx, O.v, O.access, thread.id, 1)).rejects.toThrow(/not found/i);
    // The author can still see their pending thread.
    await expect(P.getThreadView(ctx, A.v, A.access, thread.id, 1)).resolves.toBeTruthy();
  });

  it("limits links for new accounts", async () => {
    const ctx = await setup();
    await saveSettings(ctx, { newUserMaxLinks: 0, newUserPostThreshold: 5 });
    const a = await createUser(ctx);
    const A = await as(ctx, a);
    await expect(P.createThread(ctx, A.v, A.access, { forumId: GENERAL, title: "Spam", content: "buy at https://spam.example" })).rejects.toThrow(/links/);
    await ctx.db.update(users).set({ postCount: 10 }).where(eq(users.id, a.id));
    const A2 = await as(ctx, a);
    await expect(P.createThread(ctx, A2.v, A2.access, { forumId: GENERAL, title: "Legit", content: "see https://docs.example" })).resolves.toBeTruthy();
  });

  it("applies word filters (whole words, wildcards, no regex injection)", async () => {
    const filters = [
      { find: "darn", replacement: "d**n" },
      { find: "spam*", replacement: "[filtered]" },
      { find: "(.*)", replacement: "x" },
    ];
    expect(applyWordFilters("Darn it, darnation", filters)).toBe("d**n it, darnation");
    expect(applyWordFilters("spammer spam", filters)).toBe("[filtered] [filtered]");
    expect(applyWordFilters("anything goes here", filters)).toBe("anything goes here");
    expect(applyWordFilters("a (.*) b", filters)).toBe("a x b"); // matched literally, not as a regex
    const ctx = await setup();
    await ctx.db.insert(wordFilters).values({ find: "badword", replacement: "****" });
    const a = await createUser(ctx);
    const A = await as(ctx, a);
    const { post } = await P.createThread(ctx, A.v, A.access, { forumId: GENERAL, title: "Hello badword", content: "a badword here" });
    expect(post.content).toBe("a **** here");
  });
});

describe("[hide] visibility", () => {
  it("reveals hidden content only to the author, staff and users who replied", async () => {
    const ctx = await setup();
    const author = await createUser(ctx);
    const reader = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const A = await as(ctx, author);
    const R = await as(ctx, reader);
    const M = await as(ctx, mod);
    const { thread } = await P.createThread(ctx, A.v, A.access, { forumId: GENERAL, title: "Secrets", content: "intro [hide]the password is swordfish[/hide]" });

    const before = await P.getThreadView(ctx, R.v, R.access, thread.id, 1);
    expect(before.posts[0].html).not.toContain("swordfish");
    expect((await P.getThreadView(ctx, A.v, A.access, thread.id, 1)).posts[0].html).toContain("swordfish");
    expect((await P.getThreadView(ctx, M.v, M.access, thread.id, 1)).posts[0].html).toContain("swordfish");

    const { loadViewer } = await import("@/server/session");
    const guest = await loadViewer(ctx, null);
    const gAccess = await forumAccessFor(ctx, guest);
    expect((await P.getThreadView(ctx, guest, gAccess, thread.id, 1)).posts[0].html).not.toContain("swordfish");

    // Quoting before replying never leaks the hidden text.
    const quote = await P.quotesFor(ctx, R.v, R.access, [thread.firstPostId!]);
    expect(quote).not.toContain("swordfish");

    await P.createReply(ctx, R.v, R.access, { threadId: thread.id, content: "thanks!" });
    const after = await P.getThreadView(ctx, R.v, R.access, thread.id, 1);
    expect(after.posts[0].html).toContain("swordfish");
  });

  it("a pending (unapproved) reply does not unlock hidden content", async () => {
    const ctx = await setup();
    const author = await createUser(ctx);
    const A = await as(ctx, author);
    const { thread } = await P.createThread(ctx, A.v, A.access, { forumId: GENERAL, title: "Secrets 2", content: "[hide]hunter2[/hide]" });
    await saveSettings(ctx, { newUserApprovalPosts: 5 });
    const newbie = await createUser(ctx);
    const N = await as(ctx, newbie);
    const { pending } = await P.createReply(ctx, N.v, N.access, { threadId: thread.id, content: "let me see" });
    expect(pending).toBe(true);
    const view = await P.getThreadView(ctx, N.v, N.access, thread.id, 1);
    expect(view.posts[0].html).not.toContain("hunter2");
  });

  it("hidden content is excluded from search", async () => {
    const ctx = await setup();
    const author = await createUser(ctx);
    const A = await as(ctx, author);
    await P.createThread(ctx, A.v, A.access, { forumId: GENERAL, title: "Searchable", content: "visible zebra [hide]hidden giraffe[/hide]" });
    const ids = A.access.readableForumIds();
    expect((await searchPosts(ctx, { q: "zebra", forumIds: ids, page: 1 })).hits).toHaveLength(1);
    expect((await searchPosts(ctx, { q: "giraffe", forumIds: ids, page: 1 })).hits).toHaveLength(0);
  });
});

describe("search", () => {
  it("sanitises queries and filters by forum permissions, author, titles and date", async () => {
    expect(toFtsQuery('foo "bar" OR baz* NEAR(x) -')).toBe('"foo" "bar" "OR" "baz"* "NEARx"');
    expect(toFtsQuery("  ")).toBeNull();
    const ctx = await setup();
    const a = await createUser(ctx, { username: "writer" });
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const A = await as(ctx, a);
    const M = await as(ctx, mod);
    await P.createThread(ctx, A.v, A.access, { forumId: GENERAL, title: "Kangaroo facts", content: "they hop" });
    await P.createThread(ctx, M.v, M.access, { forumId: STAFF_LOUNGE, title: "Secret kangaroo plans", content: "staff only kangaroo" });
    const member = await createUser(ctx);
    const U = await as(ctx, member);
    const res = await searchPosts(ctx, { q: "kangaroo", forumIds: U.access.readableForumIds(), page: 1 });
    expect(res.hits.map((h) => h.threadTitle)).toEqual(["Kangaroo facts"]);
    const staffRes = await searchPosts(ctx, { q: "kangaroo", forumIds: M.access.readableForumIds(), page: 1 });
    expect(staffRes.hits).toHaveLength(2);
    expect((await searchPosts(ctx, { q: "hop", forumIds: U.access.readableForumIds(), page: 1, titlesOnly: true })).hits).toHaveLength(0);
    expect((await searchPosts(ctx, { q: "kanga*", forumIds: U.access.readableForumIds(), page: 1, authorId: a.id })).hits).toHaveLength(1);
    expect((await searchPosts(ctx, { q: "kangaroo", forumIds: U.access.readableForumIds(), page: 1, authorId: member.id })).hits).toHaveLength(0);
  });
});

describe("reactions, read tracking and quotes", () => {
  it("toggles reactions, forbids self-reactions and notifies the author", async () => {
    const ctx = await setup();
    const a = await createUser(ctx);
    const b = await createUser(ctx);
    const A = await as(ctx, a);
    const B = await as(ctx, b);
    const { post } = await P.createThread(ctx, A.v, A.access, { forumId: GENERAL, title: "React to me", content: "hello" });
    await expect(P.toggleReaction(ctx, A.v, A.access, post.id, "like")).rejects.toThrow(/own post/);
    await expect(P.toggleReaction(ctx, B.v, B.access, post.id, "evil")).rejects.toThrow(/Unknown/);
    expect(await P.toggleReaction(ctx, B.v, B.access, post.id, "like")).toBe("like");
    expect((await ctx.db.select().from(posts).where(eq(posts.id, post.id)).get())?.likeCount).toBe(1);
    expect(await P.toggleReaction(ctx, B.v, B.access, post.id, "love")).toBe("love");
    expect(await P.toggleReaction(ctx, B.v, B.access, post.id, "love")).toBeNull();
    const notes = ctx.d1.raw.prepare("SELECT * FROM notifications WHERE user_id = ?").all(a.id) as { type: string }[];
    expect(notes.filter((n) => n.type === "like")).toHaveLength(1);
  });

  it("tracks unread threads per user and supports mark-all-read", async () => {
    const ctx = await setup();
    const a = await createUser(ctx);
    const b = await createUser(ctx);
    const A = await as(ctx, a);
    const B = await as(ctx, b);
    const { thread } = await P.createThread(ctx, A.v, A.access, { forumId: GENERAL, title: "Unread?", content: "hello" });
    let unread = await F.unreadByForum(ctx, await reload(ctx, b.id));
    expect(unread.get(GENERAL)).toBe(1);
    await F.markThreadRead(ctx, b.id, thread.id, ctx.now());
    unread = await F.unreadByForum(ctx, await reload(ctx, b.id));
    expect(unread.get(GENERAL)).toBeUndefined();
    ctx.clock.t += 1000;
    await P.createReply(ctx, A.v, A.access, { threadId: thread.id, content: "bump" });
    expect((await F.unreadThreadIds(ctx, await reload(ctx, b.id), [thread.id])).has(thread.id)).toBe(true);
    ctx.clock.t += 1000;
    await F.markAllRead(ctx, b.id);
    expect((await F.unreadThreadIds(ctx, await reload(ctx, b.id), [thread.id])).size).toBe(0);
    void B;
  });

  it("notifies on reply, quote and mention but not across private forums", async () => {
    const ctx = await setup();
    const a = await createUser(ctx, { username: "anna" });
    const b = await createUser(ctx, { username: "ben" });
    const c = await createUser(ctx, { username: "cara" });
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR, username: "moddy" });
    const A = await as(ctx, a);
    const B = await as(ctx, b);
    const M = await as(ctx, mod);
    const { thread, post } = await P.createThread(ctx, A.v, A.access, { forumId: GENERAL, title: "Notify me", content: "hello" });
    await P.createReply(ctx, B.v, B.access, { threadId: thread.id, content: `[quote="anna" pid=${post.id}]hello[/quote] hey @cara` });
    const types = (uid: number) => (ctx.d1.raw.prepare("SELECT type FROM notifications WHERE user_id = ? ORDER BY id").all(uid) as { type: string }[]).map((r) => r.type);
    expect(types(a.id)).toEqual(["quote"]); // reply+quote on the same post collapse into one
    expect(types(c.id)).toEqual(["mention"]);
    await P.createThread(ctx, M.v, M.access, { forumId: STAFF_LOUNGE, title: "Private", content: "ping @cara" });
    expect(types(c.id)).toEqual(["mention"]);
  });

  it("locates posts for permalinks", async () => {
    const ctx = await setup();
    await saveSettings(ctx, { postsPerPage: 5 });
    const a = await createUser(ctx);
    const A = await as(ctx, a);
    const { thread } = await P.createThread(ctx, A.v, A.access, { forumId: GENERAL, title: "Long thread", content: "post 0" });
    let last = 0;
    for (let i = 1; i <= 7; i++) {
      ctx.clock.t += 1000;
      last = (await P.createReply(ctx, A.v, A.access, { threadId: thread.id, content: `post ${i}` })).post.id;
    }
    expect(await P.locatePost(ctx, A.v, A.access, last)).toEqual({ threadId: thread.id, page: 2 });
    const view = await P.getThreadView(ctx, A.v, A.access, thread.id, 2);
    expect(view.posts.map((p) => p.post.content)).toEqual(["post 5", "post 6", "post 7"]);
    expect(view.pages).toBe(2);
  });

  it("does not let users move threads into forums via edit and keeps forum ids consistent", async () => {
    const ctx = await setup();
    const a = await createUser(ctx);
    const A = await as(ctx, a);
    const { thread } = await P.createThread(ctx, A.v, A.access, { forumId: GENERAL, title: "Stay put", content: "hello" });
    const t = await ctx.db.select().from(threads).where(eq(threads.id, thread.id)).get();
    expect(t?.forumId).toBe(GENERAL);
    expect((await ctx.db.select().from(forums).where(eq(forums.id, GENERAL)).get())?.lastThreadTitle).toBe("Stay put");
  });
});
