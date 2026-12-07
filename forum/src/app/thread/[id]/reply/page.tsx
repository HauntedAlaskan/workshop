import { notFound, redirect } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/form";
import { BBEditor } from "@/components/editor";
import { Breadcrumbs } from "@/components/forum-list";
import { idSchema } from "@/lib/validation";
import { getCsrfToken, getCtx, getForumAccess, getSiteSettings, getViewer, requireUser } from "@/server/next";
import { forumBreadcrumbs } from "@/server/services/forum";
import { getThreadView, quotesFor } from "@/server/services/posts";
import { replyAction } from "../../../forum-actions";

export const metadata = { title: "Reply" };

export default async function ReplyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ quote?: string }> }) {
  const idParse = idSchema.safeParse((await params).id);
  if (!idParse.success) notFound();
  await requireUser(`/thread/${idParse.data}/reply`);
  const [ctx, viewer, access, settings, csrf] = await Promise.all([getCtx(), getViewer(), getForumAccess(), getSiteSettings(), getCsrfToken()]);
  let view;
  try {
    view = await getThreadView(ctx, viewer, access, idParse.data, 1);
  } catch {
    notFound();
  }
  if (!view.canReply) redirect(`/thread/${view.thread.id}`);
  const quoteIds = ((await searchParams).quote ?? "").split(",").map(Number);
  const initial = await quotesFor(ctx, viewer, access, quoteIds);
  const crumbs = await forumBreadcrumbs(ctx, view.forum.id);
  return (
    <div className="space-y-4">
      <Breadcrumbs items={[...crumbs.map((c) => ({ label: c.title, href: `/forum/${c.id}` })), { label: view.thread.title, href: `/thread/${view.thread.id}` }, { label: "Reply" }]} />
      <section className="card">
        <h1 className="card-head text-lg">Reply to “{view.thread.title}”</h1>
        <div className="p-4">
          <ActionForm action={replyAction} csrf={csrf}>
            <input type="hidden" name="threadId" value={view.thread.id} />
            <BBEditor
              csrf={csrf}
              defaultValue={initial}
              forumId={view.forum.id}
              canUpload={access.get(view.forum.id).canUpload && settings.attachmentsPerPost > 0}
              maxLength={settings.maxPostLength}
              rows={14}
              autoFocus
            />
            <SubmitButton>Post reply</SubmitButton>
          </ActionForm>
        </div>
      </section>
    </div>
  );
}
