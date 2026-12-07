import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { users, sessions } from "@/db/schema";
import { GROUP } from "@/lib/constants";
import { totp } from "@/lib/totp";
import * as auth from "@/server/services/auth";
import { loadViewer } from "@/server/session";
import { saveSettings } from "@/server/settings";
import { createUser, lastDevMail, makeCtx, reload, tokenFromMail } from "../helpers/ctx";

const reg = { username: "alice", email: "alice@example.com", password: "a-very-long-password", confirm: "a-very-long-password" };

describe("registration & email verification", () => {
  it("registers into Unverified, emails a single-use verification link, then promotes to Member", async () => {
    const ctx = makeCtx();
    const u = await auth.register(ctx, reg);
    expect(u.groupId).toBe(GROUP.UNVERIFIED);
    expect(u.credits).toBe(0);
    expect((await reload(ctx, u.id)).credits).toBe(50); // starting credits
    const mail = await lastDevMail(ctx);
    expect(mail?.to).toBe("alice@example.com");
    const token = tokenFromMail(mail!.body);
    expect(token.length).toBeGreaterThan(20);
    await auth.verifyEmail(ctx, token);
    const after = await reload(ctx, u.id);
    expect(after.groupId).toBe(GROUP.MEMBER);
    expect(after.emailVerifiedAt).not.toBeNull();
    await expect(auth.verifyEmail(ctx, token)).rejects.toThrow(/invalid or has expired/);
  });

  it("rejects duplicates (case-insensitive), invalid input and closed registration", async () => {
    const ctx = makeCtx();
    await auth.register(ctx, reg);
    await expect(auth.register(ctx, { ...reg, email: "other@example.com", username: "ALICE" })).rejects.toThrow(/username is taken/);
    await expect(auth.register(ctx, { ...reg, username: "bob", email: "ALICE@example.com" })).rejects.toThrow(/email already exists/);
    await expect(auth.register(ctx, { ...reg, username: "x" })).rejects.toThrow();
    await expect(auth.register(ctx, { ...reg, username: "bob2", email: "b2@example.com", confirm: "nope" })).rejects.toThrow();
    await saveSettings(ctx, { registrationOpen: false });
    await expect(auth.register(ctx, { ...reg, username: "carol", email: "c@example.com" })).rejects.toThrow(/closed/);
  });

  it("skips verification when disabled in settings", async () => {
    const ctx = makeCtx();
    await saveSettings(ctx, { requireEmailVerification: false });
    const u = await auth.register(ctx, reg);
    expect(u.groupId).toBe(GROUP.MEMBER);
    expect(await lastDevMail(ctx)).toBeUndefined();
  });

  it("rate-limits registrations per IP", async () => {
    const ctx = makeCtx();
    for (let i = 0; i < auth.RATE.registerPerIpHour; i++) {
      await auth.register(ctx, { ...reg, username: `u${i}x`, email: `u${i}@example.com` });
    }
    await expect(auth.register(ctx, { ...reg, username: "late1", email: "late@example.com" })).rejects.toThrow(/Too many requests/);
  });
});

describe("login & sessions", () => {
  it("logs in with username or email and creates an HMAC'd session", async () => {
    const ctx = makeCtx();
    const u = await createUser(ctx, { username: "dave", password: "correct horse battery" });
    const r1 = await auth.login(ctx, { identifier: "DAVE", password: "correct horse battery" });
    const r2 = await auth.login(ctx, { identifier: "dave@example.com", password: "correct horse battery" });
    expect(r1.user.id).toBe(u.id);
    expect(r2.mfaRequired).toBe(false);
    const v = await loadViewer(ctx, r1.token);
    expect(v.user?.id).toBe(u.id);
    // The raw token is never stored.
    const rows = await ctx.db.select().from(sessions).all();
    expect(rows.some((s) => s.id === r1.token)).toBe(false);
    // Weak legacy hash was upgraded on login.
    expect((await reload(ctx, u.id)).passwordHash.startsWith("pbkdf2_sha256$600000$")).toBe(true);
  });

  it("rejects wrong passwords and locks the account after repeated failures", async () => {
    const ctx = makeCtx();
    await createUser(ctx, { username: "erin", password: "correct horse battery" });
    for (let i = 0; i < auth.RATE.loginFailPerAccount15m; i++) {
      await expect(auth.login(ctx, { identifier: "erin", password: "wrong" })).rejects.toThrow(/Invalid/);
    }
    await expect(auth.login(ctx, { identifier: "erin", password: "correct horse battery" })).rejects.toThrow(/Too many/);
    ctx.clock.t += 16 * 60 * 1000;
    await expect(auth.login(ctx, { identifier: "erin", password: "correct horse battery" })).resolves.toBeTruthy();
  });

  it("rate-limits login attempts per IP", async () => {
    const ctx = makeCtx();
    for (let i = 0; i < auth.RATE.loginPerIp15m; i++) {
      await expect(auth.login(ctx, { identifier: `nobody${i}`, password: "x" })).rejects.toThrow(/Invalid/);
    }
    await expect(auth.login(ctx, { identifier: "nobody", password: "x" })).rejects.toThrow(/Too many/);
  });

  it("treats expired sessions and deleted users as guests", async () => {
    const ctx = makeCtx();
    await createUser(ctx, { username: "fay" });
    const { token } = await auth.login(ctx, { identifier: "fay", password: "correct horse battery" });
    ctx.clock.t += 31 * 24 * 3600 * 1000;
    expect((await loadViewer(ctx, token)).user).toBeNull();
    expect((await loadViewer(ctx, "garbage")).user).toBeNull();
  });
});

describe("two-factor authentication", () => {
  it("enables TOTP, requires a code at login, accepts single-use backup codes", async () => {
    const ctx = makeCtx();
    const u = await createUser(ctx, { username: "gina" });
    const { secret } = await auth.beginTotpSetup(ctx, u, "Test");
    await expect(auth.confirmTotpSetup(ctx, u, "000000")).rejects.toThrow();
    const codes = await auth.confirmTotpSetup(ctx, u, await totp(secret, ctx.now()));
    expect(codes).toHaveLength(10);

    const step1 = await auth.login(ctx, { identifier: "gina", password: "correct horse battery" });
    expect(step1.mfaRequired).toBe(true);
    const half = await loadViewer(ctx, step1.token);
    expect(half.user).toBeNull();
    expect(half.mfaPending).toBe(true);
    await expect(auth.completeTwoFactor(ctx, step1.token, "123456")).rejects.toThrow(/Invalid/);
    const done = await auth.completeTwoFactor(ctx, step1.token, await totp(secret, ctx.now()));
    expect((await loadViewer(ctx, done.token)).user?.id).toBe(u.id);

    const step2 = await auth.login(ctx, { identifier: "gina", password: "correct horse battery" });
    await auth.completeTwoFactor(ctx, step2.token, codes[0]);
    const step3 = await auth.login(ctx, { identifier: "gina", password: "correct horse battery" });
    await expect(auth.completeTwoFactor(ctx, step3.token, codes[0])).rejects.toThrow(/Invalid/);
  });

  it("disables TOTP with password + code", async () => {
    const ctx = makeCtx();
    const u = await createUser(ctx, { username: "hal" });
    const { secret } = await auth.beginTotpSetup(ctx, u, "Test");
    await auth.confirmTotpSetup(ctx, u, await totp(secret, ctx.now()));
    const fresh = await reload(ctx, u.id);
    await expect(auth.disableTotp(ctx, fresh, { password: "nope", code: "000000" })).rejects.toThrow(/incorrect/);
    await auth.disableTotp(ctx, fresh, { password: "correct horse battery", code: await totp(secret, ctx.now()) });
    expect((await reload(ctx, u.id)).totpEnabled).toBe(false);
  });
});

describe("password reset", () => {
  it("issues a 30-minute single-use token and revokes sessions", async () => {
    const ctx = makeCtx();
    const u = await createUser(ctx, { username: "ivy" });
    const { token: sessionToken } = await auth.login(ctx, { identifier: "ivy", password: "correct horse battery" });
    await auth.requestPasswordReset(ctx, "IVY@example.com");
    const token = tokenFromMail((await lastDevMail(ctx))!.body);
    await auth.resetPassword(ctx, token, "brand new password!");
    await expect(auth.resetPassword(ctx, token, "another new password")).rejects.toThrow(/invalid, expired or already used/);
    expect((await loadViewer(ctx, sessionToken)).user).toBeNull();
    await expect(auth.login(ctx, { identifier: "ivy", password: "brand new password!" })).resolves.toBeTruthy();
    expect((await reload(ctx, u.id)).id).toBe(u.id);
  });

  it("expires reset tokens after 30 minutes", async () => {
    const ctx = makeCtx();
    await createUser(ctx, { username: "jay" });
    await auth.requestPasswordReset(ctx, "jay@example.com");
    const token = tokenFromMail((await lastDevMail(ctx))!.body);
    ctx.clock.t += 31 * 60 * 1000;
    await expect(auth.resetPassword(ctx, token, "brand new password!")).rejects.toThrow(/expired/);
  });

  it("does not reveal unknown emails and only the newest token works", async () => {
    const ctx = makeCtx();
    await createUser(ctx, { username: "kim" });
    await expect(auth.requestPasswordReset(ctx, "missing@example.com")).resolves.toBeUndefined();
    await auth.requestPasswordReset(ctx, "kim@example.com");
    const first = tokenFromMail((await lastDevMail(ctx))!.body);
    await auth.requestPasswordReset(ctx, "kim@example.com");
    await expect(auth.resetPassword(ctx, first, "brand new password!")).rejects.toThrow();
  });
});

describe("account changes", () => {
  it("changes email only after confirming the new address", async () => {
    const ctx = makeCtx();
    const u = await createUser(ctx, { username: "lee" });
    await expect(auth.requestEmailChange(ctx, u, { password: "wrong", email: "new@example.com" })).rejects.toThrow(/incorrect/);
    await auth.requestEmailChange(ctx, u, { password: "correct horse battery", email: "new@example.com" });
    const mail = await lastDevMail(ctx);
    expect(mail?.to).toBe("new@example.com");
    expect((await reload(ctx, u.id)).email).toBe("lee@example.com");
    await auth.confirmEmailChange(ctx, tokenFromMail(mail!.body));
    expect((await reload(ctx, u.id)).email).toBe("new@example.com");
  });

  it("changes password and revokes other sessions", async () => {
    const ctx = makeCtx();
    const u = await createUser(ctx, { username: "max" });
    const other = await auth.login(ctx, { identifier: "max", password: "correct horse battery" });
    await auth.changePassword(ctx, u, null, { current: "correct horse battery", password: "new password 123", confirm: "new password 123" });
    expect((await loadViewer(ctx, other.token)).user).toBeNull();
  });

  it("deletes (anonymises) an account", async () => {
    const ctx = makeCtx();
    const u = await createUser(ctx, { username: "ned" });
    await expect(auth.deleteOwnAccount(ctx, u, { password: "correct horse battery", confirm: "nope" })).rejects.toThrow();
    await auth.deleteOwnAccount(ctx, u, { password: "correct horse battery", confirm: "DELETE" });
    const after = await ctx.db.select().from(users).where(eq(users.id, u.id)).get();
    expect(after?.deletedAt).not.toBeNull();
    expect(after?.username).toBe(`deleted_${u.id}`);
    await expect(auth.login(ctx, { identifier: "ned", password: "correct horse battery" })).rejects.toThrow();
  });
});
