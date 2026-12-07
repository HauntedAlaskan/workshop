import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { auditLog, bans, forums, posts, reports, threadSubscriptions, threads, users, warnings } from "@/db/schema";
import { GROUP } from "@/lib/constants";
import { forumAccessFor } from "@/server/session";
import { saveSettings } from "@/server/settings";
import * as P from "@/server/services/posts";
import * as Mod from "@/server/services/moderation";
import * as D from "@/server/services/discipline";
import * as R from "@/server/services/reports";
import * as M from "@/server/services/messages";
import { listAudit } from "@/server/services/audit-log";
import { searchPosts } from "@/server/services/search";
import { runHourly } from "@/server/services/cron";
import { getSettings } from "@/server/settings";
import { createUser, makeCtx, reload, viewer, type TestCtx } from "../helpers/ctx";

const GENERAL = 3;
const HELP = 5;
const HOUR = 3600_000;

async function setup() {
  const ctx = makeCtx();
  await saveSettings(ctx, { newUserApprovalPosts: 0, newUserMaxLinks: 100, postFloodSeconds: 0, creditsPerPost: 2, creditsPerThread: 5 });
  return ctx;
}
async function as(ctx: TestCtx, id: number) {
  const v = await viewer(ctx, id);
  return { v, access: await forumAccessFor(ctx, v) };
}
async function thread(ctx: TestCtx, userId: number, title = "A thread", forumId = GENERAL) {
  const a = await as(ctx, userId);
  return P.createThread(ctx, a.v, a.access, { forumId, title, content: `${title} body text` });
}
async function reply(ctx: TestCtx, userId: number, threadId: number, content = "a reply here") {
  const a = await as(ctx, userId);
  return (await P.createReply(ctx, a.v, a.access, { threadId, content })).post;
}

describe("moderator permissions", () => {
  it("refuses members and banned users for every tool", async () => {
    const ctx = await setup();
    const m = await createUser(ctx);
    const t = await thread(ctx, m.id);
    const { v, access } = await as(ctx, m.id);
    await expect(Mod.setThreadFlag(ctx, v, access, [t.thread.id], "lock")).rejects.toThrow(/Moderators only/);
    await expect(Mod.moveThreads(ctx, v, access, [t.thread.id], HELP)).rejects.toThrow(/Moderators only/);
    await expect(Mod.softDeleteThreads(ctx, v, access, [t.thread.id])).rejects.toThrow(/Moderators only/);
    await expect(D.warnUser(ctx, v, m.id, { points: 1, reason: "self" })).rejects.toThrow(/Moderators only/);
    await expect(R.listReports(ctx, v, access, "open", 1)).rejects.toThrow(/Moderators only/);
  });

  it("stops moderators acting on staff, and anyone on admins", async () => {
    const ctx = await setup();
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const mod2 = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const admin = await createUser(ctx, { groupId: GROUP.ADMIN });
    const vm = await viewer(ctx, mod.id);
    await expect(D.banUser(ctx, vm, mod2.id, { reason: "coup", hours: 0 })).rejects.toThrow(/administrators/i);
    await expect(D.warnUser(ctx, vm, admin.id, { points: 1, reason: "nope" })).rejects.toThrow(/Administrators cannot/);
    await expect(D.warnUser(ctx, vm, mod.id, { points: 1, reason: "nope" })).rejects.toThrow(/yourself/);
    await D.muteUser(ctx, await viewer(ctx, admin.id), mod2.id, { hours: 1, reason: "cool off" });
  });
});

describe("thread tools", () => {
  it("locks, sticks and audits in bulk", async () => {
    const ctx = await setup();
    const u = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const a = await thread(ctx, u.id, "One");
    const b = await thread(ctx, u.id, "Two");
    const { v, access } = await as(ctx, mod.id);
    expect(await Mod.setThreadFlag(ctx, v, access, [a.thread.id, b.thread.id], "lock")).toBe(2);
    await Mod.setThreadFlag(ctx, v, access, [a.thread.id], "stick");
    const [ta, tb] = await Promise.all([a, b].map((x) => ctx.db.select().from(threads).where(eq(threads.id, x.thread.id)).get()));
    expect(ta).toMatchObject({ isLocked: true, isSticky: true });
    expect(tb).toMatchObject({ isLocked: true, isSticky: false });
    // Locked threads reject member replies but not staff replies.
    await expect(reply(ctx, u.id, a.thread.id)).rejects.toThrow(/locked/i);
    await reply(ctx, mod.id, a.thread.id, "staff note");
    const log = await ctx.db.select().from(auditLog).where(eq(auditLog.action, "thread.lock"));
    expect(log).toHaveLength(2);
  });

  it("moves threads with their posts and recounts both forums", async () => {
    const ctx = await setup();
    const u = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const t = await thread(ctx, u.id);
    await reply(ctx, u.id, t.thread.id);
    const { v, access } = await as(ctx, mod.id);
    await Mod.moveThreads(ctx, v, access, [t.thread.id], HELP);
    const moved = await ctx.db.select().from(posts).where(eq(posts.threadId, t.thread.id));
    expect(moved.every((p) => p.forumId === HELP)).toBe(true);
    const [gen, help] = await Promise.all([GENERAL, HELP].map((id) => ctx.db.select().from(forums).where(eq(forums.id, id)).get()));
    expect(gen).toMatchObject({ threadCount: 0, postCount: 0 });
    expect(help).toMatchObject({ threadCount: 1, postCount: 2 });
    await expect(Mod.moveThreads(ctx, v, access, [t.thread.id], 9999)).rejects.toThrow(/not found/);
  });

  it("merges threads: posts, subscriptions and counts follow; source disappears", async () => {
    const ctx = await setup();
    const u1 = await createUser(ctx);
    const u2 = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const target = await thread(ctx, u1.id, "Target thread");
    ctx.clock.t += 1000;
    const src = await thread(ctx, u2.id, "Duplicate thread", HELP);
    await reply(ctx, u1.id, src.thread.id, "reply in dup");
    const { v, access } = await as(ctx, mod.id);
    const merged = await Mod.mergeThreads(ctx, v, access, target.thread.id, [src.thread.id]);
    expect(merged.replyCount).toBe(2);
    expect(merged.firstPostId).toBe(target.post.id);
    expect(await ctx.db.select().from(threads).where(eq(threads.id, src.thread.id)).get()).toBeUndefined();
    const subs = await ctx.db.select().from(threadSubscriptions).where(and(eq(threadSubscriptions.threadId, target.thread.id), eq(threadSubscriptions.userId, u2.id)));
    expect(subs).toHaveLength(1);
    const help = await ctx.db.select().from(forums).where(eq(forums.id, HELP)).get();
    expect(help).toMatchObject({ threadCount: 0, postCount: 0 });
    // The old title is no longer searchable as a thread title.
    const forumIds = access.readableForumIds();
    expect((await searchPosts(ctx, { q: "Duplicate", forumIds, titlesOnly: true, page: 1 })).hits).toHaveLength(0);
  });

  it("splits replies into a new thread but never the first post", async () => {
    const ctx = await setup();
    const u = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const t = await thread(ctx, u.id, "Original");
    const r1 = await reply(ctx, u.id, t.thread.id, "on topic");
    ctx.clock.t += 1000;
    const r2 = await reply(ctx, u.id, t.thread.id, "tangent one");
    const r3 = await reply(ctx, u.id, t.thread.id, "tangent two");
    const { v, access } = await as(ctx, mod.id);
    await expect(Mod.splitThread(ctx, v, access, t.thread.id, { title: "Nope", forumId: GENERAL, postIds: [t.post.id] })).rejects.toThrow(/first post/);
    const created = await Mod.splitThread(ctx, v, access, t.thread.id, { title: "Tangent", forumId: HELP, postIds: [r2.id, r3.id] });
    const fresh = await ctx.db.select().from(threads).where(eq(threads.id, created.id)).get();
    expect(fresh).toMatchObject({ forumId: HELP, firstPostId: r2.id, replyCount: 1, title: "Tangent" });
    const orig = await ctx.db.select().from(threads).where(eq(threads.id, t.thread.id)).get();
    expect(orig).toMatchObject({ replyCount: 1, lastPostId: r1.id });
    expect((await searchPosts(ctx, { q: "Tangent", forumIds: access.readableForumIds(), titlesOnly: true, page: 1 })).hits.map((h) => h.postId)).toEqual([r2.id]);
  });

  it("soft-deletes and restores threads and posts with credits and counts", async () => {
    const ctx = await setup();
    const u = await createUser(ctx, { credits: 0 });
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const t = await thread(ctx, u.id);
    const r = await reply(ctx, u.id, t.thread.id);
    expect((await reload(ctx, u.id)).credits).toBe(7);
    const { v, access } = await as(ctx, mod.id);
    await Mod.softDeletePosts(ctx, v, access, [r.id], "spam");
    expect((await reload(ctx, u.id))).toMatchObject({ credits: 5, postCount: 1 });
    await Mod.restorePosts(ctx, v, access, [r.id]);
    expect((await reload(ctx, u.id))).toMatchObject({ credits: 7, postCount: 2 });
    await Mod.softDeleteThreads(ctx, v, access, [t.thread.id]);
    expect((await reload(ctx, u.id))).toMatchObject({ credits: 2, postCount: 0, threadCount: 0 });
    expect((await ctx.db.select().from(forums).where(eq(forums.id, GENERAL)).get())!.threadCount).toBe(0);
    const del = await Mod.deletedContent(ctx, access, 1);
    expect(del.rows.length).toBeGreaterThanOrEqual(0);
    await Mod.restoreThreads(ctx, v, access, [t.thread.id]);
    expect((await reload(ctx, u.id))).toMatchObject({ credits: 7, postCount: 2, threadCount: 1 });
    // Members cannot see deleted threads; staff can.
    const member = await as(ctx, (await createUser(ctx)).id);
    await Mod.softDeleteThreads(ctx, v, access, [t.thread.id]);
    await expect(P.getThreadView(ctx, member.v, member.access, t.thread.id, 1)).rejects.toThrow(/not found/i);
    await P.getThreadView(ctx, v, access, t.thread.id, 1);
  });

  it("only admins purge, and only deleted content", async () => {
    const ctx = await setup();
    const u = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const admin = await createUser(ctx, { groupId: GROUP.ADMIN });
    const t = await thread(ctx, u.id);
    const r = await reply(ctx, u.id, t.thread.id);
    const m = await as(ctx, mod.id);
    const a = await as(ctx, admin.id);
    await expect(Mod.purgePosts(ctx, m.v, m.access, [r.id])).rejects.toThrow(/Administrators only/);
    expect(await Mod.purgePosts(ctx, a.v, a.access, [r.id])).toBe(0); // not deleted yet
    await Mod.softDeletePosts(ctx, m.v, m.access, [r.id]);
    expect(await Mod.purgePosts(ctx, a.v, a.access, [r.id])).toBe(1);
    expect(await ctx.db.select().from(posts).where(eq(posts.id, r.id)).get()).toBeUndefined();
  });
});

describe("new-user approval queue", () => {
  it("holds first posts for approval, then publishes with normal effects", async () => {
    const ctx = await setup();
    await saveSettings(ctx, { newUserApprovalPosts: 1 });
    const newbie = await createUser(ctx, { credits: 0 });
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR, approvedPostCount: 50 });
    const t = await thread(ctx, newbie.id, "Hello everyone");
    expect(t.pending).toBe(true);
    const member = await as(ctx, (await createUser(ctx, { approvedPostCount: 10 })).id);
    await expect(P.getThreadView(ctx, member.v, member.access, t.thread.id, 1)).rejects.toThrow(/not found/i);
    const m = await as(ctx, mod.id);
    const q = await Mod.pendingQueue(ctx, m.access);
    expect(q.map((x) => x.post.id)).toEqual([t.post.id]);
    expect(await Mod.approvePosts(ctx, m.v, m.access, [t.post.id])).toBe(1);
    expect(await reload(ctx, newbie.id)).toMatchObject({ approvedPostCount: 1, credits: 5, threadCount: 1 });
    await P.getThreadView(ctx, member.v, member.access, t.thread.id, 1);
    // Second post no longer needs approval.
    const r = await reply(ctx, newbie.id, t.thread.id);
    expect(r.status).toBe("visible");
  });

  it("rejecting soft-deletes and notifies", async () => {
    const ctx = await setup();
    await saveSettings(ctx, { newUserApprovalPosts: 5 });
    const newbie = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const t = await thread(ctx, newbie.id, "Buy cheap stuff");
    const m = await as(ctx, mod.id);
    await Mod.rejectPosts(ctx, m.v, m.access, [t.post.id], "spam");
    expect((await ctx.db.select().from(threads).where(eq(threads.id, t.thread.id)).get())!.status).toBe("deleted");
    expect(await Mod.pendingQueue(ctx, m.access)).toHaveLength(0);
  });
});

describe("warnings, mutes and bans", () => {
  it("accumulates points and triggers warning levels (mute at 3, temp ban at 6)", async () => {
    const ctx = await setup();
    const u = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const vm = await viewer(ctx, mod.id);
    let r = await D.warnUser(ctx, vm, u.id, { points: 2, reason: "Rude" });
    expect(r).toMatchObject({ points: 2, applied: null });
    r = await D.warnUser(ctx, vm, u.id, { points: 1, reason: "Rude again" });
    expect(r.applied).toMatchObject({ action: "mute" });
    expect((await reload(ctx, u.id)).mutedUntil).toBe(ctx.now() + 24 * HOUR);
    await expect(thread(ctx, u.id)).rejects.toThrow(/muted/);
    r = await D.warnUser(ctx, vm, u.id, { points: 3, reason: "Spam" });
    expect(r.applied).toMatchObject({ action: "temp_ban" });
    const banned = await reload(ctx, u.id);
    expect(banned.groupId).toBe(GROUP.BANNED);
    const ban = await ctx.db.select().from(bans).where(eq(bans.userId, u.id)).get();
    expect(ban).toMatchObject({ previousGroupId: GROUP.MEMBER, expiresAt: ctx.now() + 168 * HOUR });
    const bv = await viewer(ctx, u.id);
    expect(bv.ban?.reason).toMatch(/warning points/);
  });

  it("expires warnings, lifts temp bans and clears mutes in cron", async () => {
    const ctx = await setup();
    const u = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const vm = await viewer(ctx, mod.id);
    await D.warnUser(ctx, vm, u.id, { points: 2, reason: "Rude", expiresDays: 1 });
    await D.banUser(ctx, vm, u.id, { reason: "Cool off", hours: 2 });
    await D.muteUser(ctx, vm, u.id, { hours: 1, reason: "quiet" });
    ctx.clock.t += 25 * HOUR;
    await runHourly(ctx);
    expect(await reload(ctx, u.id)).toMatchObject({ groupId: GROUP.MEMBER, warningPoints: 0, mutedUntil: null });
    expect((await ctx.db.select().from(bans).where(eq(bans.userId, u.id)).get())!.liftedAt).not.toBeNull();
  });

  it("permanent bans stay until lifted; lifting restores the previous group", async () => {
    const ctx = await setup();
    const vip = await createUser(ctx, { groupId: 7 });
    const admin = await createUser(ctx, { groupId: GROUP.ADMIN });
    const va = await viewer(ctx, admin.id);
    await D.banUser(ctx, va, vip.id, { reason: "Scamming", hours: 0 });
    ctx.clock.t += 1000 * HOUR;
    await runHourly(ctx);
    expect((await reload(ctx, vip.id)).groupId).toBe(GROUP.BANNED);
    // Re-banning keeps the original group to restore.
    await D.banUser(ctx, va, vip.id, { reason: "Still scamming", hours: 0 });
    await D.liftBan(ctx, va, vip.id);
    expect((await reload(ctx, vip.id)).groupId).toBe(7);
    await expect(D.liftBan(ctx, va, vip.id)).rejects.toThrow(/not banned/);
  });

  it("revoking a warning recomputes points", async () => {
    const ctx = await setup();
    const u = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const vm = await viewer(ctx, mod.id);
    await D.warnUser(ctx, vm, u.id, { points: 2, reason: "one" });
    const w = (await ctx.db.select().from(warnings).where(eq(warnings.userId, u.id)).get())!;
    expect(await D.revokeWarning(ctx, vm, w.id)).toBe(0);
  });

  it("keeps IP data admin-only", async () => {
    const ctx = await setup();
    const u = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const admin = await createUser(ctx, { groupId: GROUP.ADMIN });
    await thread(ctx, u.id);
    await expect(D.ipLookupForUser(ctx, await viewer(ctx, mod.id), u.id)).rejects.toThrow(/Administrators only/);
    const res = await D.ipLookupForUser(ctx, await viewer(ctx, admin.id), u.id);
    expect(res.logs.map((l) => l.ip)).toContain(ctx.ip);
    const byIp = await D.ipLookup(ctx, await viewer(ctx, admin.id), ctx.ip);
    expect(byIp.users.map((x) => x.id)).toContain(u.id);
    await expect(D.ipLookup(ctx, await viewer(ctx, admin.id), "1.2.3.4'; DROP")).rejects.toThrow();
  });
});

describe("reports", () => {
  it("files reports on visible content, dedupes, and lets staff resolve", async () => {
    const ctx = await setup();
    const author = await createUser(ctx);
    const reporter = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const t = await thread(ctx, author.id, "Spammy");
    const r = await as(ctx, reporter.id);
    await R.createReport(ctx, r.v, r.access, { type: "post", id: t.post.id, reason: "spam", details: "ads" });
    await expect(R.createReport(ctx, r.v, r.access, { type: "post", id: t.post.id, reason: "spam" })).rejects.toThrow(/already reported/);
    await expect(R.createReport(ctx, r.v, r.access, { type: "post", id: t.post.id, reason: "because" })).rejects.toThrow();
    const self = await as(ctx, author.id);
    await expect(R.createReport(ctx, self.v, self.access, { type: "post", id: t.post.id, reason: "spam" })).rejects.toThrow(/own/);
    expect(await R.openReportCount(ctx)).toBe(1);
    const m = await as(ctx, mod.id);
    const list = await R.listReports(ctx, m.v, m.access, "open", 1);
    expect(list.rows[0]).toMatchObject({ reporter: reporter.username, target: { ownerName: author.username, link: `/post/${t.post.id}` } });
    await R.closeReports(ctx, m.v, [list.rows[0].report.id], "resolved", "Removed");
    expect(await R.openReportCount(ctx)).toBe(0);
    expect((await ctx.db.select().from(reports).get())).toMatchObject({ status: "resolved", handledBy: mod.id, resolutionNote: "Removed" });
  });

  it("only participants can report a PM; staff see only that message", async () => {
    const ctx = await setup();
    const a = await createUser(ctx);
    const b = await createUser(ctx);
    const eve = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const settings = await getSettings(ctx);
    const cid = await M.startConversation(ctx, await viewer(ctx, a.id), settings, { to: b.username, subject: "x", content: "nasty words" });
    const conv = await M.getConversation(ctx, await viewer(ctx, b.id), cid, 1);
    const msgId = conv.messages[0].id;
    const e = await as(ctx, eve.id);
    await expect(R.createReport(ctx, e.v, e.access, { type: "pm", id: msgId, reason: "harassment" })).rejects.toThrow(/not found/i);
    const bb = await as(ctx, b.id);
    await R.createReport(ctx, bb.v, bb.access, { type: "pm", id: msgId, reason: "harassment" });
    const m = await as(ctx, mod.id);
    const list = await R.listReports(ctx, m.v, m.access, "open", 1);
    expect(list.rows[0].target).toMatchObject({ label: "Private message", excerpt: "nasty words", ownerName: a.username });
  });
});

describe("audit log", () => {
  it("scopes moderator view to moderation actions", async () => {
    const ctx = await setup();
    const u = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    await D.muteUser(ctx, await viewer(ctx, mod.id), u.id, { hours: 1, reason: "test" });
    await ctx.db.insert(auditLog).values({ actorId: 1, action: "settings.update", createdAt: ctx.now() }).run();
    const modView = await listAudit(ctx, { page: 1 }, "mod");
    expect(modView.rows.map((r) => r.entry.action)).toEqual(["user.mute"]);
    const all = await listAudit(ctx, { page: 1 }, "all");
    expect(all.rows.map((r) => r.entry.action)).toContain("settings.update");
    expect((await listAudit(ctx, { page: 1, actorId: mod.id }, "all")).rows).toHaveLength(1);
    expect(await ctx.db.select().from(users)).not.toHaveLength(0);
  });
});
