import Link from "next/link";
import { and, asc, gt } from "drizzle-orm";
import { users } from "@/db/schema";
import { ActionForm, SubmitButton } from "@/components/form";
import { Time } from "@/components/time";
import { getCtx, getCsrfToken, requireStaff } from "@/server/next";
import { listBans } from "@/server/services/discipline";
import { liftBanAction, unmuteAction } from "../actions";

export const metadata = { title: "Bans" };

export default async function BansPage() {
  await requireStaff();
  const [ctx, csrf] = await Promise.all([getCtx(), getCsrfToken()]);
  const [active, muted] = await Promise.all([
    listBans(ctx, true),
    ctx.db
      .select({ id: users.id, username: users.username, mutedUntil: users.mutedUntil })
      .from(users)
      .where(and(gt(users.mutedUntil, ctx.now())))
      .orderBy(asc(users.mutedUntil))
      .limit(200),
  ]);
  return (
    <>
      <h1 className="text-2xl font-bold">Bans & mutes</h1>
      <section className="card" aria-labelledby="ab-h">
        <h2 id="ab-h" className="card-head">Active bans ({active.length})</h2>
        <ul className="divide-y divide-[var(--border)] text-sm">
          {active.map(({ ban, username, by }) => (
            <li key={ban.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <div>
                <Link className="font-semibold hover:underline" href={`/mod/users/${ban.userId}`}>
                  {username}
                </Link>{" "}
                — {ban.reason}
                <div className="muted text-xs">
                  by {by ?? "system"} <Time ts={ban.createdAt} /> · {ban.expiresAt ? <>expires <Time ts={ban.expiresAt} mode="full" /></> : "permanent"}
                </div>
              </div>
              <ActionForm action={liftBanAction} csrf={csrf}>
                <input type="hidden" name="userId" value={ban.userId} />
                <SubmitButton className="btn btn-sm">Lift</SubmitButton>
              </ActionForm>
            </li>
          ))}
          {active.length === 0 && <li className="muted p-4">No active bans.</li>}
        </ul>
      </section>
      <section className="card" aria-labelledby="mu-h">
        <h2 id="mu-h" className="card-head">Muted members ({muted.length})</h2>
        <ul className="divide-y divide-[var(--border)] text-sm">
          {muted.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-2 p-3">
              <span>
                <Link className="font-semibold hover:underline" href={`/mod/users/${m.id}`}>
                  {m.username}
                </Link>{" "}
                <span className="muted text-xs">
                  until <Time ts={m.mutedUntil} mode="full" />
                </span>
              </span>
              <ActionForm action={unmuteAction} csrf={csrf}>
                <input type="hidden" name="userId" value={m.id} />
                <SubmitButton className="btn btn-sm">Unmute</SubmitButton>
              </ActionForm>
            </li>
          ))}
          {muted.length === 0 && <li className="muted p-4">Nobody is muted.</li>}
        </ul>
      </section>
    </>
  );
}
