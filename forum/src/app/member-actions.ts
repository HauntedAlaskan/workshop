"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { action, str, userAction, type FormState } from "@/server/action";
import { getSiteSettings } from "@/server/next";
import { AppError } from "@/server/ctx";
import { idSchema } from "@/lib/validation";
import * as rep from "@/server/services/reputation";
import * as credits from "@/server/services/credits";
import * as upgrades from "@/server/services/upgrades";
import * as profile from "@/server/services/profile";

export async function giveRepAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(form, async ({ ctx, viewer }) => {
    const settings = await getSiteSettings();
    const r = await rep.giveReputation(ctx, viewer, settings, {
      toUserId: str(form, "toUserId"),
      value: str(form, "value"),
      comment: str(form, "comment"),
      postId: str(form, "postId") || undefined,
    });
    return { ok: true, message: `You gave ${r.target.username} ${r.value > 0 ? "+1" : "-1"} reputation.` };
  });
}

export async function deleteRepAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await rep.deleteReputation(ctx, viewer, idSchema.parse(str(form, "repId")));
    return { ok: true, message: "Reputation entry removed." };
  });
}

export async function transferCreditsAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(form, async ({ ctx, viewer }) => {
    const settings = await getSiteSettings();
    const r = await credits.transferCredits(ctx, viewer, settings, { to: str(form, "to"), amount: str(form, "amount"), note: str(form, "note") });
    return { ok: true, message: `Sent ${r.amount} credits to ${r.to.username}.` };
  });
}

export async function adjustCreditsAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await credits.adminAdjustCredits(ctx, viewer, idSchema.parse(str(form, "userId")), { amount: str(form, "amount"), note: str(form, "note") });
    return { ok: true, message: "Balance updated." };
  });
}

export async function buyUpgradeAction(_: FormState, form: FormData): Promise<FormState> {
  let redirectUrl: string | null = null;
  const res = await userAction(form, async ({ ctx, viewer }) => {
    const r = await upgrades.purchaseUpgrade(ctx, viewer, idSchema.parse(str(form, "upgradeId")), str(form, "provider") || "credits");
    redirectUrl = r.redirectUrl;
    return { ok: true, message: "Upgrade activated. Enjoy!" };
  });
  if (res?.ok && redirectUrl) redirect(redirectUrl);
  return res;
}

export async function updateProfileAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(form, async ({ ctx, viewer }) => {
    const settings = await getSiteSettings();
    await profile.updateProfile(ctx, viewer, settings, {
      bio: str(form, "bio"),
      signature: str(form, "signature"),
      location: str(form, "location"),
      website: str(form, "website"),
      hideOnline: form.get("hideOnline") === "on",
      allowPms: form.get("allowPms") === "on",
    });
    revalidatePath(`/user/${viewer.user.id}`);
    return { ok: true, message: "Profile saved." };
  });
}

export async function profileImageAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(form, async ({ ctx, viewer }) => {
    const kind = str(form, "kind");
    if (kind !== "avatar" && kind !== "banner") throw new AppError("Unknown image type.");
    const settings = await getSiteSettings();
    const remove = form.get("remove") === "1";
    const file = form.get("file");
    if (!remove && !(file instanceof File && file.size > 0)) throw new AppError("Choose an image to upload.");
    await profile.setProfileImage(ctx, viewer, settings, kind, remove ? null : (file as File));
    return { ok: true, message: remove ? "Image removed." : "Image updated." };
  });
}
