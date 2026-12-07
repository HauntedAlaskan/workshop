import { notFound, redirect } from "next/navigation";
import { ActionForm, Field, SubmitButton, Turnstile } from "@/components/form";
import { BBEditor } from "@/components/editor";
import { Breadcrumbs } from "@/components/forum-list";
import { idSchema } from "@/lib/validation";
import { getCsrfToken, getCtx, getForumAccess, getSiteSettings, requireUser } from "@/server/next";
import { forumBreadcrumbs, getForum, prefixesForForum } from "@/server/services/forum";
import { isStaff } from "@/server/session";
import { createThreadAction } from "../../../forum-actions";

export const metadata = { title: "New thread" };

export default async function NewThreadPage({ params }: { params: Promise<{ id: string }> }) {
  const idParse = idSchema.safeParse((await params).id);
  if (!idParse.success) notFound();
  const viewer = await requireUser(`/forum/${idParse.data}/new`);
  const [ctx, access, settings, csrf] = await Promise.all([getCtx(), getForumAccess(), getSiteSettings(), getCsrfToken()]);
  const forum = await getForum(ctx, idParse.data);
  if (!forum || !access.get(forum.id).canView) notFound();
  const perms = access.get(forum.id);
  const staff = isStaff(viewer);
  if (!perms.canPostThread || (forum.isClosed && !staff)) redirect(`/forum/${forum.id}`);
  const [crumbs, prefixes] = await Promise.all([forumBreadcrumbs(ctx, forum.id), prefixesForForum(ctx, forum.id)]);

  return (
    <div className="space-y-4">
      <Breadcrumbs items={[...crumbs.map((c) => ({ label: c.title, href: `/forum/${c.id}` })), { label: "New thread" }]} />
      <section className="card">
        <h1 className="card-head text-lg">New thread in {forum.title}</h1>
        <div className="p-4">
          <ActionForm action={createThreadAction} csrf={csrf}>
            <input type="hidden" name="forumId" value={forum.id} />
            <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
              <div className="mb-3">
                <label htmlFor="prefixId" className="label">
                  Prefix
                </label>
                <select id="prefixId" name="prefixId" className="input" defaultValue="">
                  <option value="">(none)</option>
                  {prefixes.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <Field name="title" label="Title" required maxLength={120} minLength={3} />
            </div>
            <BBEditor csrf={csrf} forumId={forum.id} canUpload={perms.canUpload && settings.attachmentsPerPost > 0} maxLength={settings.maxPostLength} rows={14} />
            {staff && (
              <fieldset className="mb-3 flex flex-wrap gap-4 text-sm">
                <legend className="label">Moderator options</legend>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" name="sticky" /> Sticky
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" name="locked" /> Locked
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" name="announcement" /> Global announcement
                </label>
              </fieldset>
            )}
            <Turnstile siteKey={ctx.env.TURNSTILE_SITE_KEY} />
            <SubmitButton>Post thread</SubmitButton>
          </ActionForm>
        </div>
      </section>
    </div>
  );
}
