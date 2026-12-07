import { apiError } from "@/server/api";
import { getCtx, getForumAccess, getViewer } from "@/server/next";
import { quotesFor } from "@/server/services/posts";

/** Quote BBCode for multi-quote (`?ids=1,2,3`). Read-only; hidden content is stripped. */
export async function GET(req: Request) {
  try {
    const ids = (new URL(req.url).searchParams.get("ids") ?? "").split(",").map(Number);
    const bbcode = await quotesFor(await getCtx(), await getViewer(), await getForumAccess(), ids);
    return Response.json({ bbcode });
  } catch (e) {
    return apiError(e);
  }
}
