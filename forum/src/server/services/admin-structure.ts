import { and, asc, count, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { categories, forumPermissions, forums, groups, posts, threadPrefixes, threads } from "@/db/schema";
import { FORUM_PERM_KEYS } from "@/lib/permissions";
import { colorSchema } from "@/lib/validation";
import { AppError, NotFoundError, type Ctx } from "../ctx";
import type { Viewer } from "../session";
import { runBatch, type Stmt } from "../batch";
import { auditStmt } from "../audit";
import { recountForum } from "./forum";
import { requireAdmin } from "./moderation";

/* ─────────────── Categories ─────────────── */

const categorySchema = z.object({
  title: z.string().trim().min(1, "Enter a title.").max(80),
  description: z.string().trim().max(300).default(""),
  sortOrder: z.coerce.number().int().min(-10000).max(10000).default(0),
});

export async function saveCategory(ctx: Ctx, viewer: Viewer, id: number | null, input: unknown) {
  requireAdmin(viewer);
  const data = categorySchema.parse(input);
  if (id) {
    const res = await ctx.db.update(categories).set(data).where(eq(categories.id, id)).returning({ id: categories.id });
    if (!res.length) throw new NotFoundError("Category not found.");
    await auditStmt(ctx, viewer.user!.id, "admin.category.update", "category", id, data).run();
    return id;
  }
  const row = await ctx.db.insert(categories).values(data).returning({ id: categories.id }).get();
  await auditStmt(ctx, viewer.user!.id, "admin.category.create", "category", row.id, data).run();
  return row.id;
}

export async function deleteCategory(ctx: Ctx, viewer: Viewer, id: number) {
  requireAdmin(viewer);
  const n = await ctx.db.select({ n: count() }).from(forums).where(eq(forums.categoryId, id)).get();
  if ((n?.n ?? 0) > 0) throw new AppError("Move or delete this category's forums first.");
  await runBatch(ctx.db, [ctx.db.delete(categories).where(eq(categories.id, id)), auditStmt(ctx, viewer.user!.id, "admin.category.delete", "category", id)]);
}

/* ─────────────── Forums ─────────────── */

const forumSchema = z.object({
  title: z.string().trim().min(1, "Enter a title.").max(80),
  description: z.string().trim().max(500).default(""),
  icon: z.string().trim().min(1).max(8, "Use a single emoji or short symbol.").default("💬"),
  categoryId: z.coerce.number().int().positive(),
  parentId: z.coerce.number().int().positive().nullable().catch(null),
  sortOrder: z.coerce.number().int().min(-10000).max(10000).default(0),
  isClosed: z.boolean().default(false),
});

async function ancestors(ctx: Ctx, forumId: number) {
  const all = await ctx.db.select({ id: forums.id, parentId: forums.parentId }).from(forums);
  const byId = new Map(all.map((f) => [f.id, f.parentId]));
  const out: number[] = [];
  let cur = byId.get(forumId) ?? null;
  while (cur != null && !out.includes(cur)) {
    out.push(cur);
    cur = byId.get(cur) ?? null;
  }
  return out;
}

async function descendants(ctx: Ctx, forumId: number) {
  const all = await ctx.db.select({ id: forums.id, parentId: forums.parentId }).from(forums);
  const out: number[] = [];
  const queue = [forumId];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const f of all) if (f.parentId === cur && !out.includes(f.id)) (out.push(f.id), queue.push(f.id));
  }
  return out;
}

export async function saveForum(ctx: Ctx, viewer: Viewer, id: number | null, input: unknown) {
  requireAdmin(viewer);
  const data = forumSchema.parse(input);
  const cat = await ctx.db.select().from(categories).where(eq(categories.id, data.categoryId)).get();
  if (!cat) throw new AppError("Choose a category.");
  if (data.parentId) {
    const parent = await ctx.db.select().from(forums).where(eq(forums.id, data.parentId)).get();
    if (!parent) throw new AppError("Parent forum not found.");
    if (id && (data.parentId === id || (await ancestors(ctx, data.parentId)).includes(id))) throw new AppError("A forum cannot be inside itself.");
    data.categoryId = parent.categoryId; // subforums live in their parent's category
  }
  if (id) {
    const res = await ctx.db.update(forums).set(data).where(eq(forums.id, id)).returning({ id: forums.id });
    if (!res.length) throw new NotFoundError("Forum not found.");
    // Every subforum below follows its parent's category.
    const desc = await descendants(ctx, id);
    if (desc.length) await ctx.db.update(forums).set({ categoryId: data.categoryId }).where(inArray(forums.id, desc)).run();
    await auditStmt(ctx, viewer.user!.id, "admin.forum.update", "forum", id, data).run();
    return id;
  }
  const row = await ctx.db.insert(forums).values(data).returning({ id: forums.id }).get();
  await auditStmt(ctx, viewer.user!.id, "admin.forum.create", "forum", row.id, data).run();
  return row.id;
}

/** Deletes a forum after moving its threads (and subforums) to `moveTo`, or refuses if it has content and no target. */
export async function deleteForum(ctx: Ctx, viewer: Viewer, id: number, moveTo: number | null) {
  requireAdmin(viewer);
  const f = await ctx.db.select().from(forums).where(eq(forums.id, id)).get();
  if (!f) throw new NotFoundError("Forum not found.");
  const [tc, sub] = await Promise.all([
    ctx.db.select({ n: count() }).from(threads).where(eq(threads.forumId, id)).get(),
    ctx.db.select({ n: count() }).from(forums).where(eq(forums.parentId, id)).get(),
  ]);
  const hasContent = (tc?.n ?? 0) > 0 || (sub?.n ?? 0) > 0;
  if (hasContent && !moveTo) throw new AppError("This forum has threads or subforums. Choose a forum to move them to.");
  const stmts: Stmt[] = [];
  if (moveTo) {
    if (moveTo === id) throw new AppError("Choose a different forum.");
    const dest = await ctx.db.select().from(forums).where(eq(forums.id, moveTo)).get();
    if (!dest) throw new AppError("Destination forum not found.");
    if ((await ancestors(ctx, moveTo)).includes(id)) throw new AppError("Cannot move content into one of this forum's subforums.");
    stmts.push(
      ctx.db.update(threads).set({ forumId: moveTo }).where(eq(threads.forumId, id)),
      ctx.db.update(posts).set({ forumId: moveTo }).where(eq(posts.forumId, id)),
      ctx.db.update(forums).set({ parentId: moveTo }).where(eq(forums.parentId, id)),
    );
    const desc = await descendants(ctx, id);
    if (desc.length) stmts.push(ctx.db.update(forums).set({ categoryId: dest.categoryId }).where(inArray(forums.id, desc)));
  }
  stmts.push(ctx.db.delete(forums).where(eq(forums.id, id)), auditStmt(ctx, viewer.user!.id, "admin.forum.delete", "forum", id, { title: f.title, movedTo: moveTo }));
  await runBatch(ctx.db, stmts);
  if (moveTo) await recountForum(ctx, moveTo);
}

export async function listStructure(ctx: Ctx) {
  const [cats, fs] = await Promise.all([
    ctx.db.select().from(categories).orderBy(asc(categories.sortOrder), asc(categories.id)),
    ctx.db.select().from(forums).orderBy(asc(forums.sortOrder), asc(forums.id)),
  ]);
  return { categories: cats, forums: fs };
}

/* ─────────────── Permissions matrix ─────────────── */

/** "inherit" removes the row; otherwise the row is written with the given flags. */
export const permCellSchema = z.object({
  inherit: z.boolean(),
  canView: z.boolean(),
  canRead: z.boolean(),
  canPostThread: z.boolean(),
  canReply: z.boolean(),
  canUpload: z.boolean(),
});

export async function getForumPermissionRows(ctx: Ctx, forumId: number) {
  return ctx.db.select().from(forumPermissions).where(eq(forumPermissions.forumId, forumId));
}

export async function saveForumPermissions(ctx: Ctx, viewer: Viewer, forumId: number, cells: Record<number, z.infer<typeof permCellSchema>>) {
  requireAdmin(viewer);
  const f = await ctx.db.select({ id: forums.id }).from(forums).where(eq(forums.id, forumId)).get();
  if (!f) throw new NotFoundError("Forum not found.");
  const groupIds = (await ctx.db.select({ id: groups.id }).from(groups)).map((g) => g.id);
  const stmts: Stmt[] = [];
  for (const gid of groupIds) {
    const cell = cells[gid];
    if (!cell) continue;
    const c = permCellSchema.parse(cell);
    stmts.push(ctx.db.delete(forumPermissions).where(and(eq(forumPermissions.forumId, forumId), eq(forumPermissions.groupId, gid))));
    if (!c.inherit) {
      const row = { forumId, groupId: gid, canView: c.canView, canRead: c.canRead, canPostThread: c.canPostThread, canReply: c.canReply, canUpload: c.canUpload };
      stmts.push(ctx.db.insert(forumPermissions).values(row));
    }
  }
  stmts.push(auditStmt(ctx, viewer.user!.id, "admin.permissions.update", "forum", forumId, { cells }));
  await runBatch(ctx.db, stmts);
}

export function parsePermForm(form: FormData, groupIds: number[]) {
  const out: Record<number, z.infer<typeof permCellSchema>> = {};
  for (const gid of groupIds) {
    const cell = { inherit: form.get(`g${gid}_mode`) !== "custom" } as z.infer<typeof permCellSchema>;
    for (const k of FORUM_PERM_KEYS) cell[k] = form.get(`g${gid}_${k}`) === "on";
    out[gid] = cell;
  }
  return out;
}

/* ─────────────── Thread prefixes ─────────────── */

const prefixSchema = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(30),
  color: colorSchema.refine((c) => c !== "", "Pick a color."),
  forumIds: z.array(z.coerce.number().int().positive()).max(500),
});

export async function savePrefix(ctx: Ctx, viewer: Viewer, id: number | null, input: unknown) {
  requireAdmin(viewer);
  const data = prefixSchema.parse(input);
  const values = { name: data.name, color: data.color, forumIds: data.forumIds.length ? JSON.stringify(data.forumIds) : null };
  if (id) {
    const res = await ctx.db.update(threadPrefixes).set(values).where(eq(threadPrefixes.id, id)).returning({ id: threadPrefixes.id });
    if (!res.length) throw new NotFoundError("Prefix not found.");
  } else {
    id = (await ctx.db.insert(threadPrefixes).values(values).returning({ id: threadPrefixes.id }).get()).id;
  }
  await auditStmt(ctx, viewer.user!.id, "admin.prefix.save", "prefix", id, values).run();
  return id;
}

export async function deletePrefix(ctx: Ctx, viewer: Viewer, id: number) {
  requireAdmin(viewer);
  await runBatch(ctx.db, [
    ctx.db.update(threads).set({ prefixId: null }).where(eq(threads.prefixId, id)),
    ctx.db.delete(threadPrefixes).where(eq(threadPrefixes.id, id)),
    auditStmt(ctx, viewer.user!.id, "admin.prefix.delete", "prefix", id),
  ]);
}
