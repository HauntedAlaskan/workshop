import { wordFilters } from "@/db/schema";
import type { Ctx } from "../ctx";

type Filters = { find: string; replacement: string }[];
const cache = new WeakMap<object, { at: number; filters: Filters }>();

/** Cached for 60s per isolate and database binding; admin changes call `invalidateWordFilters`. */
export async function loadWordFilters(ctx: Pick<Ctx, "db" | "now" | "env">) {
  const hit = cache.get(ctx.env.DB);
  if (hit && ctx.now() - hit.at < 60_000) return hit.filters;
  const filters = await ctx.db.select({ find: wordFilters.find, replacement: wordFilters.replacement }).from(wordFilters);
  cache.set(ctx.env.DB, { at: ctx.now(), filters });
  return filters;
}

export function invalidateWordFilters(ctx: Pick<Ctx, "env">) {
  cache.delete(ctx.env.DB);
}

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Whole-word, case-insensitive replacement. A trailing or leading `*` in the find term is a
 * wildcard for word characters (e.g. `spam*` matches "spammer"). Patterns are built from escaped
 * literals only, so admins cannot introduce catastrophic regexes.
 */
export function applyWordFilters(text: string, filters: { find: string; replacement: string }[]): string {
  let out = text;
  for (const f of filters) {
    const term = f.find.trim();
    if (!term) continue;
    const starStart = term.startsWith("*");
    const starEnd = term.endsWith("*");
    const core = escapeRegex(term.replace(/^\*|\*$/g, ""));
    if (!core) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}_])${starStart ? "[\\p{L}\\p{N}_]*" : ""}${core}${starEnd ? "[\\p{L}\\p{N}_]*" : ""}(?![\\p{L}\\p{N}_])`, "giu");
    out = out.replace(re, () => f.replacement);
  }
  return out;
}

export async function filterText(ctx: Pick<Ctx, "db" | "now" | "env">, text: string) {
  return applyWordFilters(text, await loadWordFilters(ctx));
}
