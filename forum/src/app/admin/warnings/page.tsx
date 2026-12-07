import { ActionForm, Field, SubmitButton } from "@/components/form";
import type { WarningLevel } from "@/db/schema";
import { getCsrfToken, getCtx, requireAdmin } from "@/server/next";
import { warningLevelList } from "@/server/services/discipline";
import { deleteWarningLevelAction, saveWarningLevelAction } from "../actions";

export const metadata = { title: "Warning levels" };

const ACTION_LABEL = { mute: "Mute", temp_ban: "Temporary ban", perm_ban: "Permanent ban" } as const;

function LevelForm({ csrf, level }: { csrf: string; level?: WarningLevel }) {
  const sid = level ? `w${level.id}` : "new";
  return (
    <ActionForm action={saveWarningLevelAction} csrf={csrf} resetOnSuccess={!level} className="grid gap-x-3 md:grid-cols-[1fr_1fr_1fr_auto] md:items-end">
      {level && <input type="hidden" name="id" value={level.id} />}
      <Field name="points" label="Active points reached" type="number" defaultValue={level?.points ?? 10} required />
      <div className="mb-3">
        <label htmlFor={`${sid}-action`} className="label">
          Action
        </label>
        <select id={`${sid}-action`} name="action" className="input" defaultValue={level?.action ?? "mute"}>
          {Object.entries(ACTION_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>
      <Field name="durationHours" label="Duration in hours (not used for permanent bans)" type="number" defaultValue={level?.durationHours ?? ""} />
      <div className="mb-3">
        <SubmitButton>{level ? "Save" : "Add level"}</SubmitButton>
      </div>
    </ActionForm>
  );
}

export default async function AdminWarningLevelsPage() {
  await requireAdmin();
  const [ctx, csrf] = await Promise.all([getCtx(), getCsrfToken()]);
  const levels = await warningLevelList(ctx);
  return (
    <>
      <h1 className="text-2xl font-bold">Warning levels</h1>
      <p className="muted text-sm">
        When a warning brings a member’s active (unexpired, unrevoked) points to a level, the strongest level reached is applied automatically. Warning types and their points are chosen
        by moderators when warning.
      </p>
      <section className="card divide-y divide-[var(--border)]">
        {levels.map((l) => (
          <div key={l.id} className="p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold">
                {l.points} points → {ACTION_LABEL[l.action as keyof typeof ACTION_LABEL] ?? l.action}
                {l.durationHours ? ` for ${l.durationHours}h` : ""}
              </span>
              <ActionForm action={deleteWarningLevelAction} csrf={csrf}>
                <input type="hidden" name="id" value={l.id} />
                <SubmitButton className="btn btn-sm btn-danger" confirm="Delete this warning level?">
                  Delete
                </SubmitButton>
              </ActionForm>
            </div>
            <LevelForm csrf={csrf} level={l} />
          </div>
        ))}
        {levels.length === 0 && <p className="muted p-4">No automatic actions are configured.</p>}
      </section>
      <section className="card" aria-labelledby="nl-h">
        <h2 id="nl-h" className="card-head">New level</h2>
        <div className="p-4">
          <LevelForm csrf={csrf} />
        </div>
      </section>
    </>
  );
}
