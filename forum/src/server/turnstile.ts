import { isDev, type Ctx } from "./ctx";

/**
 * Verifies a Turnstile token server-side. In development/test with no secret configured,
 * verification is skipped; in production a missing secret fails closed.
 */
export async function verifyTurnstile(ctx: Ctx, token: string | null | undefined): Promise<boolean> {
  const secret = ctx.env.TURNSTILE_SECRET_KEY;
  if (!secret) return isDev(ctx.env);
  if (!token || token.length > 2048) return false;
  const body = new FormData();
  body.append("secret", secret);
  body.append("response", token);
  if (ctx.ip) body.append("remoteip", ctx.ip);
  try {
    const res = await ctx.fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    const json = (await res.json()) as { success?: boolean };
    return json.success === true;
  } catch {
    return false;
  }
}

export function turnstileEnabled(env: CloudflareEnv) {
  return Boolean(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY);
}
