/**
 * Animated username and title effects, chosen per group in Admin CP > Groups.
 * Each key maps to a `fx-<key>` class in globals.css. Effects marked `usesColor` take their
 * colour from the group colour; the rest have their own palette.
 */
export const EFFECTS = [
  { key: "glow", label: "Glow", usesColor: true },
  { key: "fire", label: "Fire", usesColor: false },
  { key: "rainbow", label: "Rainbow", usesColor: false },
  { key: "gold", label: "Gold shine", usesColor: false },
  { key: "ice", label: "Ice", usesColor: false },
  { key: "sparkle", label: "Sparkle", usesColor: true },
  { key: "neon", label: "Neon flicker", usesColor: true },
  { key: "toxic", label: "Toxic", usesColor: false },
  { key: "blood", label: "Blood", usesColor: false },
  { key: "ghost", label: "Ghost", usesColor: false },
  { key: "glitch", label: "Glitch", usesColor: true },
  { key: "shadow", label: "Shadow", usesColor: false },
] as const;

export type EffectKey = (typeof EFFECTS)[number]["key"];
const KEYS = new Set<string>(EFFECTS.map((e) => e.key));

export function isEffect(v: unknown): v is EffectKey {
  return typeof v === "string" && KEYS.has(v);
}

/** Class names for an effect, or "" for none/unknown. */
export function effectClass(key: string | null | undefined) {
  return isEffect(key) ? `fx fx-${key}` : "";
}
