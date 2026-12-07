import type { Thread } from "@/db/schema";

/** Thread moderation toolbar (lock, sticky, move, merge, split…) — implemented in the moderation phase. */
export function ThreadModTools(_: { csrf: string; thread: Thread }) {
  return null;
}
