"use server";

import { redirect } from "next/navigation";
import { action, str, type FormState } from "@/server/action";
import { getSiteSettings } from "@/server/next";
import { AppError } from "@/server/ctx";
import { idSchema } from "@/lib/validation";
import { listGroups } from "@/server/services/admin-users";
import * as S from "@/server/services/admin-structure";
import * as U from "@/server/services/admin-users";
import * as C from "@/server/services/admin-config";
import { grantAward, revokeAward } from "@/server/services/profile";
import { adminAdjustCredits } from "@/server/services/credits";
import * as N from "@/server/services/ncmec";

const optId = (form: FormData, key = "id") => (str(form, key) ? idSchema.parse(str(form, key)) : null);
const checked = (form: FormData, key: string) => form.get(key) === "on";
const file = (form: FormData, key: string) => {
  const f = form.get(key);
  return f instanceof File && f.size > 0 ? f : null;
};

/* ─────────────── Structure ─────────────── */

export async function saveCategoryAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await S.saveCategory(ctx, viewer, optId(form), { title: str(form, "title"), description: str(form, "description"), sortOrder: str(form, "sortOrder") || 0 });
    return { ok: true, message: "Category saved." };
  });
}

export async function deleteCategoryAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await S.deleteCategory(ctx, viewer, idSchema.parse(str(form, "id")));
    return { ok: true, message: "Category deleted." };
  });
}

export async function saveForumAction(_: FormState, form: FormData): Promise<FormState> {
  let created: number | null = null;
  const res = await action(form, async ({ ctx, viewer }) => {
    const existing = optId(form);
    const id = await S.saveForum(ctx, viewer, existing, {
      title: str(form, "title"),
      description: str(form, "description"),
      icon: str(form, "icon") || "💬",
      categoryId: str(form, "categoryId"),
      parentId: str(form, "parentId") || null,
      sortOrder: str(form, "sortOrder") || 0,
      isClosed: checked(form, "isClosed"),
    });
    if (!existing) created = id;
    return { ok: true, message: "Forum saved." };
  });
  if (res?.ok && created) redirect(`/admin/forums/${created}`);
  return res;
}

export async function deleteForumAction(_: FormState, form: FormData): Promise<FormState> {
  const res = await action(form, async ({ ctx, viewer }) => {
    await S.deleteForum(ctx, viewer, idSchema.parse(str(form, "id")), optId(form, "moveTo"));
  });
  if (res?.ok) redirect("/admin/forums");
  return res;
}

export async function savePermissionsAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    const groupIds = (await listGroups(ctx)).map((g) => g.id);
    await S.saveForumPermissions(ctx, viewer, idSchema.parse(str(form, "forumId")), S.parsePermForm(form, groupIds));
    return { ok: true, message: "Permissions saved." };
  });
}

export async function savePrefixAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await S.savePrefix(ctx, viewer, optId(form), { name: str(form, "name"), color: str(form, "color"), forumIds: form.getAll("forumIds").map(String) });
    return { ok: true, message: "Prefix saved." };
  });
}

export async function deletePrefixAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => void (await S.deletePrefix(ctx, viewer, idSchema.parse(str(form, "id")))));
}

/* ─────────────── Users & groups ─────────────── */

export async function updateUserAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await U.adminUpdateUser(ctx, viewer, idSchema.parse(str(form, "id")), {
      username: str(form, "username"),
      email: str(form, "email"),
      groupId: str(form, "groupId"),
      displayTitle: str(form, "displayTitle"),
      secondaryGroupIds: form.getAll("secondaryGroupIds").map(String),
      emailVerified: checked(form, "emailVerified"),
      bio: str(form, "bio"),
      signature: str(form, "signature"),
    });
    return { ok: true, message: "Member updated." };
  });
}

const USER_OPS = ["resend_verification", "reset_2fa", "logout_all", "remove_avatar", "delete"] as const;

export async function userOpAction(_: FormState, form: FormData): Promise<FormState> {
  const op = str(form, "op") as (typeof USER_OPS)[number];
  const res = await action(form, async ({ ctx, viewer }) => {
    if (!USER_OPS.includes(op)) throw new AppError("Unknown action.");
    await U.adminUserAction(ctx, viewer, idSchema.parse(str(form, "id")), op);
    return { ok: true, message: "Done." };
  });
  if (res?.ok && op === "delete") redirect("/admin/users");
  return res;
}

export async function adjustCreditsAdminAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await adminAdjustCredits(ctx, viewer, idSchema.parse(str(form, "id")), { amount: str(form, "amount"), note: str(form, "note") });
    return { ok: true, message: "Credits updated." };
  });
}

export async function grantAwardAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await grantAward(ctx, viewer, idSchema.parse(str(form, "id")), idSchema.parse(str(form, "awardId")), str(form, "reason"));
    return { ok: true, message: "Award granted." };
  });
}

export async function revokeAwardAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => void (await revokeAward(ctx, viewer, idSchema.parse(str(form, "userAwardId")))));
}

export async function saveGroupAction(_: FormState, form: FormData): Promise<FormState> {
  let created: number | null = null;
  const res = await action(form, async ({ ctx, viewer }) => {
    const existing = optId(form);
    const id = await U.saveGroup(ctx, viewer, existing, U.parseGroupForm(form));
    const badge = file(form, "badge");
    if (badge || checked(form, "removeBadge")) await U.setGroupBadge(ctx, viewer, id, badge);
    if (!existing) created = id;
    return { ok: true, message: "Group saved." };
  });
  if (res?.ok && created) redirect(`/admin/groups/${created}`);
  return res;
}

export async function deleteGroupAction(_: FormState, form: FormData): Promise<FormState> {
  const res = await action(form, async ({ ctx, viewer }) => void (await U.deleteGroup(ctx, viewer, idSchema.parse(str(form, "id")))));
  if (res?.ok) redirect("/admin/groups");
  return res;
}

/* ─────────────── Community config ─────────────── */

export async function saveRankAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await C.saveRank(ctx, viewer, optId(form), { title: str(form, "title"), minPosts: str(form, "minPosts"), stars: str(form, "stars"), color: checked(form, "noColor") ? "" : str(form, "color") });
    return { ok: true, message: "Rank saved." };
  });
}

export async function deleteRankAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => void (await C.deleteRank(ctx, viewer, idSchema.parse(str(form, "id")))));
}

export async function saveAwardAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await C.saveAward(ctx, viewer, optId(form), { name: str(form, "name"), description: str(form, "description"), icon: str(form, "icon") }, file(form, "image"));
    return { ok: true, message: "Award saved." };
  });
}

export async function deleteAwardAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => void (await C.deleteAward(ctx, viewer, idSchema.parse(str(form, "id")))));
}

export async function saveUpgradeAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await C.saveUpgrade(ctx, viewer, optId(form), {
      title: str(form, "title"),
      description: str(form, "description"),
      groupId: str(form, "groupId"),
      price: str(form, "price"),
      durationDays: str(form, "durationDays") || null,
      isActive: checked(form, "isActive"),
      sortOrder: str(form, "sortOrder") || 0,
    });
    return { ok: true, message: "Upgrade saved." };
  });
}

export async function disableUpgradeAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => void (await C.deleteUpgrade(ctx, viewer, idSchema.parse(str(form, "id")))));
}

export async function saveWarningLevelAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await C.saveWarningLevel(ctx, viewer, optId(form), { points: str(form, "points"), action: str(form, "action"), durationHours: str(form, "durationHours") || null });
    return { ok: true, message: "Warning level saved." };
  });
}

export async function deleteWarningLevelAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => void (await C.deleteWarningLevel(ctx, viewer, idSchema.parse(str(form, "id")))));
}

export async function saveWordFilterAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await C.saveWordFilter(ctx, viewer, optId(form), { find: str(form, "find"), replacement: str(form, "replacement") });
    return { ok: true, message: "Filter saved." };
  });
}

export async function deleteWordFilterAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => void (await C.deleteWordFilter(ctx, viewer, idSchema.parse(str(form, "id")))));
}

/* ─────────────── Settings & email ─────────────── */

export async function saveSettingsAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await C.updateSettings(ctx, viewer, C.parseSettingsForm(form));
    return { ok: true, message: "Settings saved. They apply immediately." };
  });
}

export async function saveTemplateAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    const key = str(form, "key");
    const data = { subject: str(form, "subject"), body: str(form, "body") };
    if (str(form, "intent") === "test") {
      const to = await C.sendTestTemplate(ctx, viewer, await getSiteSettings(), key, data);
      return { ok: true, message: `Test email sent to ${to}.` };
    }
    if (str(form, "intent") === "reset") {
      await C.resetTemplate(ctx, viewer, key);
      return { ok: true, message: "Template reset to the default." };
    }
    await C.saveTemplate(ctx, viewer, key, data);
    return { ok: true, message: "Template saved." };
  });
}

/* ─────────────── Child safety (NCMEC) ─────────────── */

export async function ncmecFiledAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await N.markFiled(ctx, viewer, idSchema.parse(str(form, "caseId")), { reportId: str(form, "reportId") });
    return { ok: true, message: "Report number recorded. The evidence will be preserved for one year." };
  });
}

export async function ncmecDeclineAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await N.declineCase(ctx, viewer, idSchema.parse(str(form, "caseId")), { reason: str(form, "reason") });
    return { ok: true, message: "Case declined. The post is now an ordinary deleted post that moderators can review." };
  });
}

export async function ncmecDestroyAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await N.destroyEvidence(ctx, viewer, idSchema.parse(str(form, "caseId")));
    return { ok: true, message: "Preserved material destroyed. The case record is kept." };
  });
}
