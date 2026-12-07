import { and, asc, count, desc, eq, isNull, like, ne, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import { isEffect } from "@/lib/effects";
import { backupCodes, bans, groups, userSecondaryGroups, users, type Group } from "@/db/schema";
import { GROUP_PERM_KEYS } from "@/lib/permissions";
import { GROUP } from "@/lib/constants";
import { colorSchema, emailSchema, usernameSchema } from "@/lib/validation";
import { AppError, ForbiddenError, NotFoundError, type Ctx } from "../ctx";
import { destroyUserSessions, type Viewer } from "../session";
import { runBatch, type Stmt } from "../batch";
import { auditStmt } from "../audit";
import { anonymizeUser, sendVerificationEmail } from "./auth";
import { requireAdmin } from "./moderation";
import { deleteObject, uploadImage } from "./uploads";

// Users

export const adminUserQuery = z.object({
  q: z.string().trim().max(254).catch(""),
  group: z.coerce.number().int().positive().optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100000).catch(1),
});

export async function adminListUsers(ctx: Ctx, viewer: Viewer, input: unknown, perPage = 40) {
  requireAdmin(viewer);
  const q = adminUserQuery.parse(input);
  const conds: (SQL | undefined)[] = [isNull(users.deletedAt)];
  if (q.q) {
    const term = `%${q.q.toLowerCase().replace(/[%_\\]/g, "")}%`;
    conds.push(or(like(users.usernameLower, term), like(users.emailLower, term), /^\d+$/.test(q.q) ? eq(users.id, Number(q.q)) : undefined));
  }
  if (q.group) conds.push(eq(users.groupId, q.group));
  const where = and(...conds);
  const [rows, total] = await Promise.all([
    ctx.db.select().from(users).where(where).orderBy(desc(users.id)).limit(perPage).offset((q.page - 1) * perPage),
    ctx.db.select({ n: count() }).from(users).where(where).get(),
  ]);
  return { rows, total: total?.n ?? 0, pages: Math.max(1, Math.ceil((total?.n ?? 0) / perPage)), query: q };
}

const editUserSchema = z.object({
  username: usernameSchema,
  email: emailSchema,
  groupId: z.coerce.number().int().positive(),
  displayTitle: z.string().trim().max(60).default(""),
  secondaryGroupIds: z.array(z.coerce.number().int().positive()).max(20).default([]),
  emailVerified: z.boolean(),
  bio: z.string().max(10000).default(""),
  signature: z.string().max(5000).default(""),
});

export async function adminUpdateUser(ctx: Ctx, viewer: Viewer, userId: number, input: unknown) {
  requireAdmin(viewer);
  const data = editUserSchema.parse(input);
  const u = await ctx.db.select().from(users).where(eq(users.id, userId)).get();
  if (!u || u.deletedAt) throw new NotFoundError("Member not found.");
  const g = await ctx.db.select().from(groups).where(eq(groups.id, data.groupId)).get();
  if (!g) throw new AppError("Choose a valid group.");
  if (g.id === GROUP.GUEST) throw new AppError("Members cannot be in the Guests group.");
  if (userId === viewer.user!.id && !g.isAdmin) throw new AppError("You cannot remove your own administrator access.");
  if (g.id === GROUP.BANNED && u.groupId !== GROUP.BANNED) throw new AppError("Use the Mod CP to ban members so a reason is recorded.");
  const dupName = await ctx.db.select({ id: users.id }).from(users).where(and(eq(users.usernameLower, data.username.toLowerCase()), ne(users.id, userId))).get();
  if (dupName) throw new AppError("That username is taken.");
  const dupEmail = await ctx.db.select({ id: users.id }).from(users).where(and(eq(users.emailLower, data.email.toLowerCase()), ne(users.id, userId))).get();
  if (dupEmail) throw new AppError("That email is used by another account.");
  const now = ctx.now();
  // Verified members leave the Unverified group automatically.
  const groupId = data.emailVerified && data.groupId === GROUP.UNVERIFIED ? GROUP.MEMBER : data.groupId;
  const stmts: Stmt[] = [
    ctx.db
      .update(users)
      .set({
        username: data.username,
        usernameLower: data.username.toLowerCase(),
        email: data.email,
        emailLower: data.email.toLowerCase(),
        groupId,
        displayTitle: data.displayTitle,
        bio: data.bio,
        signature: data.signature,
        emailVerifiedAt: data.emailVerified ? (u.emailVerifiedAt ?? now) : null,
      })
      .where(eq(users.id, userId)),
    // Admin-managed secondary groups (upgrade-granted memberships are left alone).
    ctx.db.delete(userSecondaryGroups).where(and(eq(userSecondaryGroups.userId, userId), eq(userSecondaryGroups.source, "admin"))),
  ];
  const existingUpgrade = await ctx.db.select({ groupId: userSecondaryGroups.groupId }).from(userSecondaryGroups).where(and(eq(userSecondaryGroups.userId, userId), eq(userSecondaryGroups.source, "upgrade")));
  const keep = new Set(existingUpgrade.map((e) => e.groupId));
  for (const gid of new Set(data.secondaryGroupIds)) {
    if (gid === groupId || keep.has(gid) || gid === GROUP.BANNED || gid === GROUP.GUEST) continue;
    stmts.push(ctx.db.insert(userSecondaryGroups).values({ userId, groupId: gid, source: "admin", expiresAt: null }));
  }
  const changes: Record<string, unknown> = {};
  if (u.username !== data.username) changes.username = [u.username, data.username];
  if (u.email !== data.email) changes.email = "changed";
  if (u.groupId !== groupId) changes.group = [u.groupId, groupId];
  stmts.push(auditStmt(ctx, viewer.user!.id, "admin.user.update", "user", userId, changes));
  await runBatch(ctx.db, stmts);
}

export async function adminUserAction(ctx: Ctx, viewer: Viewer, userId: number, op: "resend_verification" | "reset_2fa" | "logout_all" | "remove_avatar" | "delete") {
  requireAdmin(viewer);
  const u = await ctx.db.select().from(users).where(eq(users.id, userId)).get();
  if (!u || u.deletedAt) throw new NotFoundError("Member not found.");
  if (op === "delete" && u.id === viewer.user!.id) throw new AppError("Delete your own account from your settings.");
  if (op === "delete" && u.groupId === GROUP.ADMIN) {
    const admins = await ctx.db.select({ n: count() }).from(users).where(and(eq(users.groupId, GROUP.ADMIN), isNull(users.deletedAt))).get();
    if ((admins?.n ?? 0) <= 1) throw new ForbiddenError("You cannot delete the last administrator.");
  }
  switch (op) {
    case "resend_verification":
      if (u.emailVerifiedAt) throw new AppError("This email is already verified.");
      await sendVerificationEmail(ctx, u);
      break;
    case "reset_2fa":
      await runBatch(ctx.db, [ctx.db.update(users).set({ totpEnabled: false, totpSecret: null }).where(eq(users.id, userId)), ctx.db.delete(backupCodes).where(eq(backupCodes.userId, userId))]);
      break;
    case "logout_all":
      await destroyUserSessions(ctx, userId);
      break;
    case "remove_avatar":
      await deleteObject(ctx, u.avatarKey);
      await deleteObject(ctx, u.bannerKey);
      await ctx.db.update(users).set({ avatarKey: null, bannerKey: null }).where(eq(users.id, userId)).run();
      break;
    case "delete":
      await anonymizeUser(ctx, userId, viewer.user!.id);
      break;
  }
  await auditStmt(ctx, viewer.user!.id, `admin.user.${op}`, "user", userId).run();
}

// Groups

const groupSchema = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(40),
  description: z.string().trim().max(300).default(""),
  color: colorSchema,
  styleBold: z.boolean(),
  styleItalic: z.boolean(),
  userTitle: z.string().trim().max(40).default(""),
  nameEffect: z.string().refine((v) => v === "" || isEffect(v), "Unknown effect.").default(""),
  titleEffect: z.string().refine((v) => v === "" || isEffect(v), "Unknown effect.").default(""),
  sortOrder: z.coerce.number().int().min(-1000).max(1000).default(0),
  ...Object.fromEntries(GROUP_PERM_KEYS.map((k) => [k, z.boolean()])),
});

export function parseGroupForm(form: FormData) {
  const get = (k: string) => (typeof form.get(k) === "string" ? (form.get(k) as string) : "");
  return {
    name: get("name"),
    description: get("description"),
    color: form.get("noColor") === "on" ? "" : get("color"),
    styleBold: form.get("styleBold") === "on",
    styleItalic: form.get("styleItalic") === "on",
    userTitle: get("userTitle"),
    nameEffect: get("nameEffect"),
    titleEffect: get("titleEffect"),
    sortOrder: get("sortOrder") || 0,
    ...Object.fromEntries(GROUP_PERM_KEYS.map((k) => [k, form.get(k) === "on"])),
  };
}

export async function saveGroup(ctx: Ctx, viewer: Viewer, id: number | null, input: unknown) {
  requireAdmin(viewer);
  const data = groupSchema.parse(input) as Partial<Group>;
  if (id) {
    const g = await ctx.db.select().from(groups).where(eq(groups.id, id)).get();
    if (!g) throw new NotFoundError("Group not found.");
    // Protect the system groups' defining flags so the board cannot lock itself out.
    if (g.id === GROUP.ADMIN) Object.assign(data, { isAdmin: true, isBanned: false, canViewBoard: true });
    if (g.id === GROUP.BANNED) Object.assign(data, { isBanned: true, isAdmin: false, isModerator: false });
    if (g.id !== GROUP.BANNED && data.isBanned) throw new AppError("Only the Banned group can be a banned group.");
    await ctx.db.update(groups).set(data).where(eq(groups.id, id)).run();
  } else {
    if (data.isBanned) throw new AppError("Only the Banned group can be a banned group.");
    id = (await ctx.db.insert(groups).values({ ...(data as typeof groups.$inferInsert), isSystem: false }).returning({ id: groups.id }).get()).id;
  }
  await auditStmt(ctx, viewer.user!.id, "admin.group.save", "group", id, { name: data.name }).run();
  return id;
}

export async function setGroupBadge(ctx: Ctx, viewer: Viewer, id: number, file: File | null) {
  requireAdmin(viewer);
  const g = await ctx.db.select().from(groups).where(eq(groups.id, id)).get();
  if (!g) throw new NotFoundError("Group not found.");
  const key = file && file.size ? await uploadImage(ctx, "badges", id, file, 256 * 1024) : null;
  await ctx.db.update(groups).set({ badgeKey: key }).where(eq(groups.id, id)).run();
  await deleteObject(ctx, g.badgeKey);
}

export async function deleteGroup(ctx: Ctx, viewer: Viewer, id: number) {
  requireAdmin(viewer);
  const g = await ctx.db.select().from(groups).where(eq(groups.id, id)).get();
  if (!g) throw new NotFoundError("Group not found.");
  if (g.isSystem) throw new AppError("System groups cannot be deleted.");
  // Members whose primary group this is fall back to Member; secondary memberships cascade.
  await runBatch(ctx.db, [
    ctx.db.update(users).set({ groupId: GROUP.MEMBER }).where(eq(users.groupId, id)),
    ctx.db.update(bans).set({ previousGroupId: GROUP.MEMBER }).where(eq(bans.previousGroupId, id)),
    ctx.db.delete(groups).where(eq(groups.id, id)),
    auditStmt(ctx, viewer.user!.id, "admin.group.delete", "group", id, { name: g.name }),
  ]);
  await deleteObject(ctx, g.badgeKey);
}

export async function groupMemberCounts(ctx: Ctx) {
  const rows = await ctx.db.select({ groupId: users.groupId, n: count() }).from(users).where(isNull(users.deletedAt)).groupBy(users.groupId);
  return new Map(rows.map((r) => [r.groupId, r.n]));
}

export async function listGroups(ctx: Ctx) {
  return ctx.db.select().from(groups).orderBy(asc(groups.sortOrder), asc(groups.id));
}
