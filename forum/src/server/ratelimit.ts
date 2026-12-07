import { RateLimitError } from "./ctx";

export interface RateLimitResult {
  ok: boolean;
  count: number;
  retryAfter: number;
}

/**
 * Fixed-window counter in KV. KV is eventually consistent, so limits are approximate under
 * heavy concurrency, which is acceptable for abuse prevention. Window TTL is at least 60s (KV minimum).
 */
export async function hit(kv: KVNamespace, key: string, limit: number, windowSec: number, now = Date.now()): Promise<RateLimitResult> {
  const windowMs = windowSec * 1000;
  const bucket = Math.floor(now / windowMs);
  const k = `rl:${key}:${bucket}`;
  const current = Number((await kv.get(k)) ?? 0);
  const retryAfter = Math.max(1, Math.ceil(((bucket + 1) * windowMs - now) / 1000));
  if (current >= limit) return { ok: false, count: current, retryAfter };
  await kv.put(k, String(current + 1), { expirationTtl: Math.max(60, windowSec + 5) });
  return { ok: true, count: current + 1, retryAfter };
}

export async function enforce(kv: KVNamespace, key: string, limit: number, windowSec: number, now = Date.now()) {
  const r = await hit(kv, key, limit, windowSec, now);
  if (!r.ok) throw new RateLimitError(r.retryAfter);
  return r;
}

/** Checks without counting (e.g. login lockout check before verifying the password). */
export async function peek(kv: KVNamespace, key: string, limit: number, windowSec: number, now = Date.now()) {
  const windowMs = windowSec * 1000;
  const bucket = Math.floor(now / windowMs);
  const current = Number((await kv.get(`rl:${key}:${bucket}`)) ?? 0);
  if (current >= limit) throw new RateLimitError(Math.max(1, Math.ceil(((bucket + 1) * windowMs - now) / 1000)));
}

/** Simple cooldown (slow mode / flood control): one action per `seconds`. */
export async function cooldown(kv: KVNamespace, key: string, seconds: number, now = Date.now()) {
  if (seconds <= 0) return;
  const k = `cd:${key}`;
  const last = Number((await kv.get(k)) ?? 0);
  if (last && now - last < seconds * 1000) {
    throw new RateLimitError(Math.ceil((seconds * 1000 - (now - last)) / 1000));
  }
  await kv.put(k, String(now), { expirationTtl: Math.max(60, seconds + 5) });
}
