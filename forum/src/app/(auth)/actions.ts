"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppError } from "@/server/ctx";
import { action, formObject, str, userAction, type FormState } from "@/server/action";
import * as auth from "@/server/services/auth";
import { createSession, destroySession, sessionCookieName, sessionCookieOptions } from "@/server/session";
import { verifyTurnstile } from "@/server/turnstile";
import { getCtx, getSessionToken } from "@/server/next";
import { SESSION_TTL_MS } from "@/lib/constants";

function safeNext(n: string | null | undefined) {
  return n && n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : "/";
}

async function setSessionCookie(token: string, maxAgeSec: number) {
  const ctx = await getCtx();
  (await cookies()).set(sessionCookieName(ctx.env), token, sessionCookieOptions(ctx.env, maxAgeSec));
}

async function requireHuman(form: FormData) {
  const ctx = await getCtx();
  if (!(await verifyTurnstile(ctx, str(form, "cf-turnstile-response")))) {
    throw new AppError("Please complete the human verification challenge.");
  }
}

export async function registerAction(_: FormState, form: FormData): Promise<FormState> {
  const res = await action(form, async ({ ctx }) => {
    await requireHuman(form);
    const user = await auth.register(ctx, formObject(form, ["username", "email", "password", "confirm"]));
    const token = await createSession(ctx, user.id);
    await setSessionCookie(token, SESSION_TTL_MS / 1000);
    return { ok: true };
  });
  if (res?.ok) redirect("/welcome");
  return res;
}

export async function loginAction(_: FormState, form: FormData): Promise<FormState> {
  let dest: string | null = null;
  const res = await action(form, async ({ ctx }) => {
    await requireHuman(form);
    const r = await auth.login(ctx, formObject(form, ["identifier", "password"]));
    if (r.mfaRequired) {
      await setSessionCookie(r.token, 10 * 60);
      dest = `/login/2fa?next=${encodeURIComponent(safeNext(str(form, "next")))}`;
    } else {
      await setSessionCookie(r.token, SESSION_TTL_MS / 1000);
      dest = safeNext(str(form, "next"));
    }
  });
  if (dest) redirect(dest);
  return res;
}

export async function twoFactorAction(_: FormState, form: FormData): Promise<FormState> {
  let dest: string | null = null;
  const res = await action(form, async ({ ctx }) => {
    const token = await getSessionToken();
    if (!token) throw new AppError("Your login has expired. Please sign in again.", 401);
    const r = await auth.completeTwoFactor(ctx, token, str(form, "code"));
    await setSessionCookie(r.token, SESSION_TTL_MS / 1000);
    dest = safeNext(str(form, "next"));
  });
  if (dest) redirect(dest);
  return res;
}

export async function logoutAction(_: FormState, form: FormData): Promise<FormState> {
  const res = await action(form, async ({ ctx }) => {
    const token = await getSessionToken();
    if (token) await destroySession(ctx, token);
    (await cookies()).delete(sessionCookieName(ctx.env));
  });
  if (res?.ok) redirect("/");
  return res;
}

export async function forgotPasswordAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx }) => {
    await requireHuman(form);
    await auth.requestPasswordReset(ctx, str(form, "email"));
    return { ok: true, message: "If an account exists for that email, a reset link has been sent. It expires in 30 minutes." };
  });
}

export async function resetPasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const res = await action(form, async ({ ctx }) => {
    await requireHuman(form);
    if (str(form, "password") !== str(form, "confirm")) return { error: "Passwords do not match.", fieldErrors: { confirm: "Passwords do not match." } };
    await auth.resetPassword(ctx, str(form, "token"), str(form, "password"));
  });
  if (res?.ok) redirect("/login?reset=1");
  return res;
}

export async function resendVerificationAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(
    form,
    async ({ ctx, viewer }) => {
      await auth.resendVerification(ctx, viewer.user);
      return { ok: true, message: "Verification email sent." };
    },
    { allowBanned: true },
  );
}
