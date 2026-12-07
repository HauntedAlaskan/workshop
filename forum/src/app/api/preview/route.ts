import { z } from "zod";
import { renderBBCode } from "@/lib/bbcode";
import { apiContext, apiError } from "@/server/api";
import { enforce } from "@/server/ratelimit";
import { getSiteSettings } from "@/server/next";

/** Live BBCode preview. Rendered by the same sanitizing renderer used for saved posts. */
export async function POST(req: Request) {
  try {
    const { ctx, viewer } = await apiContext(req);
    if (!viewer.user) return Response.json({ error: "Log in to preview." }, { status: 401 });
    await enforce(ctx.env.KV, `preview:${viewer.user.id}`, 60, 60, ctx.now());
    const s = await getSiteSettings();
    const body = z.object({ content: z.string().max(s.maxPostLength + 1000) }).parse(await req.json());
    return Response.json({ html: renderBBCode(body.content, { canSeeHidden: true, mentions: true }) });
  } catch (e) {
    return apiError(e);
  }
}
