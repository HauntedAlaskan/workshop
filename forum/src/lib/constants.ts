/** Well-known system group ids created by the seed script. */
export const GROUP = {
  ADMIN: 1,
  MODERATOR: 2,
  MEMBER: 3,
  BANNED: 4,
  UNVERIFIED: 5,
  GUEST: 6,
} as const;

/** Post/thread status for content escalated to NCMEC: hidden from everyone, staff included. */
export const HELD = "held";

export const REACTIONS = {
  like: "👍",
  love: "❤️",
  haha: "😂",
  wow: "😮",
  sad: "😢",
  thanks: "🙏",
} as const;
export type ReactionKey = keyof typeof REACTIONS;

export const REPORT_REASONS = ["spam", "harassment", "off-topic", "illegal", "nsfw", "other"] as const;

export const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
export const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
export const VERIFY_TOKEN_TTL_MS = 48 * 3600 * 1000;
