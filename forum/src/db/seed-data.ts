/**
 * Default data for a fresh forum. Pure (no imports) so it can be used by `scripts/seed.ts`
 * (run directly by Node) and by the unit tests. Produces idempotent SQL (INSERT OR IGNORE).
 */

type Row = Record<string, string | number | boolean | null>;

function lit(v: string | number | boolean | null): string {
  if (v === null) return "NULL";
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "number") return String(Math.trunc(v));
  return `'${v.replace(/'/g, "''")}'`;
}

function insert(table: string, rows: Row[]): string {
  return rows
    .map((r) => {
      const cols = Object.keys(r);
      return `INSERT OR IGNORE INTO "${table}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map((c) => lit(r[c])).join(", ")});`;
    })
    .join("\n");
}

const ALL_PERMS = {
  can_view_board: true,
  can_post_threads: true,
  can_reply: true,
  can_upload: true,
  can_use_pm: true,
  can_shout: true,
  can_give_rep: true,
  can_transfer_credits: true,
  can_search: true,
  can_view_profiles: true,
  can_react: true,
  can_edit_own_posts: true,
  can_delete_own_posts: true,
  can_use_signature: true,
  is_moderator: false,
  is_admin: false,
  is_banned: false,
  bypass_flood: false,
};
const NO_POSTING = {
  ...ALL_PERMS,
  can_post_threads: false,
  can_reply: false,
  can_upload: false,
  can_use_pm: false,
  can_shout: false,
  can_give_rep: false,
  can_transfer_credits: false,
  can_react: false,
  can_edit_own_posts: false,
  can_delete_own_posts: false,
  can_use_signature: false,
};

export const SEED_GROUPS: Row[] = [
  { id: 1, name: "Administrators", description: "Site administrators", color: "#ef4444", style_bold: true, style_italic: false, user_title: "Administrator", sort_order: 1, is_system: true, ...ALL_PERMS, is_admin: true, is_moderator: true, bypass_flood: true },
  { id: 2, name: "Moderators", description: "Forum staff", color: "#22c55e", style_bold: true, style_italic: false, user_title: "Moderator", sort_order: 2, is_system: true, ...ALL_PERMS, is_moderator: true, bypass_flood: true },
  { id: 3, name: "Members", description: "Registered members", color: "", style_bold: false, style_italic: false, user_title: "", sort_order: 5, is_system: true, ...ALL_PERMS },
  { id: 4, name: "Banned", description: "Banned accounts", color: "#71717a", style_bold: false, style_italic: false, user_title: "Banned", sort_order: 9, is_system: true, ...NO_POSTING, can_search: false, can_view_profiles: false, is_banned: true },
  { id: 5, name: "Unverified", description: "Awaiting email verification", color: "#a1a1aa", style_bold: false, style_italic: true, user_title: "Unverified", sort_order: 8, is_system: true, ...NO_POSTING },
  { id: 6, name: "Guests", description: "Visitors who are not logged in", color: "", style_bold: false, style_italic: false, user_title: "Guest", sort_order: 10, is_system: true, ...NO_POSTING, can_search: true },
  { id: 7, name: "VIP", description: "Supporters who purchased the VIP upgrade", color: "#eab308", style_bold: true, style_italic: false, user_title: "VIP", sort_order: 3, is_system: false, ...ALL_PERMS },
];

export const SEED_RANKS: Row[] = [
  { id: 1, title: "Newbie", min_posts: 0, stars: 1, color: "" },
  { id: 2, title: "Junior Member", min_posts: 10, stars: 2, color: "" },
  { id: 3, title: "Member", min_posts: 50, stars: 3, color: "" },
  { id: 4, title: "Senior Member", min_posts: 150, stars: 4, color: "" },
  { id: 5, title: "Veteran", min_posts: 500, stars: 5, color: "#f97316" },
  { id: 6, title: "Legend", min_posts: 1500, stars: 6, color: "#eab308" },
];

export const SEED_CATEGORIES: Row[] = [
  { id: 1, title: "Community", description: "News and introductions", sort_order: 1 },
  { id: 2, title: "Discussion", description: "Talk about anything", sort_order: 2 },
  { id: 3, title: "Staff", description: "Staff only", sort_order: 3 },
];

export const SEED_FORUMS: Row[] = [
  { id: 1, category_id: 1, parent_id: null, title: "Announcements", description: "Official news from the staff.", icon: "📢", sort_order: 1 },
  { id: 2, category_id: 1, parent_id: null, title: "Introductions", description: "New here? Say hello!", icon: "👋", sort_order: 2 },
  { id: 3, category_id: 2, parent_id: null, title: "General Discussion", description: "Anything goes (within the rules).", icon: "💬", sort_order: 1 },
  { id: 4, category_id: 2, parent_id: 3, title: "Off-Topic", description: "Random chatter.", icon: "🎲", sort_order: 1 },
  { id: 5, category_id: 2, parent_id: null, title: "Help & Support", description: "Questions about the forum.", icon: "🛟", sort_order: 2 },
  { id: 6, category_id: 3, parent_id: null, title: "Staff Lounge", description: "Private staff discussion.", icon: "🔒", sort_order: 1 },
];

const fp = (forum_id: number, group_id: number, view: boolean, read: boolean, thread: boolean, reply: boolean, upload: boolean): Row => ({
  forum_id,
  group_id,
  can_view: view,
  can_read: read,
  can_post_thread: thread,
  can_reply: reply,
  can_upload: upload,
});

export const SEED_FORUM_PERMISSIONS: Row[] = [
  // Announcements: everyone reads, only staff start threads; members may reply.
  ...[3, 5, 6, 7].map((g) => fp(1, g, true, true, false, g === 3 || g === 7, false)),
  // Staff Lounge: hidden from everyone but admins and moderators.
  ...[3, 4, 5, 6, 7].map((g) => fp(6, g, false, false, false, false, false)),
];

export const SEED_PREFIXES: Row[] = [
  { id: 1, name: "Question", color: "#3b82f6", forum_ids: null },
  { id: 2, name: "Solved", color: "#22c55e", forum_ids: "[5]" },
  { id: 3, name: "Guide", color: "#a855f7", forum_ids: null },
];

export const SEED_AWARDS: Row[] = [
  { id: 1, name: "Founding Member", description: "Joined in the first month.", icon: "🏛️", image_key: null },
  { id: 2, name: "Helpful", description: "Consistently helps others.", icon: "🤝", image_key: null },
  { id: 3, name: "Bug Hunter", description: "Reported a real bug.", icon: "🐛", image_key: null },
];

export const SEED_WARNING_LEVELS: Row[] = [
  { id: 1, points: 3, action: "mute", duration_hours: 24 },
  { id: 2, points: 6, action: "temp_ban", duration_hours: 168 },
  { id: 3, points: 10, action: "perm_ban", duration_hours: null },
];

export const SEED_UPGRADES: Row[] = [
  { id: 1, title: "VIP (30 days)", description: "Gold username and the VIP badge for 30 days.", group_id: 7, price: 500, duration_days: 30, is_active: true, sort_order: 1 },
  { id: 2, title: "VIP (lifetime)", description: "Permanent VIP status.", group_id: 7, price: 5000, duration_days: null, is_active: true, sort_order: 2 },
];

export const SEED_WORD_FILTERS: Row[] = [];

export interface SeedAdmin {
  username: string;
  email: string;
  passwordHash: string;
  now: number;
}

export function buildSeedSql(admin?: SeedAdmin): string {
  const parts = [
    insert("groups", SEED_GROUPS),
    insert("ranks", SEED_RANKS),
    insert("categories", SEED_CATEGORIES),
    insert("forums", SEED_FORUMS),
    insert("forum_permissions", SEED_FORUM_PERMISSIONS),
    insert("thread_prefixes", SEED_PREFIXES),
    insert("awards", SEED_AWARDS),
    insert("warning_levels", SEED_WARNING_LEVELS),
    insert("upgrades", SEED_UPGRADES),
  ];
  if (admin) {
    parts.push(
      insert("users", [
        {
          username: admin.username,
          username_lower: admin.username.toLowerCase(),
          email: admin.email,
          email_lower: admin.email.toLowerCase(),
          password_hash: admin.passwordHash,
          email_verified_at: admin.now,
          group_id: 1,
          created_at: admin.now,
          last_active_at: admin.now,
          credits: 1000,
        },
      ]),
    );
  }
  return parts.join("\n") + "\n";
}
