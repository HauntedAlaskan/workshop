import { hmacHex, randomToken, safeEqual } from "@/lib/crypto";

/**
 * Stateless synchronizer tokens: `<issuedAt>.<nonce>.<hmac>` where the HMAC binds the token to the
 * session (or "anon" for logged-out forms). Combined with the Origin check in worker.ts and
 * Next.js' built-in Server Action origin check, this gives layered CSRF protection.
 */
const MAX_AGE_MS = 12 * 3600 * 1000;

export async function issueCsrfToken(secret: string, sessionId: string | null, now = Date.now()) {
  const nonce = randomToken(12);
  const mac = await hmacHex(secret, `csrf:${sessionId ?? "anon"}:${now}:${nonce}`);
  return `${now}.${nonce}.${mac}`;
}

export async function verifyCsrfToken(secret: string, sessionId: string | null, token: unknown, now = Date.now()) {
  if (typeof token !== "string" || token.length > 200) return false;
  const [ts, nonce, mac] = token.split(".");
  const issued = Number(ts);
  if (!nonce || !mac || !Number.isFinite(issued)) return false;
  if (issued > now + 60_000 || now - issued > MAX_AGE_MS) return false;
  const expected = await hmacHex(secret, `csrf:${sessionId ?? "anon"}:${issued}:${nonce}`);
  return safeEqual(expected, mac);
}
