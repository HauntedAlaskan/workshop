import { ActionForm, Field, SubmitButton } from "@/components/form";
import type { Rank } from "@/db/schema";
import { getCsrfToken, getCtx, requireAdmin } from "@/server/next";
import { allRanks } from "@/server/services/profile";
import { deleteRankAction, saveRankAction } from "../actions";

export const metadata = { title: "Ranks" };

function RankForm({ csrf, rank }: { csrf: string; rank?: Rank }) {
  const sid = rank ? `r${rank.id}` : "new";
  return (
    <ActionForm action={saveRankAction} csrf={csrf} resetOnSuccess={!rank} className="grid gap-x-3 md:grid-cols-[2fr_1fr_1fr_auto_auto] md:items-end">
      {rank && <input type="hidden" name="id" value={rank.id} />}
      <Field name="title" label="Title" defaultValue={rank?.title} required maxLength={40} />
      <Field name="minPosts" label="Minimum posts" type="number" defaultValue={rank?.minPosts ?? 0} required />
      <Field name="stars" label="Stars (0 to 10)" type="number" defaultValue={rank?.stars ?? 1} required />
      <div className="mb-3">
        <label htmlFor={`${sid}-color`} className="label">
          Color
        </label>
        <div className="flex items-center gap-2">
          <input id={`${sid}-color`} type="color" name="color" defaultValue={rank?.color || "#f97316"} className="h-10 w-14 rounded border border-[var(--border)] bg-transparent" />
          <label className="flex items-center gap-1 text-xs">
            <input type="checkbox" name="noColor" defaultChecked={!rank?.color} /> none
          </label>
        </div>
      </div>
      <div className="mb-3">
        <SubmitButton>{rank ? "Save" : "Add rank"}</SubmitButton>
      </div>
    </ActionForm>
  );
}

export default async function AdminRanksPage() {
  await requireAdmin();
  const [ctx, csrf] = await Promise.all([getCtx(), getCsrfToken()]);
  const ranks = await allRanks(ctx);
  return (
    <>
      <h1 className="text-2xl font-bold">Ranks</h1>
      <p className="muted text-sm">A member's rank is the highest one whose minimum post count they have reached. It is shown under their name in posts.</p>
      <section className="card divide-y divide-[var(--border)]">
        {ranks.map((r) => (
          <div key={r.id} className="p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold" style={r.color ? { color: r.color } : undefined}>
                {r.title} <span aria-label={`${r.stars} stars`}>{"★".repeat(r.stars)}</span>
              </span>
              <ActionForm action={deleteRankAction} csrf={csrf}>
                <input type="hidden" name="id" value={r.id} />
                <SubmitButton className="btn btn-sm btn-danger" confirm={`Delete rank "${r.title}"?`}>
                  Delete
                </SubmitButton>
              </ActionForm>
            </div>
            <RankForm csrf={csrf} rank={r} />
          </div>
        ))}
        {ranks.length === 0 && <p className="muted p-4">No ranks yet.</p>}
      </section>
      <section className="card" aria-labelledby="nr-h">
        <h2 id="nr-h" className="card-head">New rank</h2>
        <div className="p-4">
          <RankForm csrf={csrf} />
        </div>
      </section>
    </>
  );
}
