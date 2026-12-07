import { and, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { backupCodes, emailTokens, sessions, users, type User } from "@/db/schema";
import { hashPassword, needsRehash, randomToken, sha256Hex, verifyPassword } from "@/lib/crypto";
import { GROUP, RESET_TOKEN_TTL_MS, VERIFY_TOKEN_TTL_MS } from "@/lib/constants";
import { generateBackupCodes, generateTotpSecret, hashBackupCode, otpauthUrl, verifyTotp } from "@/lib/totp";
import { emailSchema, loginSchema, passwordSchema, registerSchema } from "@/lib/validation";
import { AppError, type Ctx } from "../ctx";
import { auditStmt, ipLogStmt } from "../audit";
import { runBatch, type Stmt } from "../batch";
import { creditStmts } from "../credits";
import { sendTemplate, siteUrl } from "../email";
import { enforce, hit, peek } from "../ratelimit";
import { getSettings } from "../settings";
import { createSession, destroyUserSessions, sessionIdFromToken } from "../session";

const MIN = 60;

export const RATE = {
  registerPerIpHour: 5,
  loginPerIp15m: 30,
  loginFailPerAccount15m: 8,
  resetPerIpHour: 5,
  resetPerEmailHour: 3,
  twoFaPerUser5m: 6,
};

async function createEmailToken(ctx: Ctx, userId: number, type: "verify" | "reset" | "email_change", ttl: number, newEmail?: string) {
  const token = randomToken(32);
  const now = ctx.now();
  // Only the newest token of a type is valid.
  await runBatch(ctx.db, [
    ctx.db.update(emailTokens).set({ usedAt: now }).where(and(eq(emailTokens.userId, userId), eq(emailTokens.type, type), isNull(emailTokens.usedAt))),
    ctx.db.insert(emailTokens).values({ id: await sha256Hex(token), userId, type, newEmail: newEmail ?? null, createdAt: now, expiresAt: now + ttl }),
  ]);
  return token;
}

/** Atomically consumes a token: returns the row only if it was unused and unexpired. */
async function consumeEmailToken(ctx: Ctx, token: string, type: string) {
  if (!token || token.length > 100) return null;
  const id = await sha256Hex(token);
  const now = ctx.now();
  const row = await ctx.db.select().from(emailTokens).where(and(eq(emailTokens.id, id), eq(emailTokens.type, type))).get();
  if (!row || row.usedAt || row.expiresAt < now) return null;
  const res = await ctx.db
    .update(emailTokens)
    .set({ usedAt: now })
    .where(and(eq(emailTokens.id, id), isNull(emailTokens.usedAt)))
    .run();
  if (!res.meta.changes) return null; // raced with another use
  return row;
}

export async function findUserByLogin(ctx: Ctx, identifier: string): Promise<User | undefined> {
  const lower = identifier.trim().toLowerCase();
  return ctx.db
    .select()
    .from(users)
    .where(and(or(eq(users.usernameLower, lower), eq(users.emailLower, lower)), isNull(users.deletedAt)))
    .get();
}

/* ─────────────── Registration & verification ─────────────── */

export async function register(ctx: Ctx, input: unknown) {
  const settings = await getSettings(ctx);
  if (!settings.registrationOpen) throw new AppError("Registration is currently closed.", 403);
  const data = registerSchema.parse(input);
  await enforce(ctx.env.KV, `register:ip:${ctx.ip}`, RATE.registerPerIpHour, 60 * MIN, ctx.now());

  const usernameLower = data.username.toLowerCase();
  const emailLower = data.email.toLowerCase();
  const existing = await ctx.db
    .select({ u: users.usernameLower, e: users.emailLower })
    .from(users)
    .where(or(eq(users.usernameLower, usernameLower), eq(users.emailLower, emailLower)))
    .all();
  if (existing.some((r) => r.u === usernameLower)) throw new AppError("That username is taken.", 409);
  if (existing.some((r) => r.e === emailLower)) throw new AppError("An account with that email already exists.", 409);

  const now = ctx.now();
  const verified = !settings.requireEmailVerification;
  const passwordHash = await hashPassword(data.password);
  const inserted = await ctx.db
    .insert(users)
    .values({
      username: data.username,
      usernameLower,
      email: data.email,
      emailLower,
      passwordHash,
      groupId: verified ? GROUP.MEMBER : GROUP.UNVERIFIED,
      emailVerifiedAt: verified ? now : null,
      registerIp: ctx.ip,
      createdAt: now,
      lastActiveAt: now,
      lastVisitAt: now,
    })
    .returning()
    .get();

  const stmts: Stmt[] = [ipLogStmt(ctx, inserted.id, "register"), auditStmt(ctx, inserted.id, "user.register", "user", inserted.id)];
  if (settings.creditsStarting > 0) stmts.push(...creditStmts(ctx, inserted.id, settings.creditsStarting, "starting", "Welcome bonus"));
  await runBatch(ctx.db, stmts);

  if (!verified) await sendVerificationEmail(ctx, inserted);
  return inserted;
}

export async function sendVerificationEmail(ctx: Ctx, user: User) {
  const token = await createEmailToken(ctx, user.id, "verify", VERIFY_TOKEN_TTL_MS);
  await sendTemplate(ctx, "verification", user.email, {
    username: user.username,
    link: `${siteUrl(ctx)}/verify-email?token=${encodeURIComponent(token)}`,
  });
}

export async function resendVerification(ctx: Ctx, user: User) {
  if (user.emailVerifiedAt) throw new AppError("Your email is already verified.");
  await enforce(ctx.env.KV, `verify-resend:${user.id}`, 3, 60 * MIN, ctx.now());
  await sendVerificationEmail(ctx, user);
}

export async function verifyEmail(ctx: Ctx, token: string) {
  const row = await consumeEmailToken(ctx, token, "verify");
  if (!row) throw new AppError("This verification link is invalid or has expired.");
  const user = await ctx.db.select().from(users).where(eq(users.id, row.userId)).get();
  if (!user) throw new AppError("Account not found.");
  await ctx.db
    .update(users)
    .set({ emailVerifiedAt: ctx.now(), groupId: user.groupId === GROUP.UNVERIFIED ? GROUP.MEMBER : user.groupId })
    .where(eq(users.id, user.id))
    .run();
  return user;
}

/* ─────────────── Login / 2FA / logout ─────────────── */

export type LoginResult = { token: string; mfaRequired: boolean; user: User };

export async function login(ctx: Ctx, input: unknown): Promise<LoginResult> {
  const data = loginSchema.parse(input);
  const now = ctx.now();
  await enforce(ctx.env.KV, `login:ip:${ctx.ip}`, RATE.loginPerIp15m, 15 * MIN, now);
  const acctKey = `login-fail:${data.identifier.toLowerCase()}`;
  await peek(ctx.env.KV, acctKey, RATE.loginFailPerAccount15m, 15 * MIN, now);

  const user = await findUserByLogin(ctx, data.identifier);
  // Always run a hash to keep timing similar for unknown users.
  const ok = user ? await verifyPassword(data.password, user.passwordHash) : (await hashPassword(data.password, 1000), false);
  if (!user || !ok) {
    await hit(ctx.env.KV, acctKey, RATE.loginFailPerAccount15m, 15 * MIN, now);
    throw new AppError("Invalid username/email or password.", 401);
  }
  if (needsRehash(user.passwordHash)) {
    await ctx.db.update(users).set({ passwordHash: await hashPassword(data.password) }).where(eq(users.id, user.id)).run();
  }
  const token = await createSession(ctx, user.id, user.totpEnabled);
  await runBatch(ctx.db, [ipLogStmt(ctx, user.id, "login")]);
  return { token, mfaRequired: user.totpEnabled, user };
}

/** Completes a login that is waiting for a TOTP or backup code. Returns a new full session token. */
export async function completeTwoFactor(ctx: Ctx, pendingToken: string, code: string): Promise<{ token: string; user: User }> {
  const id = await sessionIdFromToken(ctx.env, pendingToken);
  const row = await ctx.db.select().from(sessions).where(eq(sessions.id, id)).get();
  const now = ctx.now();
  if (!row || !row.mfaPending || row.expiresAt < now) throw new AppError("Your login has expired. Please sign in again.", 401);
  await enforce(ctx.env.KV, `2fa:${row.userId}`, RATE.twoFaPerUser5m, 5 * MIN, now);
  const user = await ctx.db.select().from(users).where(eq(users.id, row.userId)).get();
  if (!user || !user.totpSecret) throw new AppError("Two-factor authentication is not set up.", 400);
  const valid = (await verifyTotp(user.totpSecret, code, now)) || (await useBackupCode(ctx, user.id, code));
  if (!valid) throw new AppError("Invalid authentication code.", 401);
  await ctx.db.delete(sessions).where(eq(sessions.id, id)).run();
  const token = await createSession(ctx, user.id, false);
  return { token, user };
}

async function useBackupCode(ctx: Ctx, userId: number, code: string) {
  if (!/^[a-z0-9]{5}-?[a-z0-9]{5}$/i.test(code.trim())) return false;
  const normalized = code.trim().toLowerCase().replace(/^(.{5})-?(.{5})$/, "$1-$2");
  const h = await hashBackupCode(normalized);
  const res = await ctx.db
    .update(backupCodes)
    .set({ usedAt: ctx.now() })
    .where(and(eq(backupCodes.userId, userId), eq(backupCodes.codeHash, h), isNull(backupCodes.usedAt)))
    .run();
  return res.meta.changes > 0;
}

/* ─────────────── Password reset ─────────────── */

export async function requestPasswordReset(ctx: Ctx, emailInput: unknown) {
  const email = emailSchema.parse(emailInput).toLowerCase();
  const now = ctx.now();
  await enforce(ctx.env.KV, `reset:ip:${ctx.ip}`, RATE.resetPerIpHour, 60 * MIN, now);
  const r = await hit(ctx.env.KV, `reset:email:${email}`, RATE.resetPerEmailHour, 60 * MIN, now);
  if (!r.ok) return; // silently drop: never reveal whether the address exists
  const user = await ctx.db.select().from(users).where(and(eq(users.emailLower, email), isNull(users.deletedAt))).get();
  if (!user) return;
  const token = await createEmailToken(ctx, user.id, "reset", RESET_TOKEN_TTL_MS);
  await sendTemplate(ctx, "reset", user.email, {
    username: user.username,
    link: `${siteUrl(ctx)}/reset-password?token=${encodeURIComponent(token)}`,
  });
}

export async function resetPassword(ctx: Ctx, token: string, passwordInput: unknown) {
  await enforce(ctx.env.KV, `reset-submit:ip:${ctx.ip}`, 10, 15 * MIN, ctx.now());
  const password = passwordSchema.parse(passwordInput);
  const row = await consumeEmailToken(ctx, token, "reset");
  if (!row) throw new AppError("This reset link is invalid, expired or already used.");
  await ctx.db.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, row.userId)).run();
  await destroyUserSessions(ctx, row.userId);
  await runBatch(ctx.db, [auditStmt(ctx, row.userId, "user.password_reset", "user", row.userId)]);
}

/* ─────────────── Account settings ─────────────── */

async function requirePassword(ctx: Ctx, user: User, password: string) {
  await enforce(ctx.env.KV, `reauth:${user.id}`, 10, 15 * MIN, ctx.now());
  if (!(await verifyPassword(password, user.passwordHash))) throw new AppError("Your current password is incorrect.", 401);
}

export async function changePassword(ctx: Ctx, user: User, currentSessionId: string | null, input: unknown) {
  const data = z
    .object({ current: z.string().max(200), password: passwordSchema, confirm: z.string() })
    .refine((d) => d.password === d.confirm, { message: "Passwords do not match.", path: ["confirm"] })
    .parse(input);
  await requirePassword(ctx, user, data.current);
  await ctx.db.update(users).set({ passwordHash: await hashPassword(data.password) }).where(eq(users.id, user.id)).run();
  await destroyUserSessions(ctx, user.id, currentSessionId ?? undefined);
  await runBatch(ctx.db, [auditStmt(ctx, user.id, "user.password_change", "user", user.id)]);
}

export async function requestEmailChange(ctx: Ctx, user: User, input: unknown) {
  const data = z.object({ password: z.string().max(200), email: emailSchema }).parse(input);
  await requirePassword(ctx, user, data.password);
  const lower = data.email.toLowerCase();
  if (lower === user.emailLower) throw new AppError("That is already your email address.");
  const taken = await ctx.db.select({ id: users.id }).from(users).where(eq(users.emailLower, lower)).get();
  if (taken) throw new AppError("An account with that email already exists.", 409);
  const token = await createEmailToken(ctx, user.id, "email_change", VERIFY_TOKEN_TTL_MS, data.email);
  await sendTemplate(ctx, "email_change", data.email, {
    username: user.username,
    link: `${siteUrl(ctx)}/verify-email?change=1&token=${encodeURIComponent(token)}`,
  });
}

export async function confirmEmailChange(ctx: Ctx, token: string) {
  const row = await consumeEmailToken(ctx, token, "email_change");
  if (!row || !row.newEmail) throw new AppError("This confirmation link is invalid or has expired.");
  const lower = row.newEmail.toLowerCase();
  const taken = await ctx.db.select({ id: users.id }).from(users).where(eq(users.emailLower, lower)).get();
  if (taken && taken.id !== row.userId) throw new AppError("That email is now used by another account.", 409);
  const user = await ctx.db.select().from(users).where(eq(users.id, row.userId)).get();
  if (!user) throw new AppError("Account not found.");
  await runBatch(ctx.db, [
    ctx.db
      .update(users)
      .set({
        email: row.newEmail,
        emailLower: lower,
        emailVerifiedAt: ctx.now(),
        groupId: user.groupId === GROUP.UNVERIFIED ? GROUP.MEMBER : user.groupId,
      })
      .where(eq(users.id, row.userId)),
    auditStmt(ctx, row.userId, "user.email_change", "user", row.userId, { from: user.email, to: row.newEmail }),
  ]);
}

/** Self-service deletion: anonymises the account; posts remain, attributed to a deleted user. */
export async function deleteOwnAccount(ctx: Ctx, user: User, input: unknown) {
  const data = z.object({ password: z.string().max(200), confirm: z.literal("DELETE", { message: 'Type "DELETE" to confirm.' }) }).parse(input);
  await requirePassword(ctx, user, data.password);
  if (user.groupId === GROUP.ADMIN) throw new AppError("Administrators cannot delete their own account. Transfer admin rights first.", 403);
  await anonymizeUser(ctx, user.id, user.id);
}

export async function anonymizeUser(ctx: Ctx, userId: number, actorId: number) {
  const now = ctx.now();
  await runBatch(ctx.db, [
    ctx.db
      .update(users)
      .set({
        username: `deleted_${userId}`,
        usernameLower: `deleted_${userId}`,
        email: `deleted+${userId}@invalid.local`,
        emailLower: `deleted+${userId}@invalid.local`,
        passwordHash: `disabled$${randomToken(16)}`,
        avatarKey: null,
        bannerKey: null,
        bio: "",
        signature: "",
        location: "",
        website: "",
        totpSecret: null,
        totpEnabled: false,
        emailDigest: "off",
        deletedAt: now,
      })
      .where(eq(users.id, userId)),
    ctx.db.delete(sessions).where(eq(sessions.userId, userId)),
    ctx.db.delete(emailTokens).where(eq(emailTokens.userId, userId)),
    ctx.db.delete(backupCodes).where(eq(backupCodes.userId, userId)),
    auditStmt(ctx, actorId, "user.delete", "user", userId),
  ]);
}

/* ─────────────── TOTP 2FA management ─────────────── */

export async function beginTotpSetup(ctx: Ctx, user: User, issuer: string) {
  if (user.totpEnabled) throw new AppError("Two-factor authentication is already enabled.");
  const secret = generateTotpSecret();
  await ctx.env.KV.put(`totp-setup:${user.id}`, secret, { expirationTtl: 15 * 60 });
  return { secret, url: otpauthUrl(secret, user.username, issuer) };
}

export async function getPendingTotpSecret(ctx: Ctx, user: User) {
  return (await ctx.env.KV.get(`totp-setup:${user.id}`)) as string | null;
}

export async function confirmTotpSetup(ctx: Ctx, user: User, code: string): Promise<string[]> {
  await enforce(ctx.env.KV, `2fa:${user.id}`, RATE.twoFaPerUser5m, 5 * MIN, ctx.now());
  const secret = await getPendingTotpSecret(ctx, user);
  if (!secret) throw new AppError("Setup expired. Start again.");
  if (!(await verifyTotp(secret, code, ctx.now()))) throw new AppError("That code is not valid. Check your device clock and try again.");
  const codes = generateBackupCodes(10);
  const hashes = await Promise.all(codes.map(hashBackupCode));
  await runBatch(ctx.db, [
    ctx.db.update(users).set({ totpSecret: secret, totpEnabled: true }).where(eq(users.id, user.id)),
    ctx.db.delete(backupCodes).where(eq(backupCodes.userId, user.id)),
    ...hashes.map((codeHash) => ctx.db.insert(backupCodes).values({ userId: user.id, codeHash })),
    auditStmt(ctx, user.id, "user.2fa_enable", "user", user.id),
  ]);
  await ctx.env.KV.delete(`totp-setup:${user.id}`);
  return codes;
}

export async function disableTotp(ctx: Ctx, user: User, input: unknown) {
  const data = z.object({ password: z.string().max(200), code: z.string().max(20) }).parse(input);
  await requirePassword(ctx, user, data.password);
  if (!user.totpSecret || !user.totpEnabled) throw new AppError("Two-factor authentication is not enabled.");
  const ok = (await verifyTotp(user.totpSecret, data.code, ctx.now())) || (await useBackupCode(ctx, user.id, data.code));
  if (!ok) throw new AppError("Invalid authentication code.", 401);
  await runBatch(ctx.db, [
    ctx.db.update(users).set({ totpSecret: null, totpEnabled: false }).where(eq(users.id, user.id)),
    ctx.db.delete(backupCodes).where(eq(backupCodes.userId, user.id)),
    auditStmt(ctx, user.id, "user.2fa_disable", "user", user.id),
  ]);
}

export async function regenerateBackupCodes(ctx: Ctx, user: User, password: string) {
  await requirePassword(ctx, user, password);
  if (!user.totpEnabled) throw new AppError("Two-factor authentication is not enabled.");
  const codes = generateBackupCodes(10);
  const hashes = await Promise.all(codes.map(hashBackupCode));
  await runBatch(ctx.db, [
    ctx.db.delete(backupCodes).where(eq(backupCodes.userId, user.id)),
    ...hashes.map((codeHash) => ctx.db.insert(backupCodes).values({ userId: user.id, codeHash })),
  ]);
  return codes;
}
