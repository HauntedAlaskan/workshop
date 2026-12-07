import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { attachments } from "@/db/schema";
import { ActionForm, Field, SubmitButton } from "@/components/form";
import { BBEditor } from "@/components/editor";
import { Breadcrumbs } from "@/components/forum-list";
import { idSchema } from "@/lib/validation";
import { getCsrfToken, getCtx, getForumAccess, getSiteSettings, requireUser } from "@/server/next";
import { prefixesForForum } from "@/server/services/forum";
import { canEditPost, loadPostContext } from "@/server/services/posts";
import { editPostAction } from "../../../forum-actions";

export const metadata = { title: "Edit post" };

export default async function EditPostPage({ params }: { params: Promise<{ id: string }> }) {
  const idParse = idSchema.safeParse((await params).id);
  if (!idParse.success) notFound();
  const viewer = await requireUser(`/post/${idParse.data}/edit`);
  const [ctx, access, settings, csrf] = await Promise.all([getCtx(), getForumAccess(), getSiteSettings(), getCsrfToken()]);
  const row = await loadPostContext(ctx, idParse.data);
  if (!row || !access.get(row.thread.forumId).canRead) notFound();
  if (!canEditPost(ctx, viewer, access, row.post, row.thread, settings)) redirect(`/post/${row.post.id}`);
  const isFirst = row.thread.firstPostId === row.post.id;
  const [atts, prefixes] = await Promise.all([
    ctx.db.select().from(attachments).where(eq(attachments.postId, row.post.id)),
    isFirst ? prefixesForForum(ctx, row.thread.forumId) : Promise.resolve([]),
  ]);
  return (
    <div className="space-y-4">
      <Breadcrumbs items={[{ label: row.thread.title, href: `/thread/${row.thread.id}` }, { label: "Edit post" }]} />
      <section className="card">
        <h1 className="card-head text-lg">Edit post</h1>
        <div className="p-4">
          <ActionForm action={editPostAction} csrf={csrf}>
            <input type="hidden" name="postId" value={row.post.id} />
            {isFirst && (
              <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
                <div className="mb-3">
                  <label htmlFor="prefixId" className="label">
                    Prefix
                  </label>
                  <select id="prefixId" name="prefixId" className="input" defaultValue={row.thread.prefixId ?? ""}>
                    <option value="">(none)</option>
                    {prefixes.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <Field name="title" label="Thread title" required defaultValue={row.thread.title} maxLength={120} />
              </div>
            )}
            <BBEditor
              csrf={csrf}
              defaultValue={row.post.content}
              forumId={row.thread.forumId}
              canUpload={access.get(row.thread.forumId).canUpload && settings.attachmentsPerPost > 0}
              maxLength={settings.maxPostLength}
              rows={14}
              initialAttachments={atts.map((a) => ({ id: a.id, filename: a.filename, size: a.size, url: `/files/${a.r2Key}`, isImage: a.mime.startsWith("image/"), existing: true }))}
            />
            <Field name="reason" label="Edit reason (optional)" maxLength={200} />
            <SubmitButton>Save changes</SubmitButton>
          </ActionForm>
        </div>
      </section>
    </div>
  );
}
