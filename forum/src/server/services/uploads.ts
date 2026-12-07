import { and, eq, isNull, lt } from "drizzle-orm";
import { attachments, posts, threads } from "@/db/schema";
import { HELD } from "@/lib/constants";
import { randomToken } from "@/lib/crypto";
import type { ForumAccess } from "@/lib/permissions";
import { AppError, ForbiddenError, NotFoundError, type Ctx } from "../ctx";
import { enforce } from "../ratelimit";
import { getSettings } from "../settings";
import { isStaff, type Viewer } from "../session";

export type ImageKind = "png" | "jpeg" | "gif" | "webp";
const IMAGE_MIME: Record<ImageKind, string> = { png: "image/png", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

/** Identifies an image by magic bytes (never trust the client's Content-Type or extension). */
export function sniffImage(b: Uint8Array): ImageKind | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "gif";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "webp";
  return null;
}

export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "file";
  const clean = base.normalize("NFKC").replace(/[^A-Za-z0-9._ -]/g, "_").replace(/\s+/g, "_").replace(/^\.+/, "").slice(0, 100);
  return clean || "file";
}

function extOf(name: string) {
  const m = name.toLowerCase().match(/\.([a-z0-9]{1,10})$/);
  return m ? m[1] : "";
}

const MAX_FILE_COUNT_PER_HOUR = 60;

export async function uploadAttachment(ctx: Ctx, viewer: Viewer, access: ForumAccess, file: File, forumId: number) {
  if (!viewer.user || viewer.perms.isBanned) throw new AppError("You need to be logged in.", 401);
  if (!access.get(forumId).canUpload) throw new ForbiddenError("You cannot upload attachments in this forum.");
  const settings = await getSettings(ctx);
  if (settings.attachmentsPerPost === 0) throw new ForbiddenError("Attachments are disabled.");
  await enforce(ctx.env.KV, `upload:${viewer.user.id}`, MAX_FILE_COUNT_PER_HOUR, 3600, ctx.now());
  if (!(file instanceof File) || file.size === 0) throw new AppError("No file uploaded.");
  if (file.size > settings.attachmentMaxBytes) throw new AppError(`File is too large (max ${Math.round(settings.attachmentMaxBytes / 1024)} KB).`);
  const filename = sanitizeFilename(file.name);
  const ext = extOf(filename);
  if (!settings.attachmentAllowedTypes.includes(ext)) throw new AppError(`File type .${ext || "?"} is not allowed. Allowed: ${settings.attachmentAllowedTypes.join(", ")}`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const img = sniffImage(bytes);
  const imageExts = ["png", "jpg", "jpeg", "gif", "webp"];
  if (imageExts.includes(ext) && !img) throw new AppError("That file is not a valid image.");
  const mime = img ? IMAGE_MIME[img] : "application/octet-stream";
  const key = `attachments/${viewer.user.id}/${randomToken(12)}/${filename}`;
  await ctx.env.UPLOADS.put(key, bytes, { httpMetadata: { contentType: mime } });
  return ctx.db
    .insert(attachments)
    .values({ userId: viewer.user.id, r2Key: key, filename, mime, size: bytes.length, createdAt: ctx.now() })
    .returning()
    .get();
}

/** Stores a validated image (avatar, banner, badge, award, logo) and returns its R2 key. */
export async function uploadImage(ctx: Ctx, prefix: "avatars" | "banners" | "badges" | "awards" | "logo", ownerId: number, file: File, maxBytes: number) {
  if (!(file instanceof File) || file.size === 0) throw new AppError("No file uploaded.");
  if (file.size > maxBytes) throw new AppError(`Image is too large (max ${Math.round(maxBytes / 1024)} KB).`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniffImage(bytes);
  if (!kind) throw new AppError("Upload a PNG, JPEG, GIF or WebP image.");
  const key = `${prefix}/${ownerId}/${randomToken(10)}.${kind === "jpeg" ? "jpg" : kind}`;
  await ctx.env.UPLOADS.put(key, bytes, { httpMetadata: { contentType: IMAGE_MIME[kind] } });
  return key;
}

export async function deleteObject(ctx: Ctx, key: string | null | undefined) {
  if (key) await ctx.env.UPLOADS.delete(key).catch(() => {});
}

const PUBLIC_PREFIXES = ["avatars/", "banners/", "badges/", "awards/", "logo/"];

/**
 * Authorises access to a stored object. Profile images are public; attachments require read
 * access to the post's forum (pending/deleted posts only for staff or the uploader).
 */
export async function authorizeFile(ctx: Ctx, viewer: Viewer, access: ForumAccess, key: string) {
  if (key.includes("..") || !/^[A-Za-z0-9/_.-]+$/.test(key)) throw new NotFoundError();
  if (PUBLIC_PREFIXES.some((p) => key.startsWith(p))) return { attachment: null };
  if (!key.startsWith("attachments/")) throw new NotFoundError();
  const att = await ctx.db.select().from(attachments).where(eq(attachments.r2Key, key)).get();
  if (!att) throw new NotFoundError();
  const own = viewer.user?.id === att.userId;
  if (!att.postId) {
    if (!own) throw new NotFoundError();
    return { attachment: att };
  }
  const row = await ctx.db
    .select({ post: posts, thread: threads })
    .from(posts)
    .innerJoin(threads, eq(threads.id, posts.threadId))
    .where(eq(posts.id, att.postId))
    .get();
  if (!row || !access.get(row.thread.forumId).canRead) throw new NotFoundError();
  if (row.post.status === HELD || row.thread.status === HELD) throw new NotFoundError(); // escalated to NCMEC
  const visible = row.post.status === "visible" && row.thread.status === "visible";
  if (!visible && !own && !isStaff(viewer)) throw new NotFoundError();
  return { attachment: att };
}

export async function pruneOrphanAttachments(ctx: Ctx) {
  const old = await ctx.db
    .select()
    .from(attachments)
    .where(and(isNull(attachments.postId), lt(attachments.createdAt, ctx.now() - 86400_000)))
    .limit(200);
  if (!old.length) return;
  await ctx.env.UPLOADS.delete(old.map((a) => a.r2Key));
  for (const a of old) await ctx.db.delete(attachments).where(eq(attachments.id, a.id)).run();
}
