import "server-only";
import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { fieldErrors } from "@/lib/validation";
import { AppError, type Ctx } from "./ctx";
import { verifyCsrfToken } from "./csrf";
import { getCtx, getViewer } from "./next";
import type { Viewer } from "./session";

export type FormState = {
  ok?: boolean;
  error?: string;
  message?: string;
  fieldErrors?: Record<string, string>;
  data?: Record<string, unknown>;
} | null;

type Handler<V extends Viewer> = (a: { ctx: Ctx; viewer: V; form: FormData }) => Promise<FormState | void>;
type UserViewer = Viewer & { user: NonNullable<Viewer["user"]> };

export async function checkCsrf(ctx: Ctx, viewer: Viewer, token: unknown) {
  if (!(await verifyCsrfToken(ctx.env.SESSION_SECRET, viewer.sessionId, token, ctx.now()))) {
    throw new AppError("Your session expired or the form is stale. Reload the page and try again.", 403);
  }
}

function toState(e: unknown): FormState {
  unstable_rethrow(e); // let redirect()/notFound() through
  if (e instanceof ZodError) return { error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(e) };
  if (e instanceof AppError) return { error: e.message };
  console.error("Action failed", e);
  return { error: "Something went wrong. Please try again." };
}

/** Wraps a Server Action: verifies the CSRF token and turns errors into form state. */
export async function action(form: FormData, fn: Handler<Viewer>): Promise<FormState> {
  try {
    const ctx = await getCtx();
    const viewer = await getViewer();
    await checkCsrf(ctx, viewer, form.get("_csrf"));
    return (await fn({ ctx, viewer, form })) ?? { ok: true };
  } catch (e) {
    return toState(e);
  }
}

/** Like `action` but requires a logged-in, non-banned user. */
export async function userAction(form: FormData, fn: Handler<UserViewer>, opts: { allowBanned?: boolean } = {}): Promise<FormState> {
  return action(form, async ({ ctx, viewer, form }) => {
    if (!viewer.user) throw new AppError("You need to be logged in.", 401);
    if (viewer.perms.isBanned && !opts.allowBanned) throw new AppError("Your account is banned.", 403);
    return fn({ ctx, viewer: viewer as UserViewer, form });
  });
}

export function str(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
}

export function formObject(form: FormData, keys: string[]): Record<string, string> {
  return Object.fromEntries(keys.map((k) => [k, str(form, k)]));
}
