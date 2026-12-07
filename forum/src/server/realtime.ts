import type { Ctx } from "./ctx";

/** Best-effort push to a user's NotificationHub. Never throws (realtime is an enhancement over persisted data). */
export function pushToUser(ctx: Ctx, userId: number, payload: unknown) {
  const ns = ctx.env.NOTIFY;
  if (!ns) return;
  const p = (async () => {
    const stub = ns.get(ns.idFromName(`user:${userId}`));
    await stub.fetch("https://hub/broadcast", { method: "POST", body: JSON.stringify(payload) });
  })().catch(() => {});
  ctx.waitUntil(p);
}

/** Best-effort broadcast to everyone watching the shoutbox. */
export function broadcastShoutbox(ctx: Ctx, payload: unknown) {
  const ns = ctx.env.SHOUTBOX;
  if (!ns) return;
  const p = (async () => {
    const stub = ns.get(ns.idFromName("global"));
    await stub.fetch("https://hub/broadcast", { method: "POST", body: JSON.stringify(payload) });
  })().catch(() => {});
  ctx.waitUntil(p);
}
