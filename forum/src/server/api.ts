import "server-only";
import { ZodError } from "zod";
import { AppError, RateLimitError } from "./ctx";
import { checkCsrf } from "./action";
import { getCtx, getViewer } from "./next";

/** JSON error response for route handlers. */
export function apiError(e: unknown): Response {
  if (e instanceof ZodError) return Response.json({ error: e.issues[0]?.message ?? "Invalid input." }, { status: 400 });
  if (e instanceof RateLimitError) return Response.json({ error: e.message }, { status: 429, headers: { "Retry-After": String(e.retryAfter) } });
  if (e instanceof AppError) return Response.json({ error: e.message }, { status: e.status });
  console.error("API error", e);
  return Response.json({ error: "Something went wrong." }, { status: 500 });
}

/** Context + viewer for a state-changing route handler, with the CSRF header verified. */
export async function apiContext(req: Request) {
  const ctx = await getCtx();
  const viewer = await getViewer();
  await checkCsrf(ctx, viewer, req.headers.get("x-csrf-token"));
  return { ctx, viewer };
}
