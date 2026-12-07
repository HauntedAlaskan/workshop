import { ActionForm, SubmitButton } from "@/components/form";
import { GroupBadge } from "@/components/user";
import { Time } from "@/components/time";
import { getCtx, getCsrfToken, requireUser } from "@/server/next";
import { listUpgrades, myUpgrades, PAYMENT_PROVIDERS } from "@/server/services/upgrades";
import { buyUpgradeAction } from "@/app/member-actions";

export const metadata = { title: "Account upgrades" };

export default async function UpgradesPage() {
  const viewer = await requireUser("/upgrades");
  const [ctx, csrf] = await Promise.all([getCtx(), getCsrfToken()]);
  const [list, mine] = await Promise.all([listUpgrades(ctx), myUpgrades(ctx, viewer.user.id)]);
  const activeById = new Map(mine.active.map((a) => [a.groupId, a]));
  const providers = PAYMENT_PROVIDERS.map((p) => ({ id: p.id, name: p.name, enabled: p.enabled(ctx.env) }));

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Account upgrades</h1>
      <p className="muted">
        Upgrades add a group to your account with extra perks. You have <strong>{viewer.user.credits.toLocaleString("en-US")}</strong> credits.
      </p>
      {!viewer.user.emailVerifiedAt && <p role="alert">Verify your email address before buying upgrades.</p>}

      <div className="grid gap-4 md:grid-cols-2">
        {list.map(({ upgrade, group }) => {
          const active = activeById.get(group.id);
          const permanent = viewer.user.groupId === group.id || (active && active.expiresAt == null);
          return (
            <section key={upgrade.id} className="card flex flex-col p-4" aria-labelledby={`up-${upgrade.id}`}>
              <div className="flex items-start justify-between gap-2">
                <h2 id={`up-${upgrade.id}`} className="text-lg font-bold">
                  {upgrade.title}
                </h2>
                <GroupBadge group={group} />
              </div>
              <p className="muted mt-1 flex-1 text-sm">{upgrade.description}</p>
              <p className="mt-3 text-sm">
                <strong>{upgrade.price.toLocaleString("en-US")} credits</strong> · {upgrade.durationDays ? `${upgrade.durationDays} days` : "Lifetime"}
              </p>
              {active && (
                <p className="mt-1 text-sm text-green-500">{active.expiresAt ? <>Active until <Time ts={active.expiresAt} mode="full" /></> : "Active permanently"}</p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                {permanent ? (
                  <span className="muted text-sm">You already have this group.</span>
                ) : (
                  providers.map((p) => (
                    <ActionForm key={p.id} action={buyUpgradeAction} csrf={csrf}>
                      <input type="hidden" name="upgradeId" value={upgrade.id} />
                      <input type="hidden" name="provider" value={p.id} />
                      {p.enabled ? (
                        <SubmitButton
                          className={p.id === "credits" ? "btn btn-primary" : "btn"}
                          confirm={p.id === "credits" ? `Spend ${upgrade.price} credits on "${upgrade.title}"?` : undefined}
                        >
                          {p.id === "credits" ? (active ? "Extend with credits" : "Buy with credits") : `Pay with ${p.name}`}
                        </SubmitButton>
                      ) : (
                        <button type="button" className="btn" disabled title="This payment method is not configured.">
                          {p.name}
                        </button>
                      )}
                    </ActionForm>
                  ))
                )}
              </div>
            </section>
          );
        })}
        {list.length === 0 && <p className="muted">No upgrades are available right now.</p>}
      </div>

      {mine.purchases.length > 0 && (
        <section className="card" aria-labelledby="purchases-h">
          <h2 id="purchases-h" className="card-head">Your purchases</h2>
          <ul className="divide-y divide-[var(--border)] text-sm">
            {mine.purchases.map((p) => (
              <li key={p.id} className="flex flex-wrap justify-between gap-2 p-3">
                <span>
                  {p.title ?? "Removed upgrade"} · {p.price} credits via {p.provider}
                </span>
                <span className="muted">
                  <Time ts={p.createdAt} mode="date" />
                  {p.expiresAt && (
                    <>
                      {" "}
                      until <Time ts={p.expiresAt} mode="date" />
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
