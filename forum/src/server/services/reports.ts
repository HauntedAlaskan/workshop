import { and, count, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { conversationParticipants, messages, posts, reports, threads, users } from "@/db/schema";
import { HELD, REPORT_REASONS } from "@/lib/constants";
import type { ForumAccess } from "@/lib/permissions";
import { AppError, NotFoundError, type Ctx } from "../ctx";
import type { Viewer } from "../session";
import { runBatch } from "../batch";
import { auditStmt } from "../audit";
import { enforce } from "../ratelimit";
import { requireMod } from "./moderation";

export const reportSchema = z.object({
  type: z.enum(["post", "user", "pm"]),
  id: z.coerce.number().int().positive(),
  reason: z.enum(REPORT_REASONS, { error: "Choose a reason." }),
  details: z.string().trim().max(1000, "Keep details under 1000 characters.").default(""),
});

/** Resolves what is being reported, checking the reporter can actually see it. */
async function reportTarget(ctx: Ctx, viewer: Viewer, access: ForumAccess, type: "post" | "user" | "pm", id: number) {
  if (type === "post") {
    const r = await ctx.db.select({ post: posts, thread: threads }).from(posts).innerJoin(threads, eq(threads.id, posts.threadId)).where(eq(posts.id, id)).get();
    if (!r || r.post.status === "deleted" || r.post.status === HELD || !access.get(r.thread.forumId).canRead) throw new NotFoundError("Post not found.");
    return { label: `Post in “${r.thread.title}”`, ownerId: r.post.userId };
  }
  if (type === "user") {
    const u = await ctx.db.select().from(users).where(eq(users.id, id)).get();
    if (!u || u.deletedAt) throw new NotFoundError("Member not found.");
    return { label: `Member ${u.username}`, ownerId: u.id };
  }
  const m = await ctx.db.select().from(messages).where(eq(messages.id, id)).get();
  if (!m) throw new NotFoundError("Message not found.");
  const part = await ctx.db
    .select()
    .from(conversationParticipants)
    .where(and(eq(conversationParticipants.conversationId, m.conversationId), eq(conversationParticipants.userId, viewer.user!.id)))
    .get();
  if (!part) throw new NotFoundError("Message not found.");
  return { label: "Private message", ownerId: m.userId };
}

export async function describeReportTarget(ctx: Ctx, viewer: Viewer, access: ForumAccess, type: string, id: number) {
  if (type !== "post" && type !== "user" && type !== "pm") throw new NotFoundError();
  return reportTarget(ctx, viewer, access, type, id);
}

export async function createReport(ctx: Ctx, viewer: Viewer, access: ForumAccess, input: unknown) {
  if (!viewer.user) throw new AppError("You need to be logged in.", 401);
  const data = reportSchema.parse(input);
  const target = await reportTarget(ctx, viewer, access, data.type, data.id);
  if (target.ownerId === viewer.user.id) throw new AppError("You cannot report your own content.");
  const dupe = await ctx.db
    .select({ id: reports.id })
    .from(reports)
    .where(and(eq(reports.reporterId, viewer.user.id), eq(reports.targetType, data.type), eq(reports.targetId, data.id), eq(reports.status, "open")))
    .get();
  if (dupe) throw new AppError("You already reported this. Our moderators will review it.");
  await enforce(ctx.env.KV, `report:${viewer.user.id}`, 10, 3600, ctx.now());
  await ctx.db.insert(reports).values({ reporterId: viewer.user.id, targetType: data.type, targetId: data.id, reason: data.reason, details: data.details, createdAt: ctx.now() }).run();
}

export async function openReportCount(ctx: Ctx) {
  return (await ctx.db.select({ n: count() }).from(reports).where(eq(reports.status, "open")).get())?.n ?? 0;
}

export interface ReportView {
  report: typeof reports.$inferSelect;
  reporter: string | null;
  handler: string | null;
  target: { label: string; link: string | null; excerpt: string; ownerId: number | null; ownerName: string | null; status?: string };
}

/** Report queue for staff, with enough context about each target to act on it. */
export async function listReports(ctx: Ctx, viewer: Viewer, access: ForumAccess, status: "open" | "closed", page: number, perPage = 30): Promise<{ rows: ReportView[]; hasMore: boolean }> {
  requireMod(viewer);
  const rows = await ctx.db
    .select()
    .from(reports)
    .where(status === "open" ? eq(reports.status, "open") : inArray(reports.status, ["resolved", "dismissed"]))
    .orderBy(desc(reports.createdAt))
    .limit(perPage + 1)
    .offset((page - 1) * perPage);
  const list = rows.slice(0, perPage);
  const userIds = new Set<number>();
  for (const r of list) {
    userIds.add(r.reporterId);
    if (r.handledBy) userIds.add(r.handledBy);
    if (r.targetType === "user") userIds.add(r.targetId);
  }
  const postIds = list.filter((r) => r.targetType === "post").map((r) => r.targetId);
  const msgIds = list.filter((r) => r.targetType === "pm").map((r) => r.targetId);
  const [postRows, msgRows] = await Promise.all([
    postIds.length ? ctx.db.select({ post: posts, title: threads.title, forumId: threads.forumId }).from(posts).innerJoin(threads, eq(threads.id, posts.threadId)).where(inArray(posts.id, postIds)) : [],
    msgIds.length ? ctx.db.select().from(messages).where(inArray(messages.id, msgIds)) : [],
  ]);
  for (const p of postRows) userIds.add(p.post.userId);
  for (const m of msgRows) userIds.add(m.userId);
  const names = new Map(
    userIds.size ? (await ctx.db.select({ id: users.id, username: users.username }).from(users).where(inArray(users.id, [...userIds]))).map((u) => [u.id, u.username]) : [],
  );
  const out: ReportView[] = list.map((r) => {
    let target: ReportView["target"] = { label: "Removed content", link: null, excerpt: "", ownerId: null, ownerName: null };
    if (r.targetType === "post") {
      const p = postRows.find((x) => x.post.id === r.targetId);
      if (p && p.post.status === HELD)
        target = { label: "Post escalated to administrators (child safety)", link: null, excerpt: "", ownerId: p.post.userId, ownerName: names.get(p.post.userId) ?? null, status: HELD };
      else if (p && access.get(p.forumId).canView)
        target = { label: `Post in “${p.title}”`, link: `/post/${p.post.id}`, excerpt: p.post.content.slice(0, 500), ownerId: p.post.userId, ownerName: names.get(p.post.userId) ?? null, status: p.post.status };
    } else if (r.targetType === "user") {
      target = { label: "Member profile", link: `/user/${r.targetId}`, excerpt: "", ownerId: r.targetId, ownerName: names.get(r.targetId) ?? null };
    } else {
      const m = msgRows.find((x) => x.id === r.targetId);
      // Staff see only the reported message itself, not the rest of the private conversation.
      if (m) target = { label: "Private message", link: null, excerpt: m.content.slice(0, 1000), ownerId: m.userId, ownerName: names.get(m.userId) ?? null };
    }
    return { report: r, reporter: names.get(r.reporterId) ?? null, handler: r.handledBy ? (names.get(r.handledBy) ?? null) : null, target };
  });
  return { rows: out, hasMore: rows.length > perPage };
}

export async function closeReports(ctx: Ctx, viewer: Viewer, ids: number[], status: "resolved" | "dismissed", note: string) {
  requireMod(viewer);
  const clean = z.array(z.number().int().positive()).min(1).max(200).parse(ids);
  const n = z.string().trim().max(500).parse(note);
  await runBatch(ctx.db, [
    ctx.db.update(reports).set({ status, handledBy: viewer.user.id, handledAt: ctx.now(), resolutionNote: n }).where(and(inArray(reports.id, clean), eq(reports.status, "open"))),
    ...clean.map((id) => auditStmt(ctx, viewer.user.id, `report.${status}`, "report", id, n ? { note: n } : {})),
  ]);
}
