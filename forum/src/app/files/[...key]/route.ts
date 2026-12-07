import { eq, sql } from "drizzle-orm";
import { attachments } from "@/db/schema";
import { getCtx, getForumAccess, getViewer } from "@/server/next";
import { authorizeFile } from "@/server/services/uploads";

const INLINE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/** Serves R2 objects with permission checks and safe headers (no sniffing, sandboxed, attachments downloaded). */
export async function GET(_req: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const { key: parts } = await params;
  const key = parts.map(decodeURIComponent).join("/");
  const ctx = await getCtx();
  let att: (typeof attachments.$inferSelect) | null = null;
  try {
    att = (await authorizeFile(ctx, await getViewer(), await getForumAccess(), key)).attachment;
  } catch {
    return new Response("Not found", { status: 404 });
  }
  const obj = await ctx.env.UPLOADS.get(key);
  if (!obj) return new Response("Not found", { status: 404 });
  const stored = obj.httpMetadata?.contentType ?? "application/octet-stream";
  const contentType = INLINE_TYPES.has(stored) ? stored : "application/octet-stream";
  const headers = new Headers({
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox",
    "Cache-Control": att ? "private, max-age=3600" : "public, max-age=86400",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  if (!INLINE_TYPES.has(contentType)) {
    const name = (att?.filename ?? key.split("/").pop() ?? "download").replace(/"/g, "");
    headers.set("Content-Disposition", `attachment; filename="${name}"`);
  }
  if (att) {
    ctx.waitUntil(
      ctx.db
        .update(attachments)
        .set({ downloads: sql`${attachments.downloads} + 1` })
        .where(eq(attachments.id, att.id))
        .run()
        .catch(() => {}),
    );
  }
  return new Response(obj.body, { headers });
}
