import { asc } from "drizzle-orm";
import { ActionForm, Field, SubmitButton } from "@/components/form";
import { wordFilters } from "@/db/schema";
import { getCsrfToken, getCtx, requireAdmin } from "@/server/next";
import { deleteWordFilterAction, saveWordFilterAction } from "../actions";

export const metadata = { title: "Word filters" };

export default async function AdminWordFiltersPage() {
  await requireAdmin();
  const [ctx, csrf] = await Promise.all([getCtx(), getCsrfToken()]);
  const list = await ctx.db.select().from(wordFilters).orderBy(asc(wordFilters.find));
  return (
    <>
      <h1 className="text-2xl font-bold">Word filters</h1>
      <p className="muted text-sm">
        Whole words are replaced, ignoring case, in new posts, thread titles, private messages, signatures and shouts. Put <code>*</code> at the start or end to match part of a word, for example <code>spam*</code> also matches "spammer".
      </p>
      <section className="card">
        <table className="w-full text-sm">
          <caption className="sr-only">Word filters</caption>
          <thead className="muted text-left text-xs uppercase">
            <tr>
              <th className="p-3">Word</th>
              <th className="p-3">Replacement</th>
              <th className="p-3">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {list.map((f) => (
              <tr key={f.id}>
                <td className="p-3 font-mono">{f.find}</td>
                <td className="p-3 font-mono">{f.replacement}</td>
                <td className="p-3 text-right">
                  <ActionForm action={deleteWordFilterAction} csrf={csrf}>
                    <input type="hidden" name="id" value={f.id} />
                    <SubmitButton className="btn btn-sm btn-danger">Remove</SubmitButton>
                  </ActionForm>
                </td>
              </tr>
            ))}
            {list.length === 0 && (
              <tr>
                <td colSpan={3} className="muted p-3">
                  No filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
      <section className="card" aria-labelledby="nf-h">
        <h2 id="nf-h" className="card-head">Add filter</h2>
        <div className="p-4">
          <ActionForm action={saveWordFilterAction} csrf={csrf} resetOnSuccess className="grid gap-x-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
            <Field name="find" label="Word" required maxLength={100} />
            <Field name="replacement" label="Replace with" defaultValue="****" maxLength={100} />
            <div className="mb-3">
              <SubmitButton>Add</SubmitButton>
            </div>
          </ActionForm>
        </div>
      </section>
    </>
  );
}
