import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { attachments, forums, ipLogs, ncmecCases, posts, reports, threads, users, type NcmecCase } from "@/db/schema";
import { GROUP, HELD } from "@/lib/constants";
import type { ForumAccess } from "@/lib/permissions";
import { AppError, ForbiddenError, NotFoundError, type Ctx } from "../ctx";
import { destroyUserSessions, type Viewer } from "../session";
import { runBatch, type Stmt } from "../batch";
import { auditStmt } from "../audit";
import { sendEmail, siteUrl } from "../email";
import { getSettings } from "../settings";
import { recountForum, recountThread, recountUser } from "./forum";
import { unindexPost } from "./search";
import { banUser } from "./discipline";
import { notifyMany } from "./notify";
import { requireAdmin, requireMod } from "./moderation";

/**
 * Child-safety escalation to the NCMEC CyberTipline.
 *
 * US providers that learn of apparent child sexual abuse material (CSAM) must report it to NCMEC
 * (18 U.S.C. § 2258A) and preserve the reported content for one year after the report. This module
 * handles the parts that happen on the forum:
 *
 * 1. A moderator flags a post. The post (or the whole thread, if it is the opening post) is put on
 *    hold: status "held" hides it from everyone, staff included, and every moderation tool skips it.
 * 2. Its files are moved to the private `preserved/ncmec/` R2 prefix, which /files never serves,
 *    and a snapshot of what the CyberTipline form asks for is stored on the case.
 * 3. The poster is banned (unless the moderator unticks it) and logged out. The ban reason does not
 *    mention the report. Admins are notified by email and in-site notification.
 * 4. An admin files the report at report.cybertip.org, then records the CyberTip report number here.
 *    The evidence is kept until `preserveUntil` (one year later) and can then be destroyed.
 *    A case flagged by mistake can be declined: the post goes back to normal soft-deleted status.
 */

export const PRESERVE_DAYS = 365;
export const PRESERVED_PREFIX = "preserved/ncmec/";
export const CYBERTIP_URL = "https://report.cybertip.org/";
const DAY = 86400_000;
const BAN_REASON = "Your account has been suspended for a serious violation of the forum rules.";

export interface NcmecEvidence {
  capturedAt: number;
  post: {
    id: number;
    threadId: number;
    threadTitle: string;
    forumId: number;
    forumTitle: string;
    url: string;
    content: string;
    createdAt: number;
    editedAt: number | null;
    ip: string | null;
    isOpeningPost: boolean;
  };
  files: {
    attachmentId: number;
    filename: string;
    mime: string;
    size: number;
    uploadedAt: number;
    sha256: string | null;
    originalKey: string;
    preservedKey: string | null;
    missing: boolean;
  }[];
  externalUrls: string[];
  user: {
    id: number;
    username: string;
    email: string;
    emailVerified: boolean;
    registerIp: string | null;
    createdAt: number;
    lastActiveAt: number | null;
    profileUrl: string;
  };
  ipEvents: { ip: string; action: string; at: number }[];
}

export const flagSchema = z.object({
  notes: z.string().trim().max(2000).default(""),
  ban: z.boolean().default(true),
});

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Links in the post body (hotlinked images, external hosts) that the report should list. */
export function extractUrls(content: string): string[] {
  const found = content.match(/https?:\/\/[^\s\[\]"'<>]+/gi) ?? [];
  return [...new Set(found.map((u) => u.replace(/[.,;:!?)]+$/, "")))].slice(0, 50);
}

/** Moves an R2 object to a new key. Returns the SHA-256 of its bytes, or null if it was missing. */
async function moveObject(ctx: Ctx, from: string, to: string, extra: Record<string, string> = {}) {
  const obj = await ctx.env.UPLOADS.get(from);
  if (!obj) return null;
  const bytes = await obj.arrayBuffer();
  await ctx.env.UPLOADS.put(to, bytes, { httpMetadata: obj.httpMetadata, customMetadata: { ...obj.customMetadata, ...extra } });
  return hex(await crypto.subtle.digest("SHA-256", bytes));
}

/**
 * Puts a post on hold, preserves its files and opens a case for the admins. Moderators only.
 * Returns the case id and whether the poster was banned.
 */
export async function flagPost(ctx: Ctx, viewer: Viewer, access: ForumAccess, postId: number, input: unknown) {
  requireMod(viewer);
  const data = flagSchema.parse(input);
  const row = await ctx.db
    .select({ post: posts, thread: threads, forumTitle: forums.title })
    .from(posts)
    .innerJoin(threads, eq(threads.id, posts.threadId))
    .innerJoin(forums, eq(forums.id, threads.forumId))
    .where(eq(posts.id, postId))
    .get();
  if (!row || !access.get(row.thread.forumId).canView) throw new NotFoundError("Post not found.");
  if (row.post.status === HELD || row.thread.status === HELD) throw new AppError("This post has already been escalated.");
  const { post, thread } = row;
  const subject = await ctx.db.select().from(users).where(eq(users.id, post.userId)).get();
  if (!subject) throw new NotFoundError("The poster's account no longer exists.");
  if (subject.id === viewer.user.id) throw new AppError("You cannot escalate your own post.");

  const now = ctx.now();
  const isOpeningPost = thread.firstPostId === post.id;
  const base = siteUrl(ctx);
  const folder = `${PRESERVED_PREFIX}${post.id}-${now}/`;

  // Copy every file to the preserved prefix first; originals are removed only once the case exists.
  const atts = await ctx.db.select().from(attachments).where(eq(attachments.postId, post.id));
  const files: NcmecEvidence["files"] = [];
  for (const a of atts) {
    const preservedKey = `${folder}${a.id}-${a.filename.replace(/[^A-Za-z0-9._-]/g, "_")}`;
    const sha256 = await moveObject(ctx, a.r2Key, preservedKey, { ncmecPostId: String(post.id) });
    files.push({ attachmentId: a.id, filename: a.filename, mime: a.mime, size: a.size, uploadedAt: a.createdAt, sha256, originalKey: a.r2Key, preservedKey: sha256 ? preservedKey : null, missing: !sha256 });
  }

  const ipRows = await ctx.db.select().from(ipLogs).where(eq(ipLogs.userId, subject.id)).orderBy(desc(ipLogs.createdAt)).limit(200);
  const evidence: NcmecEvidence = {
    capturedAt: now,
    post: {
      id: post.id,
      threadId: thread.id,
      threadTitle: thread.title,
      forumId: thread.forumId,
      forumTitle: row.forumTitle,
      url: `${base}/post/${post.id}`,
      content: post.content,
      createdAt: post.createdAt,
      editedAt: post.editedAt,
      ip: post.ip,
      isOpeningPost,
    },
    files,
    externalUrls: extractUrls(post.content),
    user: {
      id: subject.id,
      username: subject.username,
      email: subject.email,
      emailVerified: !!subject.emailVerifiedAt,
      registerIp: subject.registerIp,
      createdAt: subject.createdAt,
      lastActiveAt: subject.lastActiveAt,
      profileUrl: `${base}/user/${subject.id}`,
    },
    ipEvents: ipRows.map((r) => ({ ip: r.ip, action: r.action, at: r.createdAt })),
  };

  const stmts: Stmt[] = [
    ctx.db.update(posts).set({ status: HELD, deletedAt: now, deletedBy: viewer.user.id }).where(eq(posts.id, post.id)),
    ...files.filter((f) => f.preservedKey).map((f) => ctx.db.update(attachments).set({ r2Key: f.preservedKey! }).where(eq(attachments.id, f.attachmentId))),
    ctx.db
      .update(reports)
      .set({ status: "resolved", handledBy: viewer.user.id, handledAt: now, resolutionNote: "Escalated to administrators." })
      .where(and(eq(reports.targetType, "post"), eq(reports.targetId, post.id), eq(reports.status, "open"))),
    auditStmt(ctx, viewer.user.id, "ncmec.flag", "post", post.id, { threadId: thread.id, userId: subject.id }),
  ];
  if (isOpeningPost) stmts.push(ctx.db.update(threads).set({ status: HELD, deletedAt: now, deletedBy: viewer.user.id }).where(eq(threads.id, thread.id)));
  await runBatch(ctx.db, stmts);

  const created = await ctx.db
    .insert(ncmecCases)
    .values({
      postId: post.id,
      threadId: thread.id,
      subjectUserId: subject.id,
      flaggedBy: viewer.user.id,
      flaggedAt: now,
      modNotes: data.notes,
      previousPostStatus: post.status,
      previousThreadStatus: isOpeningPost ? thread.status : null,
      evidence: JSON.stringify(evidence),
    })
    .returning({ id: ncmecCases.id })
    .get();

  for (const f of files) if (f.preservedKey) await ctx.env.UPLOADS.delete(f.originalKey).catch(() => {});
  await unindexPost(ctx, post.id);
  await recountThread(ctx, thread.id).catch(() => {});
  await recountForum(ctx, thread.forumId);
  await recountUser(ctx, subject.id);

  // Ban and log out the poster. Moderators cannot ban other staff; admins are told to handle that.
  let banned = false;
  let banNote = "";
  if (data.ban) {
    try {
      await banUser(ctx, viewer, subject.id, { reason: BAN_REASON, hours: 0 });
      await destroyUserSessions(ctx, subject.id);
      banned = true;
    } catch (e) {
      if (!(e instanceof ForbiddenError || e instanceof AppError)) throw e;
      banNote = `The poster was not banned: ${e.message}`;
    }
  }
  if (banned) await ctx.db.update(ncmecCases).set({ banApplied: true }).where(eq(ncmecCases.id, created.id)).run();

  await alertAdmins(ctx, created.id, viewer.user.id);
  return { caseId: created.id, banned, banNote };
}

async function alertAdmins(ctx: Ctx, caseId: number, actorId: number) {
  const admins = await ctx.db.select({ id: users.id, email: users.email }).from(users).where(and(eq(users.groupId, GROUP.ADMIN), isNull(users.deletedAt)));
  const text = `Child-safety case #${caseId} needs to be reported to NCMEC. Open Admin CP → Child safety.`;
  await notifyMany(
    ctx,
    admins.filter((a) => a.id !== actorId).map((a) => ({ userId: a.id, type: "moderation" as const, actorId, text })),
  );
  const settings = await getSettings(ctx);
  const link = `${siteUrl(ctx)}/admin/ncmec/${caseId}`;
  for (const a of admins) {
    await sendEmail(ctx, {
      to: a.email,
      subject: `[${settings.siteName}] Child-safety case #${caseId} needs action`,
      text: `A moderator has escalated a post as apparent child sexual abuse material.\n\nThe post is hidden and its files are preserved. Report it to the NCMEC CyberTipline without delay, then record the CyberTip report number on the case:\n\n${link}\n\nDo not forward this email or download the material outside the reporting process.`,
    }).catch((e) => console.error("NCMEC alert email failed", e));
  }
}

/* ─────────────── Admin case handling ─────────────── */

export function parseEvidence(c: NcmecCase): NcmecEvidence {
  return JSON.parse(c.evidence) as NcmecEvidence;
}

export async function listCases(ctx: Ctx, viewer: Viewer, status: "open" | "closed") {
  requireAdmin(viewer);
  return ctx.db
    .select({ c: ncmecCases, subject: users.username })
    .from(ncmecCases)
    .leftJoin(users, eq(users.id, ncmecCases.subjectUserId))
    .where(status === "open" ? eq(ncmecCases.status, "pending") : inArray(ncmecCases.status, ["filed", "declined", "destroyed"]))
    .orderBy(desc(ncmecCases.flaggedAt))
    .limit(200);
}

export async function pendingCaseCount(ctx: Ctx) {
  return (await ctx.db.select({ id: ncmecCases.id }).from(ncmecCases).where(eq(ncmecCases.status, "pending"))).length;
}

export async function getCase(ctx: Ctx, viewer: Viewer, id: number) {
  requireAdmin(viewer);
  const c = await ctx.db.select().from(ncmecCases).where(eq(ncmecCases.id, id)).get();
  if (!c) throw new NotFoundError("Case not found.");
  const ids = [c.flaggedBy, c.filedBy, c.handledBy].filter((x): x is number => !!x);
  const names = new Map((await ctx.db.select({ id: users.id, username: users.username }).from(users).where(inArray(users.id, ids))).map((u) => [u.id, u.username]));
  return { c, evidence: parseEvidence(c), names };
}

async function loadCase(ctx: Ctx, id: number, status: NcmecCase["status"]) {
  const c = await ctx.db.select().from(ncmecCases).where(eq(ncmecCases.id, id)).get();
  if (!c) throw new NotFoundError("Case not found.");
  if (c.status !== status) throw new AppError(`This case is ${c.status}, not ${status}.`);
  return c;
}

export const filedSchema = z.object({
  reportId: z
    .string()
    .trim()
    .regex(/^[0-9]{4,20}$/, "Enter the CyberTip report number NCMEC gave you (digits only)."),
});

/** Records that the report was filed. Starts the one-year preservation period. */
export async function markFiled(ctx: Ctx, viewer: Viewer, id: number, input: unknown) {
  requireAdmin(viewer);
  const { reportId } = filedSchema.parse(input);
  const c = await loadCase(ctx, id, "pending");
  const now = ctx.now();
  await runBatch(ctx.db, [
    ctx.db
      .update(ncmecCases)
      .set({ status: "filed", cybertipReportId: reportId, filedAt: now, filedBy: viewer.user!.id, preserveUntil: now + PRESERVE_DAYS * DAY, handledBy: viewer.user!.id, handledAt: now })
      .where(eq(ncmecCases.id, c.id)),
    auditStmt(ctx, viewer.user!.id, "ncmec.filed", "ncmec_case", c.id, { reportId }),
  ]);
}

export const declineSchema = z.object({ reason: z.string().trim().min(10, "Explain why this is not reportable (at least 10 characters).").max(1000) });

/**
 * Closes a case flagged by mistake. The post becomes an ordinary soft-deleted post (moderators can
 * then restore it) and its files go back to their original keys. A ban is not lifted automatically.
 */
export async function declineCase(ctx: Ctx, viewer: Viewer, id: number, input: unknown) {
  requireAdmin(viewer);
  const { reason } = declineSchema.parse(input);
  const c = await loadCase(ctx, id, "pending");
  const ev = parseEvidence(c);
  const now = ctx.now();
  for (const f of ev.files) if (f.preservedKey) await moveObject(ctx, f.preservedKey, f.originalKey);
  const stmts: Stmt[] = [
    ctx.db.update(posts).set({ status: "deleted", deletedAt: now, deletedBy: viewer.user!.id }).where(and(eq(posts.id, c.postId), eq(posts.status, HELD))),
    ...ev.files.filter((f) => f.preservedKey).map((f) => ctx.db.update(attachments).set({ r2Key: f.originalKey }).where(eq(attachments.id, f.attachmentId))),
    ctx.db.update(ncmecCases).set({ status: "declined", declineReason: reason, handledBy: viewer.user!.id, handledAt: now }).where(eq(ncmecCases.id, c.id)),
    auditStmt(ctx, viewer.user!.id, "ncmec.declined", "ncmec_case", c.id, { reason }),
  ];
  if (c.previousThreadStatus !== null) stmts.push(ctx.db.update(threads).set({ status: "deleted", deletedAt: now, deletedBy: viewer.user!.id }).where(and(eq(threads.id, c.threadId), eq(threads.status, HELD))));
  await runBatch(ctx.db, stmts);
  for (const f of ev.files) if (f.preservedKey) await ctx.env.UPLOADS.delete(f.preservedKey).catch(() => {});
}

/**
 * Permanently deletes the preserved material once the preservation period is over: the files, the
 * post (or the whole thread, if the opening post was reported) and the post text in the snapshot.
 * The case itself, with the CyberTip number and metadata, is kept as a record.
 */
export async function destroyEvidence(ctx: Ctx, viewer: Viewer, id: number) {
  requireAdmin(viewer);
  const c = await loadCase(ctx, id, "filed");
  if (!c.preserveUntil || ctx.now() < c.preserveUntil) throw new ForbiddenError("The preservation period has not ended yet.");
  const ev = parseEvidence(c);
  const keys = ev.files.map((f) => f.preservedKey).filter((k): k is string => !!k);
  if (keys.length) await ctx.env.UPLOADS.delete(keys);
  const thread = await ctx.db.select().from(threads).where(eq(threads.id, c.threadId)).get();
  const scrubbed: NcmecEvidence = { ...ev, post: { ...ev.post, content: "[destroyed]" }, files: ev.files.map((f) => ({ ...f, preservedKey: null })) };
  await runBatch(ctx.db, [
    c.previousThreadStatus !== null ? ctx.db.delete(threads).where(eq(threads.id, c.threadId)) : ctx.db.delete(posts).where(eq(posts.id, c.postId)),
    ctx.db.update(ncmecCases).set({ status: "destroyed", evidence: JSON.stringify(scrubbed), handledBy: viewer.user!.id, handledAt: ctx.now() }).where(eq(ncmecCases.id, c.id)),
    auditStmt(ctx, viewer.user!.id, "ncmec.destroyed", "ncmec_case", c.id),
  ]);
  if (thread) {
    if (c.previousThreadStatus === null) await recountThread(ctx, thread.id).catch(() => {});
    await recountForum(ctx, thread.forumId);
  }
  await recountUser(ctx, c.subjectUserId);
}

/**
 * One preserved file, for an admin attaching it to the CyberTipline report. Only while the case is
 * pending, and every access is written to the audit log.
 */
export async function preservedFile(ctx: Ctx, viewer: Viewer, caseId: number, attachmentId: number) {
  requireAdmin(viewer);
  const c = await loadCase(ctx, caseId, "pending");
  const f = parseEvidence(c).files.find((x) => x.attachmentId === attachmentId && x.preservedKey);
  if (!f) throw new NotFoundError("File not found.");
  const obj = await ctx.env.UPLOADS.get(f.preservedKey!);
  if (!obj) throw new NotFoundError("File not found.");
  await auditStmt(ctx, viewer.user!.id, "ncmec.file_access", "ncmec_case", c.id, { attachmentId }).run();
  return { obj, file: f };
}
