"use server";

import { redirect } from "next/navigation";
import { str, userAction, type FormState } from "@/server/action";
import { AppError } from "@/server/ctx";
import { getCtx, getForumAccess, getViewer } from "@/server/next";
import { checkCsrf } from "@/server/action";
import * as P from "@/server/services/posts";
import * as F from "@/server/services/forum";
import { verifyTurnstile } from "@/server/turnstile";

function num(form: FormData, key: string) {
  const n = Number(str(form, key));
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function createThreadAction(_: FormState, form: FormData): Promise<FormState> {
  let dest: string | null = null;
  const res = await userAction(form, async ({ ctx, viewer }) => {
    if (!(await verifyTurnstile(ctx, str(form, "cf-turnstile-response")))) throw new AppError("Please complete the human verification challenge.");
    const access = await getForumAccess();
    const r = await P.createThread(ctx, viewer, access, {
      forumId: num(form, "forumId") ?? 0,
      title: str(form, "title"),
      content: str(form, "content"),
      prefixId: num(form, "prefixId"),
      attachmentIds: str(form, "attachmentIds"),
      sticky: form.get("sticky") === "on",
      locked: form.get("locked") === "on",
      announcement: form.get("announcement") === "on",
    });
    dest = r.pending ? `/thread/${r.thread.id}?pending=1` : `/thread/${r.thread.id}`;
  });
  if (dest) redirect(dest);
  return res;
}

export async function replyAction(_: FormState, form: FormData): Promise<FormState> {
  let dest: string | null = null;
  const res = await userAction(form, async ({ ctx, viewer }) => {
    const access = await getForumAccess();
    const r = await P.createReply(ctx, viewer, access, {
      threadId: num(form, "threadId") ?? 0,
      content: str(form, "content"),
      attachmentIds: str(form, "attachmentIds"),
    });
    dest = r.pending ? `/thread/${r.post.threadId}?pending=1` : `/post/${r.post.id}`;
  });
  if (dest) redirect(dest);
  return res;
}

export async function editPostAction(_: FormState, form: FormData): Promise<FormState> {
  let dest: string | null = null;
  const res = await userAction(form, async ({ ctx, viewer }) => {
    const access = await getForumAccess();
    const postId = num(form, "postId") ?? 0;
    await P.editPost(ctx, viewer, access, {
      postId,
      content: str(form, "content"),
      reason: str(form, "reason"),
      title: form.has("title") ? str(form, "title") : undefined,
      prefixId: num(form, "prefixId"),
      attachmentIds: str(form, "attachmentIds"),
      removeAttachmentIds: str(form, "removeAttachmentIds"),
    });
    dest = `/post/${postId}`;
  });
  if (dest) redirect(dest);
  return res;
}

export async function deletePostAction(_: FormState, form: FormData): Promise<FormState> {
  let dest: string | null = null;
  const res = await userAction(form, async ({ ctx, viewer }) => {
    const access = await getForumAccess();
    const r = await P.softDeletePost(ctx, viewer, access, num(form, "postId") ?? 0, str(form, "reason"));
    dest = r.threadDeleted ? `/forum/${r.thread.forumId}` : `/thread/${r.thread.id}`;
  });
  if (dest) redirect(dest);
  return res;
}

export async function subscribeAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(form, async ({ ctx, viewer }) => {
    const access = await getForumAccess();
    await P.subscribe(ctx, viewer, access, num(form, "threadId") ?? 0, str(form, "on") === "1");
  });
}

export async function markForumReadAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(form, async ({ ctx, viewer }) => {
    await F.markForumRead(ctx, viewer.user.id, num(form, "forumId") ?? 0);
  });
}

export async function markAllReadAction(_: FormState, form: FormData): Promise<FormState> {
  return userAction(form, async ({ ctx, viewer }) => {
    await F.markAllRead(ctx, viewer.user.id);
  });
}

/** Called directly from the reaction bar (not a form). */
export async function reactAction(csrf: string, postId: number, reaction: string): Promise<{ ok: boolean; mine?: string | null; error?: string }> {
  try {
    const ctx = await getCtx();
    const viewer = await getViewer();
    await checkCsrf(ctx, viewer, csrf);
    const mine = await P.toggleReaction(ctx, viewer, await getForumAccess(), Number(postId), String(reaction));
    return { ok: true, mine };
  } catch (e) {
    return { ok: false, error: e instanceof AppError ? e.message : "Could not react." };
  }
}
