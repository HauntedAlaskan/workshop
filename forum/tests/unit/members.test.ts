import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { creditLog, groups, notifications, reputation, upgrades, userSecondaryGroups, users } from "@/db/schema";
import { GROUP } from "@/lib/constants";
import { getSettings, saveSettings } from "@/server/settings";
import { touchUser } from "@/server/services/activity";
import * as Rep from "@/server/services/reputation";
import * as Cr from "@/server/services/credits";
import * as Up from "@/server/services/upgrades";
import * as Prof from "@/server/services/profile";
import { runHourly } from "@/server/services/cron";
import { loadViewer } from "@/server/session";
import { createUser, makeCtx, reload, viewer } from "../helpers/ctx";

const HOUR = 3600_000;
const DAY = 24 * HOUR;

async function setup() {
  const ctx = makeCtx();
  await saveSettings(ctx, { repMinPostsToGive: 0, repPerDay: 3, repCommentMin: 3 });
  return { ctx, settings: await getSettings(ctx) };
}

describe("reputation", () => {
  it("gives +1/-1 with a comment and updates the total and notifies", async () => {
    const { ctx, settings } = await setup();
    const a = await createUser(ctx);
    const b = await createUser(ctx);
    await Rep.giveReputation(ctx, await viewer(ctx, a.id), settings, { toUserId: b.id, value: 1, comment: "Great help!" });
    expect((await reload(ctx, b.id)).reputation).toBe(1);
    const c = await createUser(ctx);
    await Rep.giveReputation(ctx, await viewer(ctx, c.id), settings, { toUserId: b.id, value: -1, comment: "Rude reply" });
    expect((await reload(ctx, b.id)).reputation).toBe(0);
    expect(await Rep.repSummary(ctx, b.id)).toEqual({ positive: 1, negative: 1, total: 0 });
    const n = await ctx.db.select().from(notifications).where(eq(notifications.userId, b.id));
    expect(n.filter((x) => x.type === "rep")).toHaveLength(2);
    const list = await Rep.listReputation(ctx, b.id, 1);
    expect(list.rows.map((r) => r.comment).sort()).toEqual(["Great help!", "Rude reply"]);
  });

  it("requires a comment and only allows ±1", async () => {
    const { ctx, settings } = await setup();
    const a = await createUser(ctx);
    const b = await createUser(ctx);
    const v = await viewer(ctx, a.id);
    await expect(Rep.giveReputation(ctx, v, settings, { toUserId: b.id, value: 1, comment: "" })).rejects.toThrow();
    await expect(Rep.giveReputation(ctx, v, settings, { toUserId: b.id, value: 1, comment: "  a " })).rejects.toThrow();
    await expect(Rep.giveReputation(ctx, v, settings, { toUserId: b.id, value: 5, comment: "too much" })).rejects.toThrow();
    expect((await reload(ctx, b.id)).reputation).toBe(0);
  });

  it("blocks self-rep", async () => {
    const { ctx, settings } = await setup();
    const a = await createUser(ctx);
    await expect(Rep.giveReputation(ctx, await viewer(ctx, a.id), settings, { toUserId: a.id, value: 1, comment: "me me me" })).rejects.toThrow(/yourself/);
  });

  it("allows one rep per pair per 24 hours", async () => {
    const { ctx, settings } = await setup();
    const a = await createUser(ctx);
    const b = await createUser(ctx);
    const v = await viewer(ctx, a.id);
    await Rep.giveReputation(ctx, v, settings, { toUserId: b.id, value: 1, comment: "thanks!" });
    await expect(Rep.giveReputation(ctx, v, settings, { toUserId: b.id, value: -1, comment: "changed my mind" })).rejects.toThrow(/24 hours/);
    ctx.clock.t += 23 * HOUR;
    await expect(Rep.giveReputation(ctx, v, settings, { toUserId: b.id, value: 1, comment: "again" })).rejects.toThrow(/24 hours/);
    expect(await Rep.nextRepAllowedAt(ctx, a.id, b.id)).toBeGreaterThan(ctx.now());
    ctx.clock.t += 1 * HOUR + 1;
    expect(await Rep.nextRepAllowedAt(ctx, a.id, b.id)).toBeNull();
    await Rep.giveReputation(ctx, v, settings, { toUserId: b.id, value: 1, comment: "again" });
    expect((await reload(ctx, b.id)).reputation).toBe(2);
    // The pair rule is per direction: b can still rate a.
    await Rep.giveReputation(ctx, await viewer(ctx, b.id), settings, { toUserId: a.id, value: 1, comment: "mutual" });
  });

  it("enforces the daily cap and the minimum post count", async () => {
    const { ctx, settings } = await setup();
    const a = await createUser(ctx);
    const v = await viewer(ctx, a.id);
    for (let i = 0; i < 3; i++) {
      const t = await createUser(ctx);
      await Rep.giveReputation(ctx, v, settings, { toUserId: t.id, value: 1, comment: "nice one" });
    }
    const t4 = await createUser(ctx);
    await expect(Rep.giveReputation(ctx, v, settings, { toUserId: t4.id, value: 1, comment: "nice one" })).rejects.toThrow(/at most 3/);

    const strict = { ...settings, repMinPostsToGive: 5 };
    const newbie = await createUser(ctx, { postCount: 2 });
    await expect(Rep.giveReputation(ctx, await viewer(ctx, newbie.id), strict, { toUserId: t4.id, value: 1, comment: "hello there" })).rejects.toThrow(/5 posts/);
  });

  it("denies groups without canGiveRep, banned users and guests", async () => {
    const { ctx, settings } = await setup();
    const target = await createUser(ctx);
    const banned = await createUser(ctx, { groupId: GROUP.BANNED });
    await expect(Rep.giveReputation(ctx, await viewer(ctx, banned.id), settings, { toUserId: target.id, value: 1, comment: "hi there" })).rejects.toThrow();
    await ctx.db.update(groups).set({ canGiveRep: false }).where(eq(groups.id, GROUP.MEMBER)).run();
    const m = await createUser(ctx);
    await expect(Rep.giveReputation(ctx, await viewer(ctx, m.id), settings, { toUserId: target.id, value: 1, comment: "hi there" })).rejects.toThrow(/cannot give/);
    await expect(Rep.giveReputation(ctx, await loadViewer(ctx, null), settings, { toUserId: target.id, value: 1, comment: "hi there" })).rejects.toThrow(/logged in/);
  });

  it("rate-limits rapid giving via KV", async () => {
    const { ctx, settings } = await setup();
    const many = { ...settings, repPerDay: 1000 };
    const a = await createUser(ctx);
    const v = await viewer(ctx, a.id);
    let err: unknown = null;
    for (let i = 0; i < Rep.REP_RATE.perHour + 1 && !err; i++) {
      const t = await createUser(ctx);
      await Rep.giveReputation(ctx, v, many, { toUserId: t.id, value: 1, comment: "spam spam" }).catch((e) => (err = e));
    }
    expect(String(err)).toMatch(/too (many|quickly)|try again/i);
  });

  it("lets staff delete an entry and recomputes the total", async () => {
    const { ctx, settings } = await setup();
    const a = await createUser(ctx);
    const b = await createUser(ctx);
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    await Rep.giveReputation(ctx, await viewer(ctx, a.id), settings, { toUserId: b.id, value: -1, comment: "abusive" });
    const entry = (await ctx.db.select().from(reputation).where(eq(reputation.toUserId, b.id)).get())!;
    await expect(Rep.deleteReputation(ctx, await viewer(ctx, a.id), entry.id)).rejects.toThrow();
    await Rep.deleteReputation(ctx, await viewer(ctx, mod.id), entry.id);
    expect((await reload(ctx, b.id)).reputation).toBe(0);
  });
});

describe("credits", () => {
  it("transfers atomically and logs both sides", async () => {
    const { ctx, settings } = await setup();
    const a = await createUser(ctx, { credits: 100 });
    const b = await createUser(ctx, { credits: 5 });
    await Cr.transferCredits(ctx, await viewer(ctx, a.id), settings, { to: b.username.toUpperCase(), amount: "40", note: "for the guide" });
    expect((await reload(ctx, a.id)).credits).toBe(60);
    expect((await reload(ctx, b.id)).credits).toBe(45);
    const logA = await ctx.db.select().from(creditLog).where(eq(creditLog.userId, a.id));
    const logB = await ctx.db.select().from(creditLog).where(eq(creditLog.userId, b.id));
    expect(logA).toMatchObject([{ amount: -40, type: "transfer_out", relatedUserId: b.id, note: "for the guide" }]);
    expect(logB).toMatchObject([{ amount: 40, type: "transfer_in", relatedUserId: a.id }]);
  });

  it("rejects overdrafts without changing either balance", async () => {
    const { ctx, settings } = await setup();
    const a = await createUser(ctx, { credits: 10 });
    const b = await createUser(ctx, { credits: 0 });
    await expect(Cr.transferCredits(ctx, await viewer(ctx, a.id), settings, { to: b.username, amount: 11 })).rejects.toThrow(/enough credits/);
    expect((await reload(ctx, a.id)).credits).toBe(10);
    expect((await reload(ctx, b.id)).credits).toBe(0);
    expect(await ctx.db.select().from(creditLog)).toHaveLength(0);
  });

  it("validates amount, recipient and minimum", async () => {
    const { ctx, settings } = await setup();
    const a = await createUser(ctx, { credits: 100 });
    const b = await createUser(ctx);
    const v = await viewer(ctx, a.id);
    await expect(Cr.transferCredits(ctx, v, settings, { to: b.username, amount: -5 })).rejects.toThrow();
    await expect(Cr.transferCredits(ctx, v, settings, { to: b.username, amount: 1.5 })).rejects.toThrow();
    await expect(Cr.transferCredits(ctx, v, settings, { to: a.username, amount: 5 })).rejects.toThrow(/yourself/);
    await expect(Cr.transferCredits(ctx, v, settings, { to: "nobody-here", amount: 5 })).rejects.toThrow(/No member/);
    await expect(Cr.transferCredits(ctx, v, { ...settings, creditTransferMin: 10 }, { to: b.username, amount: 5 })).rejects.toThrow(/minimum/);
    expect((await reload(ctx, a.id)).credits).toBe(100);
  });

  it("earns daily login credits once per UTC day", async () => {
    const { ctx, settings } = await setup();
    const a = await createUser(ctx, { credits: 0 });
    await touchUser(ctx, await reload(ctx, a.id));
    await touchUser(ctx, await reload(ctx, a.id));
    expect((await reload(ctx, a.id)).credits).toBe(settings.creditsDailyLogin);
    ctx.clock.t += DAY;
    await touchUser(ctx, await reload(ctx, a.id));
    expect((await reload(ctx, a.id)).credits).toBe(settings.creditsDailyLogin * 2);
    const daily = await ctx.db.select().from(creditLog).where(and(eq(creditLog.userId, a.id), eq(creditLog.type, "daily")));
    expect(daily).toHaveLength(2);
  });

  it("lets only admins grant and revoke, never below zero", async () => {
    const { ctx } = await setup();
    const admin = await createUser(ctx, { groupId: GROUP.ADMIN });
    const mod = await createUser(ctx, { groupId: GROUP.MODERATOR });
    const u = await createUser(ctx, { credits: 20 });
    await expect(Cr.adminAdjustCredits(ctx, await viewer(ctx, mod.id), u.id, { amount: 50, note: "x" })).rejects.toThrow();
    const av = await viewer(ctx, admin.id);
    await Cr.adminAdjustCredits(ctx, av, u.id, { amount: "50", note: "Contest prize" });
    expect((await reload(ctx, u.id)).credits).toBe(70);
    await expect(Cr.adminAdjustCredits(ctx, av, u.id, { amount: -100, note: "too much" })).rejects.toThrow(/does not have/);
    await Cr.adminAdjustCredits(ctx, av, u.id, { amount: -70, note: "Abuse" });
    expect((await reload(ctx, u.id)).credits).toBe(0);
    await expect(Cr.adminAdjustCredits(ctx, av, u.id, { amount: 5, note: "" })).rejects.toThrow();
  });
});

describe("upgrades", () => {
  const VIP = 7;
  async function vipUpgrade(ctx: ReturnType<typeof makeCtx>, durationDays: number | null) {
    return (await ctx.db.insert(upgrades).values({ title: "Test VIP", groupId: VIP, price: 100, durationDays }).returning().get())!;
  }

  it("buys with credits: charges, adds the secondary group with expiry, and extends on repeat", async () => {
    const { ctx } = await setup();
    const up = await vipUpgrade(ctx, 30);
    const u = await createUser(ctx, { credits: 250 });
    await Up.purchaseUpgrade(ctx, await viewer(ctx, u.id), up.id, "credits");
    expect((await reload(ctx, u.id)).credits).toBe(150);
    let sg = await ctx.db.select().from(userSecondaryGroups).where(eq(userSecondaryGroups.userId, u.id)).get();
    expect(sg).toMatchObject({ groupId: VIP, source: "upgrade", expiresAt: ctx.now() + 30 * DAY });
    const v = await viewer(ctx, u.id);
    expect(v.groups.map((g) => g.id)).toContain(VIP);

    ctx.clock.t += 10 * DAY;
    await Up.purchaseUpgrade(ctx, await viewer(ctx, u.id), up.id, "credits");
    sg = await ctx.db.select().from(userSecondaryGroups).where(eq(userSecondaryGroups.userId, u.id)).get();
    expect(sg!.expiresAt).toBe(ctx.now() - 10 * DAY + 60 * DAY);
    expect((await reload(ctx, u.id)).credits).toBe(50);
  });

  it("fails cleanly without enough credits", async () => {
    const { ctx } = await setup();
    const up = await vipUpgrade(ctx, 30);
    const u = await createUser(ctx, { credits: 99 });
    await expect(Up.purchaseUpgrade(ctx, await viewer(ctx, u.id), up.id, "credits")).rejects.toThrow(/100 credits/);
    expect((await reload(ctx, u.id)).credits).toBe(99);
    expect(await ctx.db.select().from(userSecondaryGroups)).toHaveLength(0);
  });

  it("refuses the disabled external provider and lifetime repeats", async () => {
    const { ctx } = await setup();
    const life = await vipUpgrade(ctx, null);
    const u = await createUser(ctx, { credits: 1000 });
    await expect(Up.purchaseUpgrade(ctx, await viewer(ctx, u.id), life.id, "external")).rejects.toThrow(/not available/);
    await Up.purchaseUpgrade(ctx, await viewer(ctx, u.id), life.id, "credits");
    await expect(Up.purchaseUpgrade(ctx, await viewer(ctx, u.id), life.id, "credits")).rejects.toThrow(/permanently/);
    expect((await reload(ctx, u.id)).credits).toBe(900);
  });

  it("expires timed groups (viewer immediately, row via cron)", async () => {
    const { ctx } = await setup();
    const up = await vipUpgrade(ctx, 1);
    const u = await createUser(ctx, { credits: 100 });
    await Up.purchaseUpgrade(ctx, await viewer(ctx, u.id), up.id, "credits");
    ctx.clock.t += 2 * DAY;
    expect((await viewer(ctx, u.id)).groups.map((g) => g.id)).not.toContain(VIP);
    await runHourly(ctx);
    expect(await ctx.db.select().from(userSecondaryGroups)).toHaveLength(0);
  });
});

describe("profiles & members", () => {
  it("updates profile fields, applies limits and blocks links for new users", async () => {
    const { ctx, settings } = await setup();
    const s = { ...settings, newUserPostThreshold: 10, newUserMaxLinks: 0 };
    const vet = await createUser(ctx, { postCount: 50 });
    await Prof.updateProfile(ctx, await viewer(ctx, vet.id), s, { bio: "Hi [b]there[/b]", signature: "[url=https://x.test]site[/url]", location: "Moon", website: "https://example.com", hideOnline: true, allowPms: false });
    expect(await reload(ctx, vet.id)).toMatchObject({ bio: "Hi [b]there[/b]", location: "Moon", website: "https://example.com", hideOnline: true, allowPms: false });
    await expect(Prof.updateProfile(ctx, await viewer(ctx, vet.id), s, { website: "javascript:alert(1)" })).rejects.toThrow();
    await expect(Prof.updateProfile(ctx, await viewer(ctx, vet.id), s, { signature: "x".repeat(s.maxSignatureLength + 1) })).rejects.toThrow();
    const newbie = await createUser(ctx, { postCount: 1 });
    await expect(Prof.updateProfile(ctx, await viewer(ctx, newbie.id), s, { signature: "[url=https://spam.test]buy[/url]" })).rejects.toThrow(/links/);
  });

  it("uploads and replaces an avatar in R2, rejecting non-images", async () => {
    const { ctx, settings } = await setup();
    const u = await createUser(ctx);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const k1 = await Prof.setProfileImage(ctx, await viewer(ctx, u.id), settings, "avatar", new File([png], "a.png"));
    expect(k1).toMatch(new RegExp(`^avatars/${u.id}/`));
    expect(ctx.r2.objects.has(k1!)).toBe(true);
    const k2 = await Prof.setProfileImage(ctx, await viewer(ctx, u.id), settings, "avatar", new File([png], "b.png"));
    expect(ctx.r2.objects.has(k1!)).toBe(false);
    expect((await reload(ctx, u.id)).avatarKey).toBe(k2);
    await expect(Prof.setProfileImage(ctx, await viewer(ctx, u.id), settings, "avatar", new File(["<svg onload=alert(1)>"], "x.svg"))).rejects.toThrow(/PNG/);
  });

  it("lists, searches and sorts members, hiding unverified accounts without posts", async () => {
    const { ctx } = await setup();
    await createUser(ctx, { username: "zeta", postCount: 1, reputation: 9 });
    await createUser(ctx, { username: "alpha", postCount: 30, reputation: -2 });
    await createUser(ctx, { username: "ghost", emailVerifiedAt: null, groupId: GROUP.UNVERIFIED });
    const byPosts = await Prof.listMembers(ctx, { sort: "posts" });
    expect(byPosts.rows[0].username).toBe("alpha");
    expect(byPosts.rows.map((r) => r.username)).not.toContain("ghost");
    const byName = await Prof.listMembers(ctx, { sort: "username" });
    expect(byName.rows.map((r) => r.username)).toEqual([...byName.rows.map((r) => r.username)].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
    const rep = await Prof.listMembers(ctx, { sort: "reputation", order: "asc" });
    expect(rep.rows[0].username).toBe("alpha");
    const found = await Prof.listMembers(ctx, { q: "ZET" });
    expect(found.rows.map((r) => r.username)).toEqual(["zeta"]);
    const pct = await Prof.listMembers(ctx, { q: "%" });
    expect(pct.rows).toHaveLength(0);
    const bad = await Prof.listMembers(ctx, { sort: "password_hash; DROP TABLE users", page: "-4" });
    expect(bad.query).toMatchObject({ sort: "joined", page: 1 });
    expect(await ctx.db.select().from(users)).not.toHaveLength(0);
  });
});
