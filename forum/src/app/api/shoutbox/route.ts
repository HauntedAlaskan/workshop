import { apiContext, apiError } from "@/server/api";
import { getCtx, getViewer } from "@/server/next";
import { deleteShout, postShout, recentShouts } from "@/server/services/shoutbox";

export async function GET() {
  try {
    const viewer = await getViewer();
    if (!viewer.perms.canViewBoard) return Response.json({ error: "Forbidden" }, { status: 403 });
    return Response.json({ shouts: await recentShouts(await getCtx(), 30) });
  } catch (e) {
    return apiError(e);
  }
}

export async function POST(req: Request) {
  try {
    const { ctx, viewer } = await apiContext(req);
    const shout = await postShout(ctx, viewer, await req.json());
    return Response.json({ shout });
  } catch (e) {
    return apiError(e);
  }
}

export async function DELETE(req: Request) {
  try {
    const { ctx, viewer } = await apiContext(req);
    await deleteShout(ctx, viewer, Number(new URL(req.url).searchParams.get("id")));
    return Response.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
