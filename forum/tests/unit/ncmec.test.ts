import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { attachments, auditLog, ncmecCases, posts, reports, sessions, threads } from "@/db/schema";
import { GROUP, HELD } from "@/lib/constants";
import { forumAccessFor } from "@/server/session";
import { saveSettings } from "@/server/settings";
import { AppError, ForbiddenError, NotFoundError } from "@/server/ctx";
import * as P from "@/server/services/posts";
import * as Mod from "@/server/services/moderation";
import * as R from "@/server/services/reports";
import * as N from "@/server/services/ncmec";
import { authorizeFile } from "@/server/services/uploads";
import { createUser, lastDevMail, makeCtx, reload, viewer, type TestCtx } from "../helpers/ctx";

const GENERAL = 3;
const DAY = 86400_000;
const BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

async function as(ctx: TestCtx, id: number) {
  const v = await viewer(ctx, id);
  return { v, access: await forumAccessFor(ctx, v) };
}

async function setup() {
  const ctx = makeCtx();
  await saveSettings(ctx, { newUserApprovalPosts: 0, newUserMaxLinks: 100, postFloodSeconds: 0 });
  const admin = await createUser(ctx, { username: "root", groupId: GROUP.ADMIN });
  const mod = await createUser(ctx, { username: "modder", groupId: GROUP.MODERATOR });
  const poster = await createUser(ctx, { username: "offender" });
  const other = await createUser(ctx, { username: "bystander" });
  const p = await as(ctx, poster.id);
  const { thread } = await P.createThread(ctx, p.v, p.access, { forumId: GENERAL, title: "Thread", content: "opening post text" });
  ctx.clock.t += 1000;
  const reply = (await P.createReply(ctx, p.v, p.access, { threadId: thread.id, content: "see https://bad.example/x.jpg." })).post;
  // An uploaded file attached to the reply.
  const key = `attachments/${poster.id}/abc123.png`;
  await ctx.r2.put(key, BYTES, { httpMetadata: { contentType: "image/png" } });
  const att = await ctx.db.insert(attachments).values({ postId: reply.id, userId: poster.id, r2Key: key, filename: "pic.png", mime: "image/png", size: BYTES.length, createdAt: ctx.now() }).returning().get();
  return { ctx, admin, mod, poster, other, thread, reply, att, key };
}

describe("escalating a post to NCMEC", () => {
  it("is limited to moderators and admins", async () => {
    const { ctx, other, reply } = await setup();
    const m = await as(ctx, other.id);
    await expect(N.flagPost(ctx, m.v, m.access, reply.id, {})).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("hides the post from everyone, preserves its files, bans the poster and alerts admins", async () => {
    const { ctx, admin, mod, poster, other, thread, reply, att, key } = await setup();
    const o = await as(ctx, other.id);
    await R.createReport(ctx, o.v, o.access, { type: "post", id: reply.id, reason: "illegal", details: "" });
    await ctx.db.insert(sessions).values({ id: "s1", userId: poster.id, createdAt: ctx.now(), expiresAt: ctx.now() + DAY, lastSeenAt: ctx.now() }).run();

    const m = await as(ctx, mod.id);
    const r = await N.flagPost(ctx, m.v, m.access, reply.id, { notes: "two images", ban: true });
    expect(r.banned).toBe(true);

    // Post on hold; the thread itself (opening post untouched) stays up.
    expect((await ctx.db.select().from(posts).where(eq(posts.id, reply.id)).get())!.status).toBe(HELD);
    expect((await ctx.db.select().from(threads).where(eq(threads.id, thread.id)).get())!.status).toBe("visible");

    // File moved to the preserved prefix with a matching hash; the original is gone.
    const c = (await ctx.db.select().from(ncmecCases).where(eq(ncmecCases.id, r.caseId)).get())!;
    const ev = N.parseEvidence(c);
    expect(ctx.r2.objects.has(key)).toBe(false);
    const preserved = ev.files[0].preservedKey!;
    expect(preserved.startsWith(N.PRESERVED_PREFIX)).toBe(true);
    expect(ctx.r2.objects.has(preserved)).toBe(true);
    const expected = [...new Uint8Array(await crypto.subtle.digest("SHA-256", BYTES))].map((b) => b.toString(16).padStart(2, "0")).join("");
    expect(ev.files[0].sha256).toBe(expected);
    expect((await ctx.db.select().from(attachments).where(eq(attachments.id, att.id)).get())!.r2Key).toBe(preserved);

    // Snapshot holds what the CyberTipline asks for.
    expect(ev.user).toMatchObject({ id: poster.id, username: "offender", email: poster.email });
    expect(ev.post).toMatchObject({ id: reply.id, threadId: thread.id, content: "see https://bad.example/x.jpg.", isOpeningPost: false });
    expect(ev.externalUrls).toEqual(["https://bad.example/x.jpg"]);
    expect(ev.ipEvents.length).toBeGreaterThan(0);
    expect(c).toMatchObject({ status: "pending", modNotes: "two images", banApplied: true, previousPostStatus: "visible" });

    // Poster banned with a reason that does not mention the report, and logged out.
    expect((await reload(ctx, poster.id)).groupId).toBe(GROUP.BANNED);
    expect(await ctx.db.select().from(sessions).where(eq(sessions.userId, poster.id))).toHaveLength(0);

    // Open reports on the post are closed; admins get an email.
    expect((await ctx.db.select().from(reports).where(eq(reports.targetId, reply.id)).get())!.status).toBe("resolved");
    const mail = await lastDevMail(ctx);
    expect(mail?.to).toBe(admin.email);
    expect(mail?.subject).toMatch(/case #\d+/);

    // Staff can no longer see or reach it.
    const a = await as(ctx, admin.id);
    const view = await P.getThreadView(ctx, a.v, a.access, thread.id, 1);
    expect(view.posts.map((p) => p.post.id)).not.toContain(reply.id);
    expect(await P.loadPostContext(ctx, reply.id)).toBeNull();
    expect(await P.locatePost(ctx, a.v, a.access, reply.id)).toBeNull();
    await expect(authorizeFile(ctx, a.v, a.access, preserved)).rejects.toBeInstanceOf(NotFoundError);
    expect(await Mod.restorePosts(ctx, a.v, a.access, [reply.id])).toBe(0);
    expect(await Mod.softDeletePosts(ctx, a.v, a.access, [reply.id])).toBe(0);
    expect(await Mod.purgePosts(ctx, a.v, a.access, [reply.id])).toBe(0);
    const list = await R.listReports(ctx, a.v, a.access, "closed", 1);
    expect(list.rows[0].target).toMatchObject({ excerpt: "", link: null, status: HELD });

    // Escalating twice is refused.
    await expect(N.flagPost(ctx, m.v, m.access, reply.id, {})).rejects.toBeInstanceOf(AppError);
  });

  it("holds the whole thread when the opening post is escalated", async () => {
    const { ctx, admin, mod, thread } = await setup();
    const m = await as(ctx, mod.id);
    await N.flagPost(ctx, m.v, m.access, thread.firstPostId!, { ban: false });
    const a = await as(ctx, admin.id);
    await expect(P.getThreadView(ctx, a.v, a.access, thread.id, 1)).rejects.toBeInstanceOf(NotFoundError);
    const listing = await P.listForumThreads(ctx, a.v, GENERAL, 1, 50);
    expect(JSON.stringify(listing)).not.toContain(`"id":${thread.id},`);
    expect(await Mod.setThreadFlag(ctx, a.v, a.access, [thread.id], "lock").catch((e) => e)).toBeInstanceOf(NotFoundError);
  });

  it("opens the case without a ban when a moderator cannot ban the poster", async () => {
    const { ctx, admin, mod } = await setup();
    const a = await as(ctx, admin.id);
    const { thread: t } = await P.createThread(ctx, a.v, a.access, { forumId: GENERAL, title: "Admin thread", content: "admin text" });
    const m = await as(ctx, mod.id);
    const r = await N.flagPost(ctx, m.v, m.access, t.firstPostId!, { ban: true });
    expect(r.banned).toBe(false);
    expect(r.banNote).toMatch(/not banned/);
    expect((await reload(ctx, admin.id)).groupId).toBe(GROUP.ADMIN);
  });
});

describe("handling a case", () => {
  async function flagged() {
    const s = await setup();
    const m = await as(s.ctx, s.mod.id);
    const { caseId } = await N.flagPost(s.ctx, m.v, m.access, s.reply.id, { ban: true });
    return { ...s, caseId, m, a: await as(s.ctx, s.admin.id) };
  }

  it("only lets admins see and act on cases", async () => {
    const { ctx, m, caseId, att } = await flagged();
    await expect(N.getCase(ctx, m.v, caseId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(N.markFiled(ctx, m.v, caseId, { reportId: "123456" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(N.preservedFile(ctx, m.v, caseId, att.id)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("serves preserved files to admins while pending and audits each access", async () => {
    const { ctx, a, caseId, att } = await flagged();
    const { file } = await N.preservedFile(ctx, a.v, caseId, att.id);
    expect(file.filename).toBe("pic.png");
    expect(await ctx.db.select().from(auditLog).where(eq(auditLog.action, "ncmec.file_access"))).toHaveLength(1);
  });

  it("records the report number, preserves for a year, then allows destruction", async () => {
    const { ctx, a, caseId, reply, att } = await flagged();
    await expect(N.markFiled(ctx, a.v, caseId, { reportId: "abc" })).rejects.toThrow();
    await N.markFiled(ctx, a.v, caseId, { reportId: "98765432" });
    const c = (await ctx.db.select().from(ncmecCases).where(eq(ncmecCases.id, caseId)).get())!;
    expect(c).toMatchObject({ status: "filed", cybertipReportId: "98765432", preserveUntil: ctx.now() + N.PRESERVE_DAYS * DAY });
    // Files are no longer downloadable once filed.
    await expect(N.preservedFile(ctx, a.v, caseId, att.id)).rejects.toBeInstanceOf(AppError);

    await expect(N.destroyEvidence(ctx, a.v, caseId)).rejects.toBeInstanceOf(ForbiddenError);
    ctx.clock.t += N.PRESERVE_DAYS * DAY;
    const key = N.parseEvidence(c).files[0].preservedKey!;
    await N.destroyEvidence(ctx, a.v, caseId);
    expect(ctx.r2.objects.has(key)).toBe(false);
    expect(await ctx.db.select().from(posts).where(eq(posts.id, reply.id)).get()).toBeUndefined();
    const after = (await ctx.db.select().from(ncmecCases).where(eq(ncmecCases.id, caseId)).get())!;
    expect(after.status).toBe("destroyed");
    expect(N.parseEvidence(after).post.content).toBe("[destroyed]");
    expect(after.cybertipReportId).toBe("98765432");
  });

  it("declining releases the post to normal moderation and restores its files", async () => {
    const { ctx, a, caseId, reply, key, att } = await flagged();
    await expect(N.declineCase(ctx, a.v, caseId, { reason: "short" })).rejects.toThrow();
    await N.declineCase(ctx, a.v, caseId, { reason: "Adult content, everyone clearly over 18." });
    expect((await ctx.db.select().from(posts).where(eq(posts.id, reply.id)).get())!.status).toBe("deleted");
    expect(ctx.r2.objects.has(key)).toBe(true);
    expect((await ctx.db.select().from(attachments).where(eq(attachments.id, att.id)).get())!.r2Key).toBe(key);
    expect(await Mod.restorePosts(ctx, a.v, a.access, [reply.id])).toBe(1);
  });
});

describe("extractUrls", () => {
  it("collects unique links and trims trailing punctuation", () => {
    expect(N.extractUrls("[img]https://a.example/1.png[/img] see http://b.example/x, and https://a.example/1.png")).toEqual(["https://a.example/1.png", "http://b.example/x"]);
  });
});
