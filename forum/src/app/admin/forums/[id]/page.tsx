import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, Field, SubmitButton } from "@/components/form";
import { idSchema } from "@/lib/validation";
import { FORUM_PERM_KEYS, ForumAccess } from "@/lib/permissions";
import { forumPermissions } from "@/db/schema";
import { getCsrfToken, getCtx, requireAdmin } from "@/server/next";
import { getForumPermissionRows, listStructure } from "@/server/services/admin-structure";
import { listGroups } from "@/server/services/admin-users";
import { deleteForumAction, saveForumAction, savePermissionsAction } from "../../actions";

export const metadata = { title: "Edit forum" };

const PERM_LABEL: Record<(typeof FORUM_PERM_KEYS)[number], string> = {
  canView: "View",
  canRead: "Read threads",
  canPostThread: "Post threads",
  canReply: "Reply",
  canUpload: "Upload",
};

export default async function EditForumPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const parsed = idSchema.safeParse((await params).id);
  if (!parsed.success) notFound();
  const [ctx, csrf] = await Promise.all([getCtx(), getCsrfToken()]);
  const [{ categories, forums }, groups, rows] = await Promise.all([listStructure(ctx), listGroups(ctx), getForumPermissionRows(ctx, parsed.data)]);
  const forum = forums.find((f) => f.id === parsed.data);
  if (!forum) notFound();
  const rowByGroup = new Map(rows.map((r) => [r.groupId, r]));
  // What each group gets when the row inherits: resolved through the parent chain.
  const allRows = await ctx.db.select().from(forumPermissions);
  const inherited = new Map(
    groups.map((g) => [g.id, new ForumAccess(forums, allRows.filter((r) => !(r.forumId === forum.id && r.groupId === g.id)), [g], g).get(forum.id)]),
  );
  // Descendants cannot become the parent.
  const descendants = new Set<number>([forum.id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of forums) if (f.parentId != null && descendants.has(f.parentId) && !descendants.has(f.id)) (descendants.add(f.id), (grew = true));
  }
  const parentOptions = forums.filter((f) => !descendants.has(f.id));
  const moveOptions = forums.filter((f) => f.id !== forum.id && !descendants.has(f.id));

  return (
    <>
      <nav className="muted text-sm" aria-label="Breadcrumb">
        <Link className="link" href="/admin/forums">
          Forums
        </Link>{" "}
        › {forum.title} ·{" "}
        <Link className="link" href={`/forum/${forum.id}`}>
          View forum
        </Link>
      </nav>
      <section className="card" aria-labelledby="ef-h">
        <h1 id="ef-h" className="card-head">
          Edit forum: {forum.title}
        </h1>
        <div className="p-4">
          <ActionForm action={saveForumAction} csrf={csrf} className="grid gap-x-4 md:grid-cols-2">
            <input type="hidden" name="id" value={forum.id} />
            <Field name="title" label="Title" defaultValue={forum.title} required maxLength={80} />
            <Field name="icon" label="Icon (emoji)" defaultValue={forum.icon} maxLength={8} />
            <div className="md:col-span-2">
              <Field name="description" label="Description" defaultValue={forum.description} maxLength={500} />
            </div>
            <div className="mb-3">
              <label htmlFor="ef-cat" className="label">
                Category
              </label>
              <select id="ef-cat" name="categoryId" className="input" defaultValue={forum.categoryId}>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="mb-3">
              <label htmlFor="ef-parent" className="label">
                Parent forum
              </label>
              <select id="ef-parent" name="parentId" className="input" defaultValue={forum.parentId ?? ""}>
                <option value="">None (top level)</option>
                {parentOptions.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.title}
                  </option>
                ))}
              </select>
            </div>
            <Field name="sortOrder" label="Display order" type="number" defaultValue={forum.sortOrder} />
            <label className="mb-3 flex items-center gap-2 self-end text-sm">
              <input type="checkbox" name="isClosed" defaultChecked={forum.isClosed} /> Closed (only staff can post)
            </label>
            <div className="md:col-span-2">
              <SubmitButton>Save forum</SubmitButton>
            </div>
          </ActionForm>
        </div>
      </section>

      <section className="card" aria-labelledby="perm-h">
        <h2 id="perm-h" className="card-head">Group permissions</h2>
        <div className="p-4">
          <p className="muted mb-3 text-sm">
            "Inherit" uses the parent forum's setting, or the group's global permissions at the top level. Administrators always have full access. A member's permissions are the union of
            their groups; Banned overrides everything.
          </p>
          <ActionForm action={savePermissionsAction} csrf={csrf}>
            <input type="hidden" name="forumId" value={forum.id} />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">Permissions per group for {forum.title}</caption>
                <thead className="muted text-left text-xs uppercase">
                  <tr>
                    <th className="p-2">Group</th>
                    <th className="p-2">Mode</th>
                    {FORUM_PERM_KEYS.map((k) => (
                      <th key={k} className="p-2 text-center">
                        {PERM_LABEL[k]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {groups.map((g) => {
                    const row = rowByGroup.get(g.id);
                    return (
                      <tr key={g.id}>
                        <th scope="row" className="p-2 text-left font-medium" style={g.color ? { color: g.color } : undefined}>
                          {g.name}
                          {g.isAdmin && <span className="muted text-xs"> (always full)</span>}
                        </th>
                        <td className="p-2">
                          <label className="sr-only" htmlFor={`g${g.id}_mode`}>
                            Mode for {g.name}
                          </label>
                          <select id={`g${g.id}_mode`} name={`g${g.id}_mode`} className="input py-1" defaultValue={row ? "custom" : "inherit"}>
                            <option value="inherit">Inherit</option>
                            <option value="custom">Custom</option>
                          </select>
                        </td>
                        {FORUM_PERM_KEYS.map((k) => (
                          <td key={k} className="p-2 text-center">
                            <input
                              type="checkbox"
                              name={`g${g.id}_${k}`}
                              defaultChecked={row ? row[k] : inherited.get(g.id)![k]}
                              aria-label={`${PERM_LABEL[k]} for ${g.name}`}
                            />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="muted my-2 text-xs">Checkboxes only apply to rows set to "Custom".</p>
            <SubmitButton>Save permissions</SubmitButton>
          </ActionForm>
        </div>
      </section>

      <section className="card border-red-500/40" aria-labelledby="del-h">
        <h2 id="del-h" className="card-head text-red-500">Delete forum</h2>
        <div className="p-4">
          <ActionForm action={deleteForumAction} csrf={csrf} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="id" value={forum.id} />
            <div>
              <label htmlFor="df-move" className="label">
                Move its threads and subforums to
              </label>
              <select id="df-move" name="moveTo" className="input" defaultValue="">
                <option value="">None (only if the forum is empty)</option>
                {moveOptions.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.title}
                  </option>
                ))}
              </select>
            </div>
            <SubmitButton className="btn btn-danger" confirm={`Delete "${forum.title}"?`}>
              Delete forum
            </SubmitButton>
          </ActionForm>
        </div>
      </section>
    </>
  );
}
