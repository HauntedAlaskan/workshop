import { idSchema } from "@/lib/validation";
import { getCtx, getViewer } from "@/server/next";
import { preservedFile } from "@/server/services/ncmec";

/** A preserved file for an admin attaching it to a CyberTipline report. Never cached; every access is audited. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; attId: string }> }) {
  const p = await params;
  const caseId = idSchema.safeParse(p.id);
  const attId = idSchema.safeParse(p.attId);
  if (!caseId.success || !attId.success) return new Response("Not found", { status: 404 });
  try {
    const { obj, file } = await preservedFile(await getCtx(), await getViewer(), caseId.data, attId.data);
    return new Response(obj.body, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${file.filename.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
