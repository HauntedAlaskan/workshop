import { notFound, redirect } from "next/navigation";
import { idSchema } from "@/lib/validation";
import { getCtx, getForumAccess, getViewer } from "@/server/next";
import { locatePost } from "@/server/services/posts";

/** Permalink: /post/123 redirects to /thread/<id>?page=<n>#pid123 */
export default async function PostPermalink({ params }: { params: Promise<{ id: string }> }) {
  const id = idSchema.safeParse((await params).id);
  if (!id.success) notFound();
  const loc = await locatePost(await getCtx(), await getViewer(), await getForumAccess(), id.data);
  if (!loc) notFound();
  redirect(`/thread/${loc.threadId}?page=${loc.page}#pid${id.data}`);
}
