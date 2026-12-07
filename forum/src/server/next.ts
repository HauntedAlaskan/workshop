import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { makeDb } from "@/db";
import type { Ctx } from "./ctx";
import { issueCsrfToken } from "./csrf";
import { forumAccessFor, loadAllGroups, loadViewer, sessionCookieName, type Viewer } from "./session";
import { getSettings } from "./settings";
import { touchUser } from "./services/activity";

/** Per-request service context built from the Cloudflare bindings. */
export const getCtx = cache(async (): Promise<Ctx> => {
  const { env, ctx } = await getCloudflareContext({ async: true });
  const h = await headers();
  const ip = h.get("cf-connecting-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "127.0.0.1";
  return {
    env,
    db: makeDb(env.DB),
    now: () => Date.now(),
    ip,
    userAgent: h.get("user-agent") ?? "",
    waitUntil: (p) => ctx.waitUntil(p),
    fetch: (...args) => fetch(...args),
  };
});

export const getSessionToken = cache(async () => {
  const ctx = await getCtx();
  return (await cookies()).get(sessionCookieName(ctx.env))?.value ?? null;
});

/** The current viewer (guest or user), resolved once per request. Also records activity. */
export const getViewer = cache(async (): Promise<Viewer> => {
  const ctx = await getCtx();
  const viewer = await loadViewer(ctx, await getSessionToken());
  if (viewer.user) ctx.waitUntil(touchUser(ctx, viewer.user).catch(() => {}));
  return viewer;
});

export const getSiteSettings = cache(async () => getSettings(await getCtx()));

export const getForumAccess = cache(async () => forumAccessFor(await getCtx(), await getViewer()));

export const getCsrfToken = cache(async () => {
  const ctx = await getCtx();
  const v = await getViewer();
  return issueCsrfToken(ctx.env.SESSION_SECRET, v.sessionId, ctx.now());
});

export const getNonce = cache(async () => (await headers()).get("x-nonce") ?? undefined);

/** Redirects guests to login; returns a viewer whose `user` is non-null. */
export async function requireUser(next?: string): Promise<Viewer & { user: NonNullable<Viewer["user"]> }> {
  const v = await getViewer();
  if (!v.user) redirect(`/login${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  return v as Viewer & { user: NonNullable<Viewer["user"]> };
}

export async function requireStaff() {
  const v = await requireUser();
  if (!v.perms.isModerator && !v.perms.isAdmin) redirect("/");
  return v;
}

export async function requireAdmin() {
  const v = await requireUser();
  if (!v.perms.isAdmin) redirect("/");
  return v;
}

export const getGroupMap = cache(async () => new Map((await loadAllGroups(await getCtx())).map((g) => [g.id, g])));
