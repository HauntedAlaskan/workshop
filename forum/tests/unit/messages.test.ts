import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { conversations, notifications, threadSubscriptions, users } from "@/db/schema";
import { GROUP } from "@/lib/constants";
import { forumAccessFor } from "@/server/session";
import { getSettings, saveSettings } from "@/server/settings";
import { headerCounts } from "@/server/services/header";
import * as M from "@/server/services/messages";
import * as P from "@/server/services/posts";
import { digestItems, runDigests } from "@/server/services/digest";
import { createUser, lastDevMail, makeCtx, reload, viewer } from "../helpers/ctx";

const GENERAL = 3;
const STAFF_LOUNGE = 6;

async function setup() {
  const ctx = makeCtx();
  await saveSettings(ctx, { newUserApprovalPosts: 0, newUserMaxLinks: 100, postFloodSeconds: 0, pmsPerHour: 5, maxPmRecipients: 3 });
  return { ctx, settings: await getSettings(ctx) };
}

describe("private messages", () => {
  it("starts a conversation, notifies, tracks unread and read receipts", async () => {
    const { ctx, settings } = await setup();
    const a = await createUser(ctx);
    const b = await createUser(ctx);
    const va = await viewer(ctx, a.id);
    const id = await M.startConversation(ctx, va, settings, { to: b.username, subject: "Hello", content: "Hi [b]there[/b]" });
    expect((await headerCounts(ctx, b.id)).messages).toBe(1);
    expect((await headerCounts(ctx, a.id)).messages).toBe(0);
    const n = await ctx.db.select().from(notifications).where(eq(notifications.userId, b.id));
    expect(n).toMatchObject([{ type: "pm", conversationId: id }]);

    const inboxB = await M.listConversations(ctx, b.id, "inbox", 1);
    expect(inboxB.rows).toMatchObject([{ id, unread: true }]);
    expect((await M.listConversations(ctx, a.id, "inbox", 1)).rows).toHaveLength(0);
    expect((await M.listConversations(ctx, a.id, "sent", 1)).rows).toHaveLength(1);

    let conv = await M.getConversation(ctx, va, id, 1);
    expect(M.readBy(conv.messages[0], conv.participants)).toEqual([]);
    ctx.clock.t += 1000;
    await M.getConversation(ctx, await viewer(ctx, b.id), id, 1); // b reads it
    conv = await M.getConversation(ctx, va, id, 1);
    expect(M.readBy(conv.messages[0], conv.participants)).toEqual([b.username]);
    expect((await headerCounts(ctx, b.id)).messages).toBe(0);

    ctx.clock.t += 1000;
    await M.replyToConversation(ctx, await viewer(ctx, b.id), settings, id, "Hey yourself");
    expect((await headerCounts(ctx, a.id)).messages).toBe(1);
  });

  it("hides conversations from strangers", async () => {
    const { ctx, settings } = await setup();
    const a = await createUser(ctx);
    const b = await createUser(ctx);
    const eve = await createUser(ctx);
    const id = await M.startConversation(ctx, await viewer(ctx, a.id), settings, { to: b.username, subject: "Secret", content: "psst" });
    await expect(M.getConversation(ctx, await viewer(ctx, eve.id), id, 1)).rejects.toThrow(/not found/i);
    await expect(M.replyToConversation(ctx, await viewer(ctx, eve.id), settings, id, "let me in")).rejects.toThrow(/not found/i);
  });

  it("respects blocks and the allow-PM preference (staff exempt)", async () => {
    const { ctx, settings } = await setup();
    const a = await createUser(ctx);
    const b = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const id = await M.startConversation(ctx, await viewer(ctx, a.id), settings, { to: b.username, subject: "Hi", content: "first" });
    await M.blockUser(ctx, await viewer(ctx, b.id), a.username);
    await expect(M.startConversation(ctx, await viewer(ctx, a.id), settings, { to: b.username, subject: "Hi again", content: "x" })).rejects.toThrow(/not accepting/);
    await expect(M.replyToConversation(ctx, await viewer(ctx, a.id), settings, id, "still there?")).rejects.toThrow(/not accepting/);
    const conv = await M.getConversation(ctx, await viewer(ctx, b.id), id, 1);
    expect(conv.blockedIds.has(a.id)).toBe(true);
    await M.unblockUser(ctx, await viewer(ctx, b.id), a.id);
    await M.replyToConversation(ctx, await viewer(ctx, a.id), settings, id, "unblocked now");

    await ctx.db.update(users).set({ allowPms: false }).where(eq(users.id, b.id)).run();
    await expect(M.startConversation(ctx, await viewer(ctx, a.id), settings, { to: b.username, subject: "x", content: "y" })).rejects.toThrow(/does not accept/);
    await M.startConversation(ctx, await viewer(ctx, mod.id), settings, { to: b.username, subject: "Staff note", content: "Please read the rules" });
    await expect(M.blockUser(ctx, await viewer(ctx, a.id), a.username)).rejects.toThrow(/yourself/);
  });

  it("validates recipients, limits and permissions", async () => {
    const { ctx, settings } = await setup();
    const a = await createUser(ctx);
    const others = await Promise.all([1, 2, 3, 4].map(() => createUser(ctx)));
    const va = await viewer(ctx, a.id);
    await expect(M.startConversation(ctx, va, settings, { to: others.map((o) => o.username).join(", "), subject: "x", content: "y" })).rejects.toThrow(/at most 3/);
    await expect(M.startConversation(ctx, va, settings, { to: "ghost-user", subject: "x", content: "y" })).rejects.toThrow(/No member/);
    await expect(M.startConversation(ctx, va, settings, { to: a.username, subject: "x", content: "y" })).rejects.toThrow(/yourself/);
    await expect(M.startConversation(ctx, va, settings, { to: others[0].username, subject: "", content: "y" })).rejects.toThrow();
    const unverified = await createUser(ctx, { emailVerifiedAt: null, groupId: GROUP.UNVERIFIED });
    await expect(M.startConversation(ctx, await viewer(ctx, unverified.id), settings, { to: a.username, subject: "x", content: "y" })).rejects.toThrow();
    const banned = await createUser(ctx, { groupId: GROUP.BANNED });
    await expect(M.startConversation(ctx, await viewer(ctx, banned.id), settings, { to: a.username, subject: "x", content: "y" })).rejects.toThrow(/Banned/);
    const muted = await createUser(ctx, { mutedUntil: ctx.now() + 3600_000 });
    await expect(M.startConversation(ctx, await viewer(ctx, muted.id), settings, { to: a.username, subject: "x", content: "y" })).rejects.toThrow(/muted/);
  });

  it("rate-limits PMs per hour", async () => {
    const { ctx, settings } = await setup();
    const a = await createUser(ctx);
    const b = await createUser(ctx);
    const va = await viewer(ctx, a.id);
    for (let i = 0; i < 5; i++) await M.startConversation(ctx, va, settings, { to: b.username, subject: `m${i}`, content: "hello" });
    await expect(M.startConversation(ctx, va, settings, { to: b.username, subject: "m6", content: "hello" })).rejects.toThrow(/try again|too many/i);
    ctx.clock.t += 3601_000;
    await M.startConversation(ctx, va, settings, { to: b.username, subject: "later", content: "hello" });
  });

  it("deleting hides a conversation until a new message; deleted by all removes it", async () => {
    const { ctx, settings } = await setup();
    const a = await createUser(ctx);
    const b = await createUser(ctx);
    const id = await M.startConversation(ctx, await viewer(ctx, a.id), settings, { to: b.username, subject: "Topic", content: "one" });
    await M.leaveConversations(ctx, await viewer(ctx, b.id), [id]);
    expect((await M.listConversations(ctx, b.id, "all", 1)).rows).toHaveLength(0);
    await M.replyToConversation(ctx, await viewer(ctx, a.id), settings, id, "two");
    expect((await M.listConversations(ctx, b.id, "all", 1)).rows).toHaveLength(1);
    await M.leaveConversations(ctx, await viewer(ctx, b.id), [id]);
    await M.leaveConversations(ctx, await viewer(ctx, a.id), [id]);
    expect(await ctx.db.select().from(conversations)).toHaveLength(0);
  });

  it("emails recipients who opted in", async () => {
    const { ctx, settings } = await setup();
    const a = await createUser(ctx);
    const b = await createUser(ctx, { emailOnPm: true });
    await M.startConversation(ctx, await viewer(ctx, a.id), settings, { to: b.username, subject: "Ping", content: "hello" });
    await new Promise((r) => setTimeout(r, 10));
    const mail = await lastDevMail(ctx);
    expect(mail?.to).toBe(b.email);
    expect(mail?.subject).toContain(a.username);
  });
});

describe("email digests", () => {
  it("summarises new posts by others in followed, readable threads and only once", async () => {
    const { ctx } = await setup();
    const author = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const follower = await createUser(ctx, { emailDigest: "daily" });
    const va = await viewer(ctx, author.id);
    const access = await forumAccessFor(ctx, va);
    const pub = await P.createThread(ctx, va, access, { forumId: GENERAL, title: "Public news", content: "first" });
    const staff = await P.createThread(ctx, va, access, { forumId: STAFF_LOUNGE, title: "Staff secrets", content: "first" });
    for (const t of [pub.thread.id, staff.thread.id]) await ctx.db.insert(threadSubscriptions).values({ userId: follower.id, threadId: t, createdAt: ctx.now() }).run();
    await ctx.db.update(users).set({ lastDigestAt: ctx.now() }).where(eq(users.id, follower.id)).run();
    ctx.clock.t += 3600_000;
    await P.createReply(ctx, va, access, { threadId: pub.thread.id, content: "update one" });
    await P.createReply(ctx, va, access, { threadId: pub.thread.id, content: "update two" });
    await P.createReply(ctx, va, access, { threadId: staff.thread.id, content: "hidden update" });

    const items = await digestItems(ctx, follower.id, ctx.now() - 2 * 3600_000);
    expect(items.map((i) => i.title)).toEqual(["Public news"]);
    expect(items[0].n).toBe(2);

    ctx.clock.t += 24 * 3600_000;
    expect(await runDigests(ctx)).toBe(1);
    const mail = await lastDevMail(ctx);
    expect(mail?.to).toBe(follower.email);
    expect(mail?.body).toContain("Public news — 2 new posts");
    expect(mail?.body).not.toContain("Staff secrets");
    expect((await reload(ctx, follower.id)).lastDigestAt).toBe(ctx.now());
    expect(await runDigests(ctx)).toBe(0); // not due again yet
  });
});
