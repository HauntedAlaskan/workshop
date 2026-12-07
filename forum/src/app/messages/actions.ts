"use server";

import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { users } from "@/db/schema";
import { str, userAction, type FormState } from "@/server/action";
import { getSiteSettings } from "@/server/next";
import { idSchema } from "@/lib/validation";
import * as M from "@/server/services/messages";
import { deleteReadNotifications, markNotificationsRead } from "@/server/services/notify";

export async function newConversationAction(_: FormState, form: FormData): Promise<FormState> {
  let id = 0;
  const res = await userAction(form, async ({ ctx, viewer }) => {
    id = await M.startConversation(ctx, viewer, await getSiteSettings(), { to: str(form, "to"), subject: str(form, "subject"), content: str(form, "content") });
  });
  if (res?.ok && id) redirect(`/messages/${id}`);
  return res;
}

export async function replyMessageAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(form, async ({ ctx, viewer }) => {
    await M.replyToConversation(ctx, viewer, await getSiteSettings(), idSchema.parse(str(form, "conversationId")), str(form, "content"));
    return { ok: true };
  });
}

export async function leaveConversationsAction(_: FormState, form: FormData): Promise<FormState> {
  const res = await userAction(
    form,
    async ({ ctx, viewer }) => {
      const ids = form.getAll("ids").map((v) => Number(v));
      await M.leaveConversations(ctx, viewer, ids);
      return { ok: true, message: `Deleted ${ids.length} conversation${ids.length === 1 ? "" : "s"}.` };
    },
    { allowBanned: true },
  );
  if (res?.ok && form.get("redirect") === "1") redirect("/messages");
  return res;
}

export async function markAllMessagesReadAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(form, async ({ ctx, viewer }) => void (await M.markAllConversationsRead(ctx, viewer.user.id)), { allowBanned: true });
}

export async function blockUserAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(
    form,
    async ({ ctx, viewer }) => {
      const t = await M.blockUser(ctx, viewer, str(form, "username"));
      return { ok: true, message: `${t.username} is blocked. They can no longer message or notify you.` };
    },
    { allowBanned: true },
  );
}

export async function unblockUserAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(form, async ({ ctx, viewer }) => void (await M.unblockUser(ctx, viewer, idSchema.parse(str(form, "userId")))), { allowBanned: true });
}

export async function markNotificationsReadAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(
    form,
    async ({ ctx, viewer }) => {
      const ids = form.getAll("ids").map(Number).filter((n) => Number.isInteger(n) && n > 0);
      await markNotificationsRead(ctx, viewer.user.id, ids.length ? ids : undefined);
    },
    { allowBanned: true },
  );
}

export async function deleteReadNotificationsAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(form, async ({ ctx, viewer }) => void (await deleteReadNotifications(ctx, viewer.user.id)), { allowBanned: true });
}

const notifSettingsSchema = z.object({
  emailDigest: z.enum(["off", "daily", "weekly"]),
  emailOnPm: z.boolean(),
});

export async function notificationSettingsAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(
    form,
    async ({ ctx, viewer }) => {
      const data = notifSettingsSchema.parse({ emailDigest: str(form, "emailDigest"), emailOnPm: form.get("emailOnPm") === "on" });
      // Start the digest window now so the first digest only covers new activity.
      const lastDigestAt = data.emailDigest !== "off" && viewer.user.emailDigest === "off" ? ctx.now() : viewer.user.lastDigestAt;
      await ctx.db.update(users).set({ ...data, lastDigestAt }).where(eq(users.id, viewer.user.id)).run();
      return { ok: true, message: "Notification settings saved." };
    },
    { allowBanned: true },
  );
}
