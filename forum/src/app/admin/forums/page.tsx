import Link from "next/link";
import { ActionForm, Field, SubmitButton } from "@/components/form";
import { getCsrfToken, getCtx, requireAdmin } from "@/server/next";
import { listStructure } from "@/server/services/admin-structure";
import type { Forum } from "@/db/schema";
import { deleteCategoryAction, saveCategoryAction, saveForumAction } from "../actions";

export const metadata = { title: "Forums & categories" };

export default async function AdminForumsPage() {
  await requireAdmin();
  const [ctx, csrf] = await Promise.all([getCtx(), getCsrfToken()]);
  const { categories, forums } = await listStructure(ctx);
  const children = (parentId: number | null, categoryId: number) => forums.filter((f) => f.parentId === parentId && (parentId !== null || f.categoryId === categoryId));
  const render = (f: Forum, depth: number): React.ReactNode => (
    <li key={f.id}>
      <div className="flex items-center gap-2 py-1.5" style={{ paddingLeft: depth * 20 }}>
        <span aria-hidden>{f.icon}</span>
        <Link className="link font-medium" href={`/admin/forums/${f.id}`}>
          {f.title}
        </Link>
        <span className="muted text-xs">
          order {f.sortOrder} · {f.threadCount} threads{f.isClosed ? " · closed" : ""}
        </span>
      </div>
      <ul>{children(f.id, f.categoryId).map((c) => render(c, depth + 1))}</ul>
    </li>
  );
  const flat: { id: number; title: string; depth: number }[] = [];
  const walk = (parentId: number | null, categoryId: number, depth: number) =>
    children(parentId, categoryId).forEach((f) => (flat.push({ id: f.id, title: f.title, depth }), walk(f.id, categoryId, depth + 1)));
  categories.forEach((c) => walk(null, c.id, 0));

  return (
    <>
      <h1 className="text-2xl font-bold">Forums & categories</h1>
      {categories.map((c) => (
        <section key={c.id} className="card" aria-labelledby={`cat-${c.id}`}>
          <details>
            <summary className="card-head flex cursor-pointer items-center justify-between">
              <span id={`cat-${c.id}`}>
                {c.title} <span className="muted text-xs font-normal">order {c.sortOrder} — click to edit</span>
              </span>
            </summary>
            <div className="flex flex-wrap items-end gap-3 p-4">
              <ActionForm action={saveCategoryAction} csrf={csrf} className="grid flex-1 gap-2 md:grid-cols-[2fr_3fr_100px_auto] md:items-end">
                <input type="hidden" name="id" value={c.id} />
                <Field name="title" label="Title" defaultValue={c.title} required maxLength={80} />
                <Field name="description" label="Description" defaultValue={c.description} maxLength={300} />
                <Field name="sortOrder" label="Order" type="number" defaultValue={c.sortOrder} />
                <div className="mb-3">
                  <SubmitButton className="btn">Save</SubmitButton>
                </div>
              </ActionForm>
              <ActionForm action={deleteCategoryAction} csrf={csrf} className="mb-3">
                <input type="hidden" name="id" value={c.id} />
                <SubmitButton className="btn btn-danger" confirm={`Delete category “${c.title}”? It must be empty.`}>
                  Delete
                </SubmitButton>
              </ActionForm>
            </div>
          </details>
          <ul className="px-4 pb-3 text-sm">{children(null, c.id).map((f) => render(f, 0))}</ul>
          {children(null, c.id).length === 0 && <p className="muted px-4 pb-3 text-sm">No forums in this category.</p>}
        </section>
      ))}

      <div className="grid gap-4 md:grid-cols-2">
        <section className="card" aria-labelledby="newcat-h">
          <h2 id="newcat-h" className="card-head">New category</h2>
          <div className="p-4">
            <ActionForm action={saveCategoryAction} csrf={csrf} resetOnSuccess>
              <Field name="title" label="Title" required maxLength={80} />
              <Field name="description" label="Description" maxLength={300} />
              <Field name="sortOrder" label="Order" type="number" defaultValue={0} />
              <SubmitButton>Create category</SubmitButton>
            </ActionForm>
          </div>
        </section>
        <section className="card" aria-labelledby="newforum-h">
          <h2 id="newforum-h" className="card-head">New forum</h2>
          <div className="p-4">
            <ActionForm action={saveForumAction} csrf={csrf}>
              <Field name="title" label="Title" required maxLength={80} />
              <Field name="description" label="Description" maxLength={500} />
              <Field name="icon" label="Icon (emoji)" defaultValue="💬" maxLength={8} />
              <div className="mb-3">
                <label htmlFor="nf-cat" className="label">
                  Category
                </label>
                <select id="nf-cat" name="categoryId" className="input" required>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="mb-3">
                <label htmlFor="nf-parent" className="label">
                  Parent forum (makes it a subforum)
                </label>
                <select id="nf-parent" name="parentId" className="input" defaultValue="">
                  <option value="">None (top level)</option>
                  {flat.map((f) => (
                    <option key={f.id} value={f.id}>
                      {"— ".repeat(f.depth)}
                      {f.title}
                    </option>
                  ))}
                </select>
              </div>
              <Field name="sortOrder" label="Order" type="number" defaultValue={0} />
              <SubmitButton>Create forum</SubmitButton>
            </ActionForm>
          </div>
        </section>
      </div>
    </>
  );
}
