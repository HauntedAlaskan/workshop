"use server";

import { redirect } from "next/navigation";
import { action, str, userAction, type FormState } from "@/server/action";
import { getForumAccess } from "@/server/next";
import { AppError } from "@/server/ctx";
import { idSchema } from "@/lib/validation";
import * as Mod from "@/server/services/moderation";
import * as D from "@/server/services/discipline";
import * as R from "@/server/services/reports";
import * as N from "@/server/services/ncmec";

const ids = (form: FormData, key: string) => form.getAll(key).map(Number).filter((n) => Number.isInteger(n) && n > 0);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Bulk thread actions from forum listings and the thread toolbar. */
export async function threadBulkAction(_: FormState, form: FormData): Promise<FormState> {
  let goTo: string | null = null;
  const res = await action(form, async ({ ctx, viewer }) => {
    const access = await getForumAccess();
    const threadIds = ids(form, "threadIds");
    if (!threadIds.length) throw new AppError("Select at least one thread.");
    const op = str(form, "op");
    const reason = str(form, "reason").slice(0, 300);
    switch (op) {
      case "lock":
      case "unlock":
      case "stick":
      case "unstick":
      case "announce":
      case "unannounce":
        return { ok: true, message: `Updated ${plural(await Mod.setThreadFlag(ctx, viewer, access, threadIds, op), "thread")}.` };
      case "move":
        return { ok: true, message: `Moved ${plural(await Mod.moveThreads(ctx, viewer, access, threadIds, idSchema.parse(str(form, "forumId"))), "thread")}.` };
      case "delete":
        return { ok: true, message: `Deleted ${plural(await Mod.softDeleteThreads(ctx, viewer, access, threadIds, reason), "thread")}.` };
      case "restore":
        return { ok: true, message: `Restored ${plural(await Mod.restoreThreads(ctx, viewer, access, threadIds), "thread")}.` };
      case "merge": {
        // From a listing: merge into the oldest selected thread. From a thread: merge the chosen thread into this one.
        const target = Number(str(form, "targetId")) || Math.min(...threadIds);
        const sources = str(form, "targetId") ? ids(form, "sourceIds") : threadIds.filter((t) => t !== target);
        const merged = await Mod.mergeThreads(ctx, viewer, access, target, sources.length ? sources : threadIds.filter((t) => t !== target));
        goTo = `/thread/${merged.id}`;
        return { ok: true, message: "Threads merged." };
      }
      default:
        throw new AppError("Choose an action.");
    }
  });
  if (res?.ok && goTo && form.get("follow") === "1") redirect(goTo);
  return res;
}

export async function threadEditAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    const prefix = Number(str(form, "prefixId")) || null;
    await Mod.setThreadPrefixAndTitle(ctx, viewer, await getForumAccess(), idSchema.parse(str(form, "threadId")), str(form, "title"), prefix);
    return { ok: true, message: "Thread updated." };
  });
}

/** Bulk post actions from the thread page checkboxes and the queues. */
export async function postBulkAction(_: FormState, form: FormData): Promise<FormState> {
  let goTo: string | null = null;
  const res = await action(form, async ({ ctx, viewer }) => {
    const access = await getForumAccess();
    const postIds = ids(form, "postIds");
    if (!postIds.length) throw new AppError("Select at least one post.");
    const op = str(form, "op");
    const reason = str(form, "reason").slice(0, 300);
    switch (op) {
      case "delete":
        return { ok: true, message: `Deleted ${plural(await Mod.softDeletePosts(ctx, viewer, access, postIds, reason), "post")}.` };
      case "restore":
        return { ok: true, message: `Restored ${plural(await Mod.restorePosts(ctx, viewer, access, postIds), "post")}.` };
      case "approve":
        return { ok: true, message: `Approved ${plural(await Mod.approvePosts(ctx, viewer, access, postIds), "post")}.` };
      case "reject":
        return { ok: true, message: `Rejected ${plural(await Mod.rejectPosts(ctx, viewer, access, postIds, reason), "post")}.` };
      case "purge":
        return { ok: true, message: `Permanently removed ${plural(await Mod.purgePosts(ctx, viewer, access, postIds), "post")}.` };
      case "split": {
        const created = await Mod.splitThread(ctx, viewer, access, idSchema.parse(str(form, "threadId")), { title: str(form, "title"), forumId: str(form, "forumId"), postIds });
        goTo = `/thread/${created.id}`;
        return { ok: true, message: "Posts split into a new thread." };
      }
      default:
        throw new AppError("Choose an action.");
    }
  });
  if (res?.ok && goTo) redirect(goTo);
  return res;
}

/* ─────────────── Reports ─────────────── */

export async function createReportAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(
    form,
    async ({ ctx, viewer }) => {
      await R.createReport(ctx, viewer, await getForumAccess(), { type: str(form, "type"), id: str(form, "id"), reason: str(form, "reason"), details: str(form, "details") });
      return { ok: true, message: "Thanks — your report was sent to the moderators." };
    },
    { allowBanned: true },
  );
}

export async function closeReportsAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    const status = str(form, "status") === "dismissed" ? "dismissed" : "resolved";
    const list = ids(form, "reportIds");
    await R.closeReports(ctx, viewer, list, status, str(form, "note"));
    return { ok: true, message: `${status === "resolved" ? "Resolved" : "Dismissed"} ${plural(list.length, "report")}.` };
  });
}

/* ─────────────── Members ─────────────── */

export async function warnAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    const r = await D.warnUser(ctx, viewer, idSchema.parse(str(form, "userId")), {
      points: str(form, "points"),
      reason: str(form, "reason"),
      expiresDays: str(form, "expiresDays") || 30,
      postId: str(form, "postId") || undefined,
    });
    const extra = r.applied ? ` Automatic action: ${r.applied.action.replace("_", " ")}.` : "";
    return { ok: true, message: `Warning issued. Active points: ${r.points}.${extra}` };
  });
}

export async function revokeWarningAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    const pts = await D.revokeWarning(ctx, viewer, idSchema.parse(str(form, "warningId")));
    return { ok: true, message: `Warning revoked. Active points: ${pts}.` };
  });
}

export async function muteAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await D.muteUser(ctx, viewer, idSchema.parse(str(form, "userId")), { hours: str(form, "hours"), reason: str(form, "reason") });
    return { ok: true, message: "Member muted." };
  });
}

export async function unmuteAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await D.unmuteUser(ctx, viewer, idSchema.parse(str(form, "userId")));
    return { ok: true, message: "Mute removed." };
  });
}

export async function banAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await D.banUser(ctx, viewer, idSchema.parse(str(form, "userId")), { reason: str(form, "reason"), hours: str(form, "hours") || 0 });
    return { ok: true, message: "Member banned." };
  });
}

export async function liftBanAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    await D.liftBan(ctx, viewer, idSchema.parse(str(form, "userId")));
    return { ok: true, message: "Ban lifted." };
  });
}

/* ─────────────── Child safety (NCMEC) ─────────────── */

export async function ncmecFlagAction(_: FormState, form: FormData): Promise<FormState> {
  return action(form, async ({ ctx, viewer }) => {
    if (form.get("confirm") !== "on") throw new AppError("Tick the confirmation box to escalate this post.");
    const r = await N.flagPost(ctx, viewer, await getForumAccess(), idSchema.parse(str(form, "postId")), { notes: str(form, "notes"), ban: form.get("ban") === "on" });
    const ban = r.banned ? " The poster has been banned and logged out." : r.banNote ? ` ${r.banNote}` : "";
    return { ok: true, message: `Escalated as case #${r.caseId}. The post is hidden and the admins have been alerted.${ban}` };
  });
}
