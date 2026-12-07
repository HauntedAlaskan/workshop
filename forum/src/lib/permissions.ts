/** Pure permission resolution. Every check here is enforced server-side by the services. */

export const GROUP_PERM_KEYS = [
  "canViewBoard",
  "canPostThreads",
  "canReply",
  "canUpload",
  "canUsePm",
  "canShout",
  "canGiveRep",
  "canTransferCredits",
  "canSearch",
  "canViewProfiles",
  "canReact",
  "canEditOwnPosts",
  "canDeleteOwnPosts",
  "canUseSignature",
  "isModerator",
  "isAdmin",
  "isBanned",
  "bypassFlood",
] as const;
export type GroupPermKey = (typeof GROUP_PERM_KEYS)[number];
export type GroupPerms = Record<GroupPermKey, boolean>;

export const FORUM_PERM_KEYS = ["canView", "canRead", "canPostThread", "canReply", "canUpload"] as const;
export type ForumPermKey = (typeof FORUM_PERM_KEYS)[number];
export type ForumPerms = Record<ForumPermKey, boolean>;

export interface GroupLike extends GroupPerms {
  id: number;
}
export interface ForumLike {
  id: number;
  parentId: number | null;
}
export interface ForumPermRow extends ForumPerms {
  forumId: number;
  groupId: number;
}

const NONE_FORUM: ForumPerms = { canView: false, canRead: false, canPostThread: false, canReply: false, canUpload: false };
const ALL_FORUM: ForumPerms = { canView: true, canRead: true, canPostThread: true, canReply: true, canUpload: true };

/**
 * Merges a user's groups. Permissions are additive (allowed if any group allows), except that a
 * banned primary group overrides everything: a banned user only gets the banned group's permissions.
 */
export function mergeGroupPerms(primary: GroupLike, secondary: GroupLike[] = []): GroupPerms {
  if (primary.isBanned) {
    const out = {} as GroupPerms;
    for (const k of GROUP_PERM_KEYS) out[k] = primary[k];
    out.isAdmin = false;
    out.isModerator = false;
    out.isBanned = true;
    return out;
  }
  const out = {} as GroupPerms;
  for (const k of GROUP_PERM_KEYS) out[k] = [primary, ...secondary].some((g) => g[k]);
  out.isBanned = false;
  return out;
}

function groupDefaults(g: GroupLike): ForumPerms {
  return {
    canView: g.canViewBoard,
    canRead: g.canViewBoard,
    canPostThread: g.canViewBoard && g.canPostThreads,
    canReply: g.canViewBoard && g.canReply,
    canUpload: g.canViewBoard && g.canUpload,
  };
}

/** Resolves per-forum permissions for a set of groups, with inheritance from parent forums. */
export class ForumAccess {
  private byId = new Map<number, ForumLike>();
  private rows = new Map<string, ForumPermRow>();
  private cache = new Map<number, ForumPerms>();

  constructor(
    forums: ForumLike[],
    permRows: ForumPermRow[],
    private groups: GroupLike[],
    private perms: GroupPerms,
  ) {
    for (const f of forums) this.byId.set(f.id, f);
    for (const r of permRows) this.rows.set(`${r.forumId}:${r.groupId}`, r);
  }

  private forGroup(forumId: number, g: GroupLike): ForumPerms {
    let cur: ForumLike | undefined = this.byId.get(forumId);
    const seen = new Set<number>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      const row = this.rows.get(`${cur.id}:${g.id}`);
      if (row) {
        const p: ForumPerms = { ...NONE_FORUM };
        for (const k of FORUM_PERM_KEYS) p[k] = row[k];
        if (!g.canViewBoard) return { ...NONE_FORUM };
        return p;
      }
      cur = cur.parentId != null ? this.byId.get(cur.parentId) : undefined;
    }
    return groupDefaults(g);
  }

  get(forumId: number): ForumPerms {
    const hit = this.cache.get(forumId);
    if (hit) return hit;
    const forum = this.byId.get(forumId);
    let result: ForumPerms;
    if (!forum) result = { ...NONE_FORUM };
    else if (this.perms.isAdmin) result = { ...ALL_FORUM };
    else {
      result = { ...NONE_FORUM };
      for (const g of this.groups) {
        const p = this.forGroup(forumId, g);
        for (const k of FORUM_PERM_KEYS) result[k] = result[k] || p[k];
      }
      // Read implies view; posting implies read.
      result.canRead = result.canRead && result.canView;
      result.canPostThread = result.canPostThread && result.canRead;
      result.canReply = result.canReply && result.canRead;
      result.canUpload = result.canUpload && result.canRead;
      // Global switches gate per-forum grants.
      if (!this.perms.canViewBoard) result = { ...NONE_FORUM };
      if (!this.perms.canPostThreads) result.canPostThread = false;
      if (!this.perms.canReply) result.canReply = false;
      if (!this.perms.canUpload) result.canUpload = false;
      // A subforum is invisible if any ancestor is invisible.
      if (forum.parentId != null && !this.get(forum.parentId).canView) result = { ...NONE_FORUM };
    }
    this.cache.set(forumId, result);
    return result;
  }

  visibleForumIds(): number[] {
    return [...this.byId.keys()].filter((id) => this.get(id).canView);
  }

  readableForumIds(): number[] {
    return [...this.byId.keys()].filter((id) => this.get(id).canRead);
  }
}
