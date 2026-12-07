"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { formObject, str, userAction, type FormState } from "@/server/action";
import * as auth from "@/server/services/auth";
import { sessionCookieName } from "@/server/session";
import { getSiteSettings } from "@/server/next";

export async function changePasswordAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(form, async ({ ctx, viewer }) => {
    await auth.changePassword(ctx, viewer.user, viewer.sessionId, formObject(form, ["current", "password", "confirm"]));
    return { ok: true, message: "Password changed. Other sessions were signed out." };
  });
}

export async function changeEmailAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(
    form,
    async ({ ctx, viewer }) => {
      await auth.requestEmailChange(ctx, viewer.user, formObject(form, ["password", "email"]));
      return { ok: true, message: "Check your new inbox for a confirmation link. Your email changes once you click it." };
    },
    { allowBanned: true },
  );
}

export async function deleteAccountAction(_: FormState, form: FormData): Promise<FormState> {
  const res = await userAction(
    form,
    async ({ ctx, viewer }) => {
      await auth.deleteOwnAccount(ctx, viewer.user, formObject(form, ["password", "confirm"]));
      (await cookies()).delete(sessionCookieName(ctx.env));
    },
    { allowBanned: true },
  );
  if (res?.ok) redirect("/");
  return res;
}

export async function beginTotpAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(
    form,
    async ({ ctx, viewer }) => {
      const s = await getSiteSettings();
      await auth.beginTotpSetup(ctx, viewer.user, s.siteName);
    },
    { allowBanned: true },
  );
}

export async function confirmTotpAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(
    form,
    async ({ ctx, viewer }) => {
      const codes = await auth.confirmTotpSetup(ctx, viewer.user, str(form, "code"));
      return { ok: true, message: "Two-factor authentication is on.", data: { codes } };
    },
    { allowBanned: true },
  );
}

export async function disableTotpAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(
    form,
    async ({ ctx, viewer }) => {
      await auth.disableTotp(ctx, viewer.user, formObject(form, ["password", "code"]));
      return { ok: true, message: "Two-factor authentication is off." };
    },
    { allowBanned: true },
  );
}

export async function regenerateCodesAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(
    form,
    async ({ ctx, viewer }) => {
      const codes = await auth.regenerateBackupCodes(ctx, viewer.user, str(form, "password"));
      return { ok: true, message: "New backup codes generated. Old codes no longer work.", data: { codes } };
    },
    { allowBanned: true },
  );
}
