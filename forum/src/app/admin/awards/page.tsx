import { ActionForm, Field, SubmitButton } from "@/components/form";
import type { Award } from "@/db/schema";
import { getCsrfToken, getCtx, requireAdmin } from "@/server/next";
import { listAwardsWithCounts } from "@/server/services/admin-config";
import { deleteAwardAction, saveAwardAction } from "../actions";

export const metadata = { title: "Awards" };

function AwardForm({ csrf, award }: { csrf: string; award?: Award }) {
  const sid = award ? `a${award.id}` : "new";
  return (
    <ActionForm action={saveAwardAction} csrf={csrf} encType="multipart/form-data" resetOnSuccess={!award} className="grid gap-x-3 md:grid-cols-[2fr_1fr_3fr] md:items-end">
      {award && <input type="hidden" name="id" value={award.id} />}
      <Field name="name" label="Name" defaultValue={award?.name} required maxLength={60} />
      <Field name="icon" label="Emoji" defaultValue={award?.icon ?? "🏆"} required maxLength={8} />
      <Field name="description" label="Description" defaultValue={award?.description} maxLength={300} />
      <div className="mb-3 md:col-span-2">
        <label htmlFor={`${sid}-image`} className="label">
          Image (optional, replaces the emoji; PNG/JPEG/GIF/WebP up to 256 KB)
        </label>
        <input id={`${sid}-image`} type="file" name="image" accept="image/png,image/jpeg,image/gif,image/webp" className="text-sm" />
      </div>
      <div className="mb-3">
        <SubmitButton>{award ? "Save" : "Create award"}</SubmitButton>
      </div>
    </ActionForm>
  );
}

export default async function AdminAwardsPage() {
  await requireAdmin();
  const [ctx, csrf] = await Promise.all([getCtx(), getCsrfToken()]);
  const list = await listAwardsWithCounts(ctx);
  return (
    <>
      <h1 className="text-2xl font-bold">Awards</h1>
      <p className="muted text-sm">Grant awards to members from their page under Members. Awards appear on profiles and next to posts.</p>
      <section className="card divide-y divide-[var(--border)]">
        {list.map((a) => (
          <div key={a.id} className="p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 font-semibold">
                {a.imageKey ? <img src={`/files/${a.imageKey}`} alt="" className="h-6 w-6" /> : <span aria-hidden>{a.icon}</span>}
                {a.name} <span className="muted text-xs font-normal">{a.holders} holder(s)</span>
              </span>
              <ActionForm action={deleteAwardAction} csrf={csrf}>
                <input type="hidden" name="id" value={a.id} />
                <SubmitButton className="btn btn-sm btn-danger" confirm={`Delete award “${a.name}”? It is removed from every holder.`}>
                  Delete
                </SubmitButton>
              </ActionForm>
            </div>
            <AwardForm csrf={csrf} award={a} />
          </div>
        ))}
        {list.length === 0 && <p className="muted p-4">No awards yet.</p>}
      </section>
      <section className="card" aria-labelledby="na-h">
        <h2 id="na-h" className="card-head">New award</h2>
        <div className="p-4">
          <AwardForm csrf={csrf} />
        </div>
      </section>
    </>
  );
}
