import { asc } from "drizzle-orm";
import { ActionForm, Field, SubmitButton } from "@/components/form";
import { upgrades, type Group, type Upgrade } from "@/db/schema";
import { getCsrfToken, getCtx, requireAdmin } from "@/server/next";
import { listGroups } from "@/server/services/admin-users";
import { PAYMENT_PROVIDERS } from "@/server/services/upgrades";
import { disableUpgradeAction, saveUpgradeAction } from "../actions";

export const metadata = { title: "Upgrades" };

function UpgradeForm({ csrf, upgrade, groups }: { csrf: string; upgrade?: Upgrade; groups: Group[] }) {
  const sid = upgrade ? `u${upgrade.id}` : "new";
  return (
    <ActionForm action={saveUpgradeAction} csrf={csrf} resetOnSuccess={!upgrade} className="grid gap-x-3 md:grid-cols-3">
      {upgrade && <input type="hidden" name="id" value={upgrade.id} />}
      <Field name="title" label="Title" defaultValue={upgrade?.title} required maxLength={80} />
      <div className="mb-3">
        <label htmlFor={`${sid}-group`} className="label">
          Grants group
        </label>
        <select id={`${sid}-group`} name="groupId" className="input" defaultValue={upgrade?.groupId} required>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </div>
      <Field name="price" label="Price (credits)" type="number" defaultValue={upgrade?.price ?? 100} required />
      <div className="md:col-span-2">
        <Field name="description" label="Description" defaultValue={upgrade?.description} maxLength={500} />
      </div>
      <Field name="durationDays" label="Duration in days (blank = permanent)" type="number" defaultValue={upgrade?.durationDays ?? ""} />
      <Field name="sortOrder" label="Display order" type="number" defaultValue={upgrade?.sortOrder ?? 0} />
      <label className="mb-3 flex items-center gap-2 self-end text-sm">
        <input type="checkbox" name="isActive" defaultChecked={upgrade?.isActive ?? true} /> Available for purchase
      </label>
      <div className="mb-3 self-end">
        <SubmitButton>{upgrade ? "Save" : "Create upgrade"}</SubmitButton>
      </div>
    </ActionForm>
  );
}

export default async function AdminUpgradesPage() {
  await requireAdmin();
  const [ctx, csrf] = await Promise.all([getCtx(), getCsrfToken()]);
  const [list, allGroups] = await Promise.all([ctx.db.select().from(upgrades).orderBy(asc(upgrades.sortOrder), asc(upgrades.id)), listGroups(ctx)]);
  const groups = allGroups.filter((g) => !g.isAdmin && !g.isModerator && !g.isBanned);
  return (
    <>
      <h1 className="text-2xl font-bold">Upgrades</h1>
      <section className="card p-4 text-sm">
        <h2 className="mb-1 font-semibold">Payment providers</h2>
        <ul className="list-disc pl-5">
          {PAYMENT_PROVIDERS.map((p) => (
            <li key={p.id}>
              {p.name}: {p.enabled(ctx.env) ? "enabled" : "disabled"}
            </li>
          ))}
        </ul>
        <p className="muted mt-2 text-xs">
          Members pay with forum credits. The external payment provider is a disabled stub. To take real payments, implement <code>externalProvider</code> in{" "}
          <code>src/server/services/upgrades.ts</code> (see the README).
        </p>
      </section>
      <section className="card divide-y divide-[var(--border)]">
        {list.map((u) => (
          <div key={u.id} className="p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold">
                {u.title} {!u.isActive && <span className="muted text-xs font-normal">(inactive)</span>}
              </span>
              {u.isActive && (
                <ActionForm action={disableUpgradeAction} csrf={csrf}>
                  <input type="hidden" name="id" value={u.id} />
                  <SubmitButton className="btn btn-sm btn-danger" confirm={`Deactivate "${u.title}"? Existing purchases are kept.`}>
                    Deactivate
                  </SubmitButton>
                </ActionForm>
              )}
            </div>
            <UpgradeForm csrf={csrf} upgrade={u} groups={groups} />
          </div>
        ))}
        {list.length === 0 && <p className="muted p-4">No upgrades yet.</p>}
      </section>
      <section className="card" aria-labelledby="nu-h">
        <h2 id="nu-h" className="card-head">New upgrade</h2>
        <div className="p-4">
          <UpgradeForm csrf={csrf} groups={groups} />
        </div>
      </section>
    </>
  );
}
