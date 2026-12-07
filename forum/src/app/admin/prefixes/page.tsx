import { asc } from "drizzle-orm";
import { ActionForm, Field, SubmitButton } from "@/components/form";
import { threadPrefixes, type ThreadPrefix } from "@/db/schema";
import { getCsrfToken, getCtx, requireAdmin } from "@/server/next";
import { listStructure } from "@/server/services/admin-structure";
import { deletePrefixAction, savePrefixAction } from "../actions";

export const metadata = { title: "Thread prefixes" };

function PrefixForm({ csrf, prefix, forums }: { csrf: string; prefix?: ThreadPrefix; forums: { id: number; title: string }[] }) {
  const selected = new Set<number>(prefix?.forumIds ? (JSON.parse(prefix.forumIds) as number[]) : []);
  const sid = prefix ? `p${prefix.id}` : "new";
  return (
    <ActionForm action={savePrefixAction} csrf={csrf} resetOnSuccess={!prefix} className="grid gap-x-4 md:grid-cols-[1fr_auto_2fr] md:items-start">
      {prefix && <input type="hidden" name="id" value={prefix.id} />}
      <Field name="name" label="Name" defaultValue={prefix?.name} required maxLength={30} />
      <div className="mb-3">
        <label htmlFor={`${sid}-color`} className="label">
          Color
        </label>
        <input id={`${sid}-color`} type="color" name="color" defaultValue={prefix?.color ?? "#64748b"} className="h-10 w-16 rounded border border-[var(--border)] bg-transparent" />
      </div>
      <div className="mb-3">
        <label htmlFor={`${sid}-forums`} className="label">
          Forums (none selected = all forums)
        </label>
        <select id={`${sid}-forums`} name="forumIds" multiple size={Math.min(6, Math.max(3, forums.length))} className="input" defaultValue={[...selected].map(String)}>
          {forums.map((f) => (
            <option key={f.id} value={f.id}>
              {f.title}
            </option>
          ))}
        </select>
      </div>
      <div className="md:col-span-3">
        <SubmitButton>{prefix ? "Save" : "Create prefix"}</SubmitButton>
      </div>
    </ActionForm>
  );
}

export default async function AdminPrefixesPage() {
  await requireAdmin();
  const [ctx, csrf] = await Promise.all([getCtx(), getCsrfToken()]);
  const [list, { forums }] = await Promise.all([ctx.db.select().from(threadPrefixes).orderBy(asc(threadPrefixes.name)), listStructure(ctx)]);
  return (
    <>
      <h1 className="text-2xl font-bold">Thread prefixes</h1>
      <p className="muted text-sm">Prefixes are labels such as [Solved] or [Guide] that authors and moderators can put on a thread's title.</p>
      {list.map((p) => (
        <section key={p.id} className="card">
          <div className="card-head flex items-center justify-between">
            <span className="rounded px-2 py-0.5 text-xs font-semibold text-white" style={{ background: p.color }}>
              {p.name}
            </span>
            <ActionForm action={deletePrefixAction} csrf={csrf}>
              <input type="hidden" name="id" value={p.id} />
              <SubmitButton className="btn btn-sm btn-danger" confirm={`Delete prefix "${p.name}"? Threads using it lose the prefix.`}>
                Delete
              </SubmitButton>
            </ActionForm>
          </div>
          <div className="p-4">
            <PrefixForm csrf={csrf} prefix={p} forums={forums} />
          </div>
        </section>
      ))}
      {list.length === 0 && <p className="muted">No prefixes yet.</p>}
      <section className="card" aria-labelledby="np-h">
        <h2 id="np-h" className="card-head">New prefix</h2>
        <div className="p-4">
          <PrefixForm csrf={csrf} forums={forums} />
        </div>
      </section>
    </>
  );
}
