import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { auditLog, bans, forums, groups, posts, threads, userSecondaryGroups, users } from "@/db/schema";
import { GROUP } from "@/lib/constants";
import { forumAccessFor } from "@/server/session";
import { getSettings, saveSettings } from "@/server/settings";
import { filterText } from "@/server/services/content";
import * as P from "@/server/services/posts";
import * as S from "@/server/services/admin-structure";
import * as U from "@/server/services/admin-users";
import * as C from "@/server/services/admin-config";
import * as D from "@/server/services/discipline";
import { ForbiddenError } from "@/server/ctx";
import { createUser, lastDevMail, makeCtx, reload, viewer, type TestCtx } from "../helpers/ctx";

const GENERAL = 3;
const OFFTOPIC = 4; // subforum of General

async function setup() {
  const ctx = makeCtx();
  await saveSettings(ctx, { newUserApprovalPosts: 0, postFloodSeconds: 0 });
  const admin = await createUser(ctx, { username: "root", groupId: GROUP.ADMIN });
  const member = await createUser(ctx, { username: "member" });
  return { ctx, admin: await viewer(ctx, admin), adminId: admin.id, memberId: member.id };
}
const accessOf = async (ctx: TestCtx, id: number) => forumAccessFor(ctx, await viewer(ctx, id));

function permForm(entries: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

describe("admin authorization", () => {
  it("rejects non-admins on every admin service", async () => {
    const { ctx, memberId } = await setup();
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    for (const id of [memberId, mod.id]) {
      const v = await viewer(ctx, id);
      await expect(S.saveCategory(ctx, v, null, { title: "x" })).rejects.toBeInstanceOf(ForbiddenError);
      await expect(C.updateSettings(ctx, v, { siteName: "pwned" })).rejects.toBeInstanceOf(ForbiddenError);
      await expect(U.saveGroup(ctx, v, GROUP.MEMBER, {})).rejects.toBeInstanceOf(ForbiddenError);
      await expect(C.saveWordFilter(ctx, v, null, { find: "x" })).rejects.toBeInstanceOf(ForbiddenError);
    }
    expect((await getSettings(ctx)).siteName).not.toBe("pwned");
  });
});

describe("forum structure", () => {
  it("creates forums, rejects parent cycles and keeps subforums in the parent's category", async () => {
    const { ctx, admin } = await setup();
    const id = await S.saveForum(ctx, admin, null, { title: "Deep", categoryId: 1, parentId: OFFTOPIC });
    const f = (await ctx.db.select().from(forums).where(eq(forums.id, id)).get())!;
    expect(f.categoryId).toBe(2); // follows the parent's category, not the submitted one
    await expect(S.saveForum(ctx, admin, GENERAL, { title: "General Discussion", categoryId: 2, parentId: id })).rejects.toThrow(/inside itself/);
    // Moving General to category 1 moves its whole subtree.
    await S.saveForum(ctx, admin, GENERAL, { title: "General Discussion", categoryId: 1, parentId: null });
    const tree = await ctx.db.select().from(forums);
    expect(tree.find((x) => x.id === OFFTOPIC)!.categoryId).toBe(1);
    expect(tree.find((x) => x.id === id)!.categoryId).toBe(1);
  });

  it("deletes a forum only after moving its content", async () => {
    const { ctx, admin, memberId } = await setup();
    const v = await viewer(ctx, memberId);
    const t = await P.createThread(ctx, v, await forumAccessFor(ctx, v), { forumId: OFFTOPIC, title: "Will move", content: "content body" });
    await expect(S.deleteForum(ctx, admin, OFFTOPIC, null)).rejects.toThrow(/move them/);
    await S.deleteForum(ctx, admin, OFFTOPIC, 5);
    expect((await ctx.db.select().from(threads).where(eq(threads.id, t.thread.id)).get())!.forumId).toBe(5);
    expect((await ctx.db.select().from(posts).where(eq(posts.threadId, t.thread.id))).every((p) => p.forumId === 5)).toBe(true);
    expect((await ctx.db.select().from(forums).where(eq(forums.id, 5)).get())!.threadCount).toBeGreaterThanOrEqual(1);
    expect(await ctx.db.select().from(forums).where(eq(forums.id, OFFTOPIC)).get()).toBeUndefined();
  });

  it("refuses to delete a category that still has forums", async () => {
    const { ctx, admin } = await setup();
    await expect(S.deleteCategory(ctx, admin, 2)).rejects.toThrow();
    const id = (await S.saveCategory(ctx, admin, null, { title: "Empty" })) as number | undefined;
    const cats = await S.listStructure(ctx);
    const empty = cats.categories.find((c) => c.title === "Empty")!;
    expect(empty).toBeTruthy();
    await S.deleteCategory(ctx, admin, id ?? empty.id);
    expect((await S.listStructure(ctx)).categories.some((c) => c.title === "Empty")).toBe(false);
  });
});

describe("forum permission matrix", () => {
  it("custom rows override and are inherited by subforums; inherit removes them", async () => {
    const { ctx, admin, memberId } = await setup();
    expect((await accessOf(ctx, memberId)).get(OFFTOPIC).canPostThread).toBe(true);
    // Members may read General but not post threads.
    const groupIds = (await U.listGroups(ctx)).map((g) => g.id);
    const form = permForm({ [`g${GROUP.MEMBER}_mode`]: "custom", [`g${GROUP.MEMBER}_canView`]: "on", [`g${GROUP.MEMBER}_canRead`]: "on", [`g${GROUP.MEMBER}_canReply`]: "on" });
    await S.saveForumPermissions(ctx, admin, GENERAL, S.parsePermForm(form, groupIds));
    let a = await accessOf(ctx, memberId);
    expect(a.get(GENERAL)).toMatchObject({ canView: true, canRead: true, canPostThread: false, canReply: true });
    expect(a.get(OFFTOPIC).canPostThread).toBe(false); // inherited
    const v = await viewer(ctx, memberId);
    await expect(P.createThread(ctx, v, a, { forumId: GENERAL, title: "Nope", content: "should fail" })).rejects.toThrow();

    // Hide General from members: subforum disappears too.
    await S.saveForumPermissions(ctx, admin, GENERAL, S.parsePermForm(permForm({ [`g${GROUP.MEMBER}_mode`]: "custom" }), groupIds));
    a = await accessOf(ctx, memberId);
    expect(a.get(GENERAL).canView).toBe(false);
    expect(a.get(OFFTOPIC).canView).toBe(false);
    // Admins are unaffected.
    expect((await accessOf(ctx, admin.user!.id)).get(GENERAL).canPostThread).toBe(true);

    await S.saveForumPermissions(ctx, admin, GENERAL, S.parsePermForm(permForm({}), groupIds));
    expect(await S.getForumPermissionRows(ctx, GENERAL)).toHaveLength(0);
    expect((await accessOf(ctx, memberId)).get(OFFTOPIC).canPostThread).toBe(true);
  });
});

describe("prefixes", () => {
  it("saves forum-scoped prefixes and clears them from threads on delete", async () => {
    const { ctx, admin, memberId } = await setup();
    const id = await S.savePrefix(ctx, admin, null, { name: "Solved", color: "#22c55e", forumIds: [String(GENERAL)] });
    const v = await viewer(ctx, memberId);
    const t = await P.createThread(ctx, v, await forumAccessFor(ctx, v), { forumId: GENERAL, title: "Fixed", content: "content body", prefixId: id });
    expect((await ctx.db.select().from(threads).where(eq(threads.id, t.thread.id)).get())!.prefixId).toBe(id);
    await expect(S.savePrefix(ctx, admin, null, { name: "Bad", color: "", forumIds: [] })).rejects.toThrow();
    await S.deletePrefix(ctx, admin, id);
    expect((await ctx.db.select().from(threads).where(eq(threads.id, t.thread.id)).get())!.prefixId).toBeNull();
  });
});

describe("settings", () => {
  it("parses the form by field type, validates and audits changed keys", async () => {
    const { ctx, admin } = await setup();
    const f = new FormData();
    f.set("siteName", "New Name");
    f.set("postsPerPage", "25");
    f.set("attachmentAllowedTypes", "PNG, .jpg  pdf");
    // registrationOpen omitted means unchecked, so false
    f.set("requireEmailVerification", "on");
    await C.updateSettings(ctx, admin, C.parseSettingsForm(f));
    const s = await getSettings(ctx);
    expect(s).toMatchObject({ siteName: "New Name", postsPerPage: 25, registrationOpen: false, requireEmailVerification: true, attachmentAllowedTypes: ["png", "jpg", "pdf"] });
    const log = await ctx.db.select().from(auditLog).where(eq(auditLog.action, "settings.update")).get();
    expect(JSON.parse(log!.details!).changed).toEqual(expect.arrayContaining(["siteName", "postsPerPage", "registrationOpen"]));

    const bad = new FormData();
    bad.set("postsPerPage", "1000");
    await expect(C.updateSettings(ctx, admin, C.parseSettingsForm(bad))).rejects.toThrow();
    expect((await getSettings(ctx)).postsPerPage).toBe(25);
  });
});

describe("word filters", () => {
  it("applies new filters immediately and stops after deletion", async () => {
    const { ctx, admin } = await setup();
    expect(await filterText(ctx, "darn it")).toBe("darn it"); // warms the cache
    await C.saveWordFilter(ctx, admin, null, { find: "darn*", replacement: "[x]" });
    expect(await filterText(ctx, "darn it, darnation, undarn")).toBe("[x] it, [x], undarn");
    await expect(C.saveWordFilter(ctx, admin, null, { find: "two words" })).rejects.toThrow();
    const { wordFilters } = await import("@/db/schema");
    const row = (await ctx.db.select().from(wordFilters).get())!;
    await C.deleteWordFilter(ctx, admin, row.id);
    expect(await filterText(ctx, "darn it")).toBe("darn it");
  });
});

describe("groups", () => {
  it("protects the defining flags of system groups", async () => {
    const { ctx, admin } = await setup();
    const adminGroup = (await ctx.db.select().from(groups).where(eq(groups.id, GROUP.ADMIN)).get())!;
    const f = new FormData();
    f.set("name", "Admins");
    await U.saveGroup(ctx, admin, GROUP.ADMIN, U.parseGroupForm(f)); // every checkbox off
    const after = (await ctx.db.select().from(groups).where(eq(groups.id, GROUP.ADMIN)).get())!;
    expect(after).toMatchObject({ name: "Admins", isAdmin: true, canViewBoard: true, isBanned: false });
    expect(adminGroup.isSystem).toBe(true);
    await expect(U.deleteGroup(ctx, admin, GROUP.MEMBER)).rejects.toThrow(/System groups/);
    const nf = new FormData();
    nf.set("name", "Sneaky");
    nf.set("isBanned", "on");
    await expect(U.saveGroup(ctx, admin, null, U.parseGroupForm(nf))).rejects.toThrow(/Banned group/);
  });

  it("saves name and title effects and rejects unknown ones", async () => {
    const { ctx, admin } = await setup();
    const f = new FormData();
    f.set("name", "Legends");
    f.set("nameEffect", "fire");
    f.set("titleEffect", "sparkle");
    const gid = await U.saveGroup(ctx, admin, null, U.parseGroupForm(f));
    const g = (await ctx.db.select().from(groups).where(eq(groups.id, gid)).get())!;
    expect(g).toMatchObject({ nameEffect: "fire", titleEffect: "sparkle" });
    f.set("nameEffect", "javascript:alert(1)");
    await expect(U.saveGroup(ctx, admin, gid, U.parseGroupForm(f))).rejects.toThrow();
    f.set("nameEffect", "");
    await U.saveGroup(ctx, admin, gid, U.parseGroupForm(f));
    expect((await ctx.db.select().from(groups).where(eq(groups.id, gid)).get())!.nameEffect).toBe("");
  });

  it("deleting a custom group moves members to Member and fixes stored ban groups", async () => {
    const { ctx, admin, memberId } = await setup();
    const f = new FormData();
    f.set("name", "Helpers");
    f.set("canViewBoard", "on");
    f.set("canReply", "on");
    const gid = await U.saveGroup(ctx, admin, null, U.parseGroupForm(f));
    const helper = await createUser(ctx, { groupId: gid });
    await ctx.db.insert(userSecondaryGroups).values({ userId: memberId, groupId: gid, source: "admin" }).run();
    const banned = await createUser(ctx, { groupId: gid });
    await D.banUser(ctx, admin, banned.id, { reason: "spam", hours: 1 });
    await U.deleteGroup(ctx, admin, gid);
    expect((await reload(ctx, helper.id)).groupId).toBe(GROUP.MEMBER);
    expect(await ctx.db.select().from(userSecondaryGroups).where(eq(userSecondaryGroups.userId, memberId))).toHaveLength(0);
    expect((await ctx.db.select().from(bans).where(eq(bans.userId, banned.id)).get())!.previousGroupId).toBe(GROUP.MEMBER);
    await D.liftBan(ctx, admin, banned.id);
    expect((await reload(ctx, banned.id)).groupId).toBe(GROUP.MEMBER);
  });
});

describe("member administration", () => {
  it("edits members with uniqueness checks and self-protection", async () => {
    const { ctx, admin, adminId, memberId } = await setup();
    const base = { username: "member", email: "member@example.com", groupId: GROUP.MEMBER, emailVerified: true };
    await expect(U.adminUpdateUser(ctx, admin, memberId, { ...base, username: "root" })).rejects.toThrow();
    await expect(U.adminUpdateUser(ctx, admin, memberId, { ...base, groupId: GROUP.BANNED })).rejects.toThrow(/Mod CP/);
    await expect(U.adminUpdateUser(ctx, admin, adminId, { ...base, username: "root", email: "root@example.com" })).rejects.toThrow(/own administrator/);
    await U.adminUpdateUser(ctx, admin, memberId, { ...base, username: "Renamed", groupId: GROUP.MODERATOR, displayTitle: "Helper" });
    expect(await reload(ctx, memberId)).toMatchObject({ username: "Renamed", usernameLower: "renamed", groupId: GROUP.MODERATOR, displayTitle: "Helper" });
  });

  it("keeps upgrade-granted groups when admin groups are replaced", async () => {
    const { ctx, admin, memberId } = await setup();
    await ctx.db.insert(userSecondaryGroups).values({ userId: memberId, groupId: 7, source: "upgrade", expiresAt: ctx.now() + 86400_000 }).run();
    await U.adminUpdateUser(ctx, admin, memberId, { username: "member", email: "member@example.com", groupId: GROUP.MEMBER, emailVerified: true, secondaryGroupIds: [String(GROUP.MODERATOR)] });
    const rows = await ctx.db.select().from(userSecondaryGroups).where(eq(userSecondaryGroups.userId, memberId));
    expect(rows.map((r) => [r.groupId, r.source]).sort()).toEqual([
      [GROUP.MODERATOR, "admin"],
      [7, "upgrade"],
    ]);
  });

  it("runs account operations and protects the last administrator", async () => {
    const { ctx, admin, adminId, memberId } = await setup();
    await ctx.db.update(users).set({ totpEnabled: true, totpSecret: "SECRET" }).where(eq(users.id, memberId)).run();
    await U.adminUserAction(ctx, admin, memberId, "reset_2fa");
    expect(await reload(ctx, memberId)).toMatchObject({ totpEnabled: false, totpSecret: null });
    await expect(U.adminUserAction(ctx, admin, adminId, "delete")).rejects.toThrow();
    await U.adminUserAction(ctx, admin, memberId, "delete");
    expect((await reload(ctx, memberId)).deletedAt).not.toBeNull();
    const unverified = await createUser(ctx, { emailVerifiedAt: null, groupId: GROUP.UNVERIFIED });
    await U.adminUserAction(ctx, admin, unverified.id, "resend_verification");
    expect((await lastDevMail(ctx))?.to).toBe(unverified.email);
  });
});

describe("config", () => {
  it("validates warning levels and upgrades", async () => {
    const { ctx, admin } = await setup();
    await expect(C.saveWarningLevel(ctx, admin, null, { points: 5, action: "mute", durationHours: null })).rejects.toThrow();
    await C.saveWarningLevel(ctx, admin, null, { points: 50, action: "perm_ban", durationHours: 12 });
    expect((await D.warningLevelList(ctx)).find((l) => l.points === 50)!.durationHours).toBeNull();
    await expect(C.saveUpgrade(ctx, admin, null, { title: "Be admin", groupId: GROUP.ADMIN, price: 1, durationDays: null, isActive: true })).rejects.toThrow(/regular/);
  });

  it("validates email templates and sends tests to the admin", async () => {
    const { ctx, admin } = await setup();
    await expect(C.saveTemplate(ctx, admin, "reset", { subject: "Reset", body: "no link here" })).rejects.toThrow(/\{\{link\}\}/);
    await C.saveTemplate(ctx, admin, "reset", { subject: "Reset {{site_name}}", body: "Go: {{link}}" });
    const to = await C.sendTestTemplate(ctx, admin, await getSettings(ctx), "reset", { subject: "Reset {{site_name}}", body: "Hi {{username}} {{link}}" });
    const mail = await lastDevMail(ctx);
    expect(mail?.to).toBe(to);
    expect(mail?.subject).toMatch(/^\[TEST\] Reset /);
    expect(mail?.body).toContain("Hi root http://localhost:8787/");
    await C.resetTemplate(ctx, admin, "reset");
  });
});
