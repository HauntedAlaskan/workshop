import { sql } from "drizzle-orm";
import {
  sqliteTable,
  integer,
  text,
  index,
  uniqueIndex,
  primaryKey,
  check,
} from "drizzle-orm/sqlite-core";

// All timestamps are unix epoch milliseconds stored as INTEGER.
const ts = (name: string) => integer(name);
const bool = (name: string) => integer(name, { mode: "boolean" });

/* ───────────────────────────── Groups & users ───────────────────────────── */

export const groups = sqliteTable("groups", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  color: text("color").notNull().default(""), // #rrggbb or ""
  styleBold: bool("style_bold").notNull().default(false),
  styleItalic: bool("style_italic").notNull().default(false),
  badgeKey: text("badge_key"), // R2 key of badge image
  userTitle: text("user_title").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
  isSystem: bool("is_system").notNull().default(false),
  // Global permissions
  canViewBoard: bool("can_view_board").notNull().default(true),
  canPostThreads: bool("can_post_threads").notNull().default(true),
  canReply: bool("can_reply").notNull().default(true),
  canUpload: bool("can_upload").notNull().default(true),
  canUsePm: bool("can_use_pm").notNull().default(true),
  canShout: bool("can_shout").notNull().default(true),
  canGiveRep: bool("can_give_rep").notNull().default(true),
  canTransferCredits: bool("can_transfer_credits").notNull().default(true),
  canSearch: bool("can_search").notNull().default(true),
  canViewProfiles: bool("can_view_profiles").notNull().default(true),
  canReact: bool("can_react").notNull().default(true),
  canEditOwnPosts: bool("can_edit_own_posts").notNull().default(true),
  canDeleteOwnPosts: bool("can_delete_own_posts").notNull().default(true),
  canUseSignature: bool("can_use_signature").notNull().default(true),
  isModerator: bool("is_moderator").notNull().default(false),
  isAdmin: bool("is_admin").notNull().default(false),
  isBanned: bool("is_banned").notNull().default(false),
  bypassFlood: bool("bypass_flood").notNull().default(false),
});

export const users = sqliteTable(
  "users",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    username: text("username").notNull(),
    usernameLower: text("username_lower").notNull(),
    email: text("email").notNull(),
    emailLower: text("email_lower").notNull(),
    passwordHash: text("password_hash").notNull(), // pbkdf2$sha256$iterations$salt$hash
    emailVerifiedAt: ts("email_verified_at"),
    groupId: integer("group_id").notNull().references(() => groups.id),
    displayTitle: text("display_title").notNull().default(""),
    avatarKey: text("avatar_key"),
    bannerKey: text("banner_key"),
    bio: text("bio").notNull().default(""),
    signature: text("signature").notNull().default(""),
    location: text("location").notNull().default(""),
    website: text("website").notNull().default(""),
    theme: text("theme").notNull().default("dark"),
    postCount: integer("post_count").notNull().default(0),
    threadCount: integer("thread_count").notNull().default(0),
    approvedPostCount: integer("approved_post_count").notNull().default(0),
    reputation: integer("reputation").notNull().default(0),
    credits: integer("credits").notNull().default(0),
    warningPoints: integer("warning_points").notNull().default(0),
    mutedUntil: ts("muted_until"),
    totpSecret: text("totp_secret"),
    totpEnabled: bool("totp_enabled").notNull().default(false),
    emailDigest: text("email_digest").notNull().default("off"), // off | daily | weekly
    lastDigestAt: ts("last_digest_at"),
    allowPms: bool("allow_pms").notNull().default(true),
    emailOnPm: bool("email_on_pm").notNull().default(false),
    hideOnline: bool("hide_online").notNull().default(false),
    markAllReadAt: ts("mark_all_read_at"),
    lastVisitAt: ts("last_visit_at"), // start of the previous visit (for "new posts")
    lastActiveAt: ts("last_active_at"),
    lastDailyCreditDay: text("last_daily_credit_day"),
    registerIp: text("register_ip"),
    createdAt: ts("created_at").notNull(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [
    uniqueIndex("users_username_lower_idx").on(t.usernameLower),
    uniqueIndex("users_email_lower_idx").on(t.emailLower),
    index("users_group_idx").on(t.groupId),
    index("users_active_idx").on(t.lastActiveAt),
    index("users_posts_idx").on(t.postCount),
    index("users_rep_idx").on(t.reputation),
    check("users_credits_nonneg", sql`${t.credits} >= 0`),
  ],
);

export const userSecondaryGroups = sqliteTable(
  "user_secondary_groups",
  {
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    groupId: integer("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
    expiresAt: ts("expires_at"),
    source: text("source").notNull().default("admin"), // admin | upgrade
  },
  (t) => [primaryKey({ columns: [t.userId, t.groupId] })],
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(), // HMAC-SHA256(token)
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    mfaPending: bool("mfa_pending").notNull().default(false),
    createdAt: ts("created_at").notNull(),
    expiresAt: ts("expires_at").notNull(),
    lastSeenAt: ts("last_seen_at").notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (t) => [index("sessions_user_idx").on(t.userId), index("sessions_exp_idx").on(t.expiresAt)],
);

export const emailTokens = sqliteTable(
  "email_tokens",
  {
    id: text("id").primaryKey(), // SHA-256 of token
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // verify | reset | email_change
    newEmail: text("new_email"),
    createdAt: ts("created_at").notNull(),
    expiresAt: ts("expires_at").notNull(),
    usedAt: ts("used_at"),
  },
  (t) => [index("email_tokens_user_idx").on(t.userId, t.type)],
);

export const backupCodes = sqliteTable(
  "backup_codes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: ts("used_at"),
  },
  (t) => [index("backup_codes_user_idx").on(t.userId)],
);

export const ipLogs = sqliteTable(
  "ip_logs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }),
    ip: text("ip").notNull(),
    action: text("action").notNull(), // register | login | post | ...
    createdAt: ts("created_at").notNull(),
  },
  (t) => [index("ip_logs_user_idx").on(t.userId), index("ip_logs_ip_idx").on(t.ip)],
);

export const ranks = sqliteTable("ranks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  minPosts: integer("min_posts").notNull(),
  stars: integer("stars").notNull().default(1),
  color: text("color").notNull().default(""),
});

/* ───────────────────────────── Forum structure ───────────────────────────── */

export const categories = sqliteTable("categories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const forums = sqliteTable(
  "forums",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    categoryId: integer("category_id").notNull().references(() => categories.id, { onDelete: "cascade" }),
    parentId: integer("parent_id"),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    icon: text("icon").notNull().default("💬"),
    sortOrder: integer("sort_order").notNull().default(0),
    isClosed: bool("is_closed").notNull().default(false),
    threadCount: integer("thread_count").notNull().default(0),
    postCount: integer("post_count").notNull().default(0),
    lastPostId: integer("last_post_id"),
    lastPostAt: ts("last_post_at"),
    lastPostUserId: integer("last_post_user_id"),
    lastThreadId: integer("last_thread_id"),
    lastThreadTitle: text("last_thread_title"),
  },
  (t) => [index("forums_cat_idx").on(t.categoryId), index("forums_parent_idx").on(t.parentId)],
);

export const forumPermissions = sqliteTable(
  "forum_permissions",
  {
    forumId: integer("forum_id").notNull().references(() => forums.id, { onDelete: "cascade" }),
    groupId: integer("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
    canView: bool("can_view").notNull(),
    canRead: bool("can_read").notNull(),
    canPostThread: bool("can_post_thread").notNull(),
    canReply: bool("can_reply").notNull(),
    canUpload: bool("can_upload").notNull(),
  },
  (t) => [primaryKey({ columns: [t.forumId, t.groupId] })],
);

export const threadPrefixes = sqliteTable("thread_prefixes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  color: text("color").notNull().default("#64748b"),
  forumIds: text("forum_ids"), // JSON array of forum ids, null = all forums
});

export const threads = sqliteTable(
  "threads",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    forumId: integer("forum_id").notNull().references(() => forums.id, { onDelete: "cascade" }),
    userId: integer("user_id").notNull(),
    title: text("title").notNull(),
    prefixId: integer("prefix_id"),
    isSticky: bool("is_sticky").notNull().default(false),
    isLocked: bool("is_locked").notNull().default(false),
    isAnnouncement: bool("is_announcement").notNull().default(false),
    status: text("status").notNull().default("visible"), // visible | pending | deleted
    replyCount: integer("reply_count").notNull().default(0),
    viewCount: integer("view_count").notNull().default(0),
    firstPostId: integer("first_post_id"),
    lastPostId: integer("last_post_id"),
    lastPostAt: ts("last_post_at").notNull(),
    lastPostUserId: integer("last_post_user_id"),
    createdAt: ts("created_at").notNull(),
    deletedAt: ts("deleted_at"),
    deletedBy: integer("deleted_by"),
  },
  (t) => [
    index("threads_forum_idx").on(t.forumId, t.status, t.isSticky, t.lastPostAt),
    index("threads_user_idx").on(t.userId),
    index("threads_last_idx").on(t.lastPostAt),
    index("threads_announce_idx").on(t.isAnnouncement),
  ],
);

export const posts = sqliteTable(
  "posts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    threadId: integer("thread_id").notNull().references(() => threads.id, { onDelete: "cascade" }),
    forumId: integer("forum_id").notNull(),
    userId: integer("user_id").notNull(),
    content: text("content").notNull(),
    status: text("status").notNull().default("visible"), // visible | pending | deleted
    likeCount: integer("like_count").notNull().default(0),
    createdAt: ts("created_at").notNull(),
    editedAt: ts("edited_at"),
    editedBy: integer("edited_by"),
    editCount: integer("edit_count").notNull().default(0),
    ip: text("ip"),
    deletedAt: ts("deleted_at"),
    deletedBy: integer("deleted_by"),
  },
  (t) => [
    index("posts_thread_idx").on(t.threadId, t.status, t.createdAt),
    index("posts_user_idx").on(t.userId, t.createdAt),
    index("posts_forum_idx").on(t.forumId),
    index("posts_status_idx").on(t.status),
    index("posts_created_idx").on(t.createdAt),
  ],
);

export const postEdits = sqliteTable(
  "post_edits",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    postId: integer("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
    userId: integer("user_id").notNull(),
    oldContent: text("old_content").notNull(),
    reason: text("reason").notNull().default(""),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [index("post_edits_post_idx").on(t.postId)],
);

export const postReactions = sqliteTable(
  "post_reactions",
  {
    postId: integer("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    reaction: text("reaction").notNull(),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.postId, t.userId] }), index("post_reactions_user_idx").on(t.userId)],
);

export const attachments = sqliteTable(
  "attachments",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    postId: integer("post_id").references(() => posts.id, { onDelete: "cascade" }),
    userId: integer("user_id").notNull(),
    r2Key: text("r2_key").notNull(),
    filename: text("filename").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    downloads: integer("downloads").notNull().default(0),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [index("attachments_post_idx").on(t.postId), index("attachments_user_idx").on(t.userId)],
);

export const threadReads = sqliteTable(
  "thread_reads",
  {
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    threadId: integer("thread_id").notNull().references(() => threads.id, { onDelete: "cascade" }),
    readAt: ts("read_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.threadId] })],
);

export const forumReads = sqliteTable(
  "forum_reads",
  {
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    forumId: integer("forum_id").notNull().references(() => forums.id, { onDelete: "cascade" }),
    readAt: ts("read_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.forumId] })],
);

export const threadSubscriptions = sqliteTable(
  "thread_subscriptions",
  {
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    threadId: integer("thread_id").notNull().references(() => threads.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.threadId] }), index("subs_thread_idx").on(t.threadId)],
);

/* ───────────────────────────── Community ───────────────────────────── */

export const reputation = sqliteTable(
  "reputation",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    fromUserId: integer("from_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    toUserId: integer("to_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    postId: integer("post_id"),
    value: integer("value").notNull(),
    comment: text("comment").notNull(),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [
    index("rep_to_idx").on(t.toUserId, t.createdAt),
    index("rep_pair_idx").on(t.fromUserId, t.toUserId, t.createdAt),
  ],
);

export const creditLog = sqliteTable(
  "credit_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
    type: text("type").notNull(), // post | thread | daily | transfer_in | transfer_out | admin | upgrade
    relatedUserId: integer("related_user_id"),
    note: text("note").notNull().default(""),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [index("credit_log_user_idx").on(t.userId, t.createdAt)],
);

export const upgrades = sqliteTable("upgrades", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  groupId: integer("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  price: integer("price").notNull(),
  durationDays: integer("duration_days"), // null = permanent
  isActive: bool("is_active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const upgradePurchases = sqliteTable(
  "upgrade_purchases",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    upgradeId: integer("upgrade_id").notNull().references(() => upgrades.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    price: integer("price").notNull(),
    externalRef: text("external_ref"),
    createdAt: ts("created_at").notNull(),
    expiresAt: ts("expires_at"),
  },
  (t) => [index("upgrade_purchases_user_idx").on(t.userId)],
);

export const awards = sqliteTable("awards", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  icon: text("icon").notNull().default("🏅"), // emoji, used when no image
  imageKey: text("image_key"),
});

export const userAwards = sqliteTable(
  "user_awards",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    awardId: integer("award_id").notNull().references(() => awards.id, { onDelete: "cascade" }),
    reason: text("reason").notNull().default(""),
    grantedBy: integer("granted_by"),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [index("user_awards_user_idx").on(t.userId)],
);

/* ───────────────────────────── Messaging & notifications ───────────────────────────── */

export const conversations = sqliteTable("conversations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  subject: text("subject").notNull(),
  createdBy: integer("created_by").notNull(),
  createdAt: ts("created_at").notNull(),
  lastMessageAt: ts("last_message_at").notNull(),
});

export const conversationParticipants = sqliteTable(
  "conversation_participants",
  {
    conversationId: integer("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    lastReadAt: ts("last_read_at"),
    deletedAt: ts("deleted_at"), // hidden from this participant's folders
  },
  (t) => [primaryKey({ columns: [t.conversationId, t.userId] }), index("conv_part_user_idx").on(t.userId)],
);

export const messages = sqliteTable(
  "messages",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    conversationId: integer("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
    userId: integer("user_id").notNull(),
    content: text("content").notNull(),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [index("messages_conv_idx").on(t.conversationId, t.createdAt), index("messages_user_idx").on(t.userId)],
);

export const userBlocks = sqliteTable(
  "user_blocks",
  {
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    blockedUserId: integer("blocked_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.blockedUserId] })],
);

export const notifications = sqliteTable(
  "notifications",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // reply | quote | mention | rep | pm | like | warning | award
    actorId: integer("actor_id"),
    threadId: integer("thread_id"),
    postId: integer("post_id"),
    conversationId: integer("conversation_id"),
    text: text("text").notNull(),
    isRead: bool("is_read").notNull().default(false),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.isRead, t.createdAt)],
);

export const shouts = sqliteTable(
  "shouts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    createdAt: ts("created_at").notNull(),
    deletedAt: ts("deleted_at"),
    deletedBy: integer("deleted_by"),
  },
  (t) => [index("shouts_created_idx").on(t.createdAt)],
);

export const presence = sqliteTable(
  "presence",
  {
    key: text("key").primaryKey(), // u:<id> or g:<hash>
    userId: integer("user_id"),
    location: text("location").notNull().default(""),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [index("presence_updated_idx").on(t.updatedAt), index("presence_location_idx").on(t.location)],
);

/* ───────────────────────────── Moderation ───────────────────────────── */

export const reports = sqliteTable(
  "reports",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    reporterId: integer("reporter_id").notNull(),
    targetType: text("target_type").notNull(), // post | user | pm
    targetId: integer("target_id").notNull(),
    reason: text("reason").notNull(),
    details: text("details").notNull().default(""),
    status: text("status").notNull().default("open"), // open | resolved | dismissed
    handledBy: integer("handled_by"),
    handledAt: ts("handled_at"),
    resolutionNote: text("resolution_note").notNull().default(""),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [index("reports_status_idx").on(t.status, t.createdAt)],
);

export const warnings = sqliteTable(
  "warnings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    issuedBy: integer("issued_by").notNull(),
    points: integer("points").notNull(),
    reason: text("reason").notNull(),
    postId: integer("post_id"),
    createdAt: ts("created_at").notNull(),
    expiresAt: ts("expires_at"),
    revokedAt: ts("revoked_at"),
    revokedBy: integer("revoked_by"),
  },
  (t) => [index("warnings_user_idx").on(t.userId)],
);

export const warningLevels = sqliteTable("warning_levels", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  points: integer("points").notNull(),
  action: text("action").notNull(), // mute | temp_ban | perm_ban
  durationHours: integer("duration_hours"),
});

export const bans = sqliteTable(
  "bans",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    bannedBy: integer("banned_by"),
    previousGroupId: integer("previous_group_id").notNull(),
    createdAt: ts("created_at").notNull(),
    expiresAt: ts("expires_at"),
    liftedAt: ts("lifted_at"),
    liftedBy: integer("lifted_by"),
  },
  (t) => [index("bans_user_idx").on(t.userId)],
);

/**
 * Child-safety escalations. A moderator flags a post as apparent child sexual abuse material:
 * the post is put on hold (hidden from everyone, staff included), its files are moved to a
 * preserved R2 prefix, and a snapshot of what the CyberTipline asks for is kept here until an
 * admin files the report with NCMEC and records the CyberTip report number.
 */
export const ncmecCases = sqliteTable(
  "ncmec_cases",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    postId: integer("post_id").notNull(), // no FK: the case must outlive the post
    threadId: integer("thread_id").notNull(),
    subjectUserId: integer("subject_user_id").notNull(),
    flaggedBy: integer("flagged_by").notNull(),
    flaggedAt: ts("flagged_at").notNull(),
    modNotes: text("mod_notes").notNull().default(""),
    status: text("status").notNull().default("pending"), // pending | filed | declined | destroyed
    banApplied: bool("ban_applied").notNull().default(false),
    previousPostStatus: text("previous_post_status").notNull(),
    previousThreadStatus: text("previous_thread_status"), // set when the whole thread was held
    evidence: text("evidence").notNull(), // JSON snapshot, see services/ncmec.ts
    cybertipReportId: text("cybertip_report_id"),
    filedAt: ts("filed_at"),
    filedBy: integer("filed_by"),
    preserveUntil: ts("preserve_until"),
    declineReason: text("decline_reason").notNull().default(""),
    handledBy: integer("handled_by"),
    handledAt: ts("handled_at"),
  },
  (t) => [index("ncmec_cases_status_idx").on(t.status, t.flaggedAt), index("ncmec_cases_post_idx").on(t.postId)],
);

export const auditLog = sqliteTable(
  "audit_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    actorId: integer("actor_id"),
    action: text("action").notNull(),
    targetType: text("target_type").notNull().default(""),
    targetId: integer("target_id"),
    details: text("details").notNull().default("{}"),
    ip: text("ip"),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [index("audit_created_idx").on(t.createdAt), index("audit_actor_idx").on(t.actorId)],
);

export const wordFilters = sqliteTable("word_filters", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  find: text("find").notNull(),
  replacement: text("replacement").notNull().default("****"),
});

/* ───────────────────────────── Site config ───────────────────────────── */

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(), // JSON
});

export const emailTemplates = sqliteTable("email_templates", {
  key: text("key").primaryKey(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
});

export const devMail = sqliteTable("dev_mail", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  to: text("to").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  createdAt: ts("created_at").notNull(),
});

export type User = typeof users.$inferSelect;
export type Group = typeof groups.$inferSelect;
export type Forum = typeof forums.$inferSelect;
export type Thread = typeof threads.$inferSelect;
export type Post = typeof posts.$inferSelect;
export type Upgrade = typeof upgrades.$inferSelect;
export type Award = typeof awards.$inferSelect;
export type Rank = typeof ranks.$inferSelect;
export type ThreadPrefix = typeof threadPrefixes.$inferSelect;
export type WarningLevel = typeof warningLevels.$inferSelect;
export type WordFilter = typeof wordFilters.$inferSelect;
export type NcmecCase = typeof ncmecCases.$inferSelect;
