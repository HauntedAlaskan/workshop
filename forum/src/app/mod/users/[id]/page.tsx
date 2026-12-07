import Link from "next/link";
import { notFound } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { bans } from "@/db/schema";
import { idSchema } from "@/lib/validation";
import { ActionForm, Field, SubmitButton } from "@/components/form";
import { Avatar, UserLink } from "@/components/user";
import { Time } from "@/components/time";
import { getCtx, getCsrfToken, getGroupMap, requireStaff } from "@/server/next";
import { getProfileUser } from "@/server/services/profile";
import { ipLookupForUser, listWarnings, warningLevelList } from "@/server/services/discipline";
import { banAction, liftBanAction, muteAction, revokeWarningAction, unmuteAction, warnAction } from "../../actions";

export const metadata = { title: "Moderate member" };

export default async function ModUserPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ post?: string }> }) {
  const viewer = await requireStaff();
  const parsed = idSchema.safeParse((await params).id);
  if (!parsed.success) notFound();
  const postId = idSchema.safeParse((await searchParams).post);
  const [ctx, csrf, groups] = await Promise.all([getCtx(), getCsrfToken(), getGroupMap()]);
  const user = await getProfileUser(ctx, parsed.data).catch(() => null);
  if (!user || user.deletedAt) notFound();
  const [warns, banRows, levels, ips] = await Promise.all([
    listWarnings(ctx, user.id),
    ctx.db.select().from(bans).where(eq(bans.userId, user.id)).orderBy(desc(bans.createdAt)),
    warningLevelList(ctx),
    viewer.perms.isAdmin ? ipLookupForUser(ctx, viewer, user.id) : Promise.resolve(null),
  ]);
  const now = ctx.now();
  const group = groups.get(user.groupId);
  const activeBan = banRows.find((b) => !b.liftedAt);
  const muted = user.mutedUntil && user.mutedUntil > now;
  const targetIsStaff = group?.isAdmin || group?.isModerator;
  const canAct = user.id !== viewer.user.id && !group?.isAdmin && (!targetIsStaff || viewer.perms.isAdmin);

  return (
    <>
      <section className="card flex flex-wrap items-center gap-4 p-4">
        <Avatar user={user} size={56} />
        <div className="flex-1">
          <h1 className="text-xl font-bold">
            <UserLink id={user.id} username={user.username} group={group} />
          </h1>
          <p className="muted text-sm">
            {group?.name} · {user.postCount} posts · joined <Time ts={user.createdAt} mode="date" /> · <strong>{user.warningPoints}</strong> active warning points
            {muted && (
              <>
                {" "}
                · muted until <Time ts={user.mutedUntil} mode="full" />
              </>
            )}
          </p>
          {activeBan && (
            <p className="mt-1 text-sm text-red-500">
              Banned {activeBan.expiresAt ? <>until <Time ts={activeBan.expiresAt} mode="full" /></> : "permanently"}: {activeBan.reason}
            </p>
          )}
        </div>
      </section>

      {!canAct ? (
        <p className="card p-4 text-sm">You cannot moderate this member.</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <section className="card" aria-labelledby="warn-h">
            <h2 id="warn-h" className="card-head">Issue warning</h2>
            <div className="p-4">
              <ActionForm action={warnAction} csrf={csrf} resetOnSuccess>
                <input type="hidden" name="userId" value={user.id} />
                {postId.success && <input type="hidden" name="postId" value={postId.data} />}
                {postId.success && (
                  <p className="muted mb-2 text-xs">
                    For{" "}
                    <Link className="link" href={`/post/${postId.data}`}>
                      post #{postId.data}
                    </Link>
                  </p>
                )}
                <Field name="points" label="Points" type="number" required defaultValue={1} />
                <Field name="expiresDays" label="Expires after (days, 0 = never)" type="number" defaultValue={30} />
                <Field name="reason" label="Reason (shown to the member)" required maxLength={500} />
                <SubmitButton>Warn</SubmitButton>
              </ActionForm>
              {levels.length > 0 && (
                <p className="muted mt-3 text-xs">
                  Automatic actions:{" "}
                  {levels.map((l) => `${l.points} pts: ${l.action.replace("_", " ")}${l.durationHours ? ` (${l.durationHours}h)` : ""}`).join("; ")}
                </p>
              )}
            </div>
          </section>

          <section className="card" aria-labelledby="mute-h">
            <h2 id="mute-h" className="card-head">Mute</h2>
            <div className="p-4">
              <p className="muted mb-2 text-xs">Muted members can read but cannot post, message, shout or give reputation.</p>
              {muted ? (
                <ActionForm action={unmuteAction} csrf={csrf}>
                  <input type="hidden" name="userId" value={user.id} />
                  <SubmitButton>Remove mute</SubmitButton>
                </ActionForm>
              ) : (
                <ActionForm action={muteAction} csrf={csrf} resetOnSuccess>
                  <input type="hidden" name="userId" value={user.id} />
                  <Field name="hours" label="Hours" type="number" required defaultValue={24} />
                  <Field name="reason" label="Reason" required maxLength={500} />
                  <SubmitButton>Mute</SubmitButton>
                </ActionForm>
              )}
            </div>
          </section>

          <section className="card" aria-labelledby="ban-h">
            <h2 id="ban-h" className="card-head">Ban</h2>
            <div className="p-4">
              {activeBan && (
                <ActionForm action={liftBanAction} csrf={csrf} className="mb-4">
                  <input type="hidden" name="userId" value={user.id} />
                  <SubmitButton className="btn btn-primary">Lift ban</SubmitButton>
                </ActionForm>
              )}
              <ActionForm action={banAction} csrf={csrf} resetOnSuccess>
                <input type="hidden" name="userId" value={user.id} />
                <Field name="hours" label="Duration in hours (0 = permanent)" type="number" required defaultValue={0} />
                <Field name="reason" label="Reason (shown to the member)" required maxLength={500} />
                <SubmitButton className="btn btn-danger" confirm={`Ban ${user.username}?`}>
                  {activeBan ? "Replace ban" : "Ban"}
                </SubmitButton>
              </ActionForm>
            </div>
          </section>
        </div>
      )}

      <section className="card" aria-labelledby="wh-h">
        <h2 id="wh-h" className="card-head">Warnings ({warns.length})</h2>
        <ul className="divide-y divide-[var(--border)] text-sm">
          {warns.map(({ warning: w, issuer }) => {
            const active = !w.revokedAt && (!w.expiresAt || w.expiresAt > now);
            return (
              <li key={w.id} className="flex flex-wrap items-start justify-between gap-2 p-3">
                <div>
                  <strong>{w.points} pts</strong>: {w.reason}
                  {w.postId && (
                    <>
                      {" "}
                      (
                      <Link className="link" href={`/post/${w.postId}`}>
                        post
                      </Link>
                      )
                    </>
                  )}
                  <div className="muted text-xs">
                    by {issuer ?? "unknown"} <Time ts={w.createdAt} /> · {w.revokedAt ? "revoked" : w.expiresAt ? (active ? <>expires <Time ts={w.expiresAt} mode="date" /></> : "expired") : "never expires"}
                  </div>
                </div>
                {active && canAct && (
                  <ActionForm action={revokeWarningAction} csrf={csrf}>
                    <input type="hidden" name="warningId" value={w.id} />
                    <SubmitButton className="btn btn-sm">Revoke</SubmitButton>
                  </ActionForm>
                )}
              </li>
            );
          })}
          {warns.length === 0 && <li className="muted p-4">No warnings.</li>}
        </ul>
      </section>

      <section className="card" aria-labelledby="bh-h">
        <h2 id="bh-h" className="card-head">Ban history</h2>
        <ul className="divide-y divide-[var(--border)] text-sm">
          {banRows.map((b) => (
            <li key={b.id} className="p-3">
              {b.reason}
              <div className="muted text-xs">
                <Time ts={b.createdAt} /> · {b.expiresAt ? <>until <Time ts={b.expiresAt} mode="date" /></> : "permanent"} · {b.liftedAt ? <>lifted <Time ts={b.liftedAt} /></> : "active"}
              </div>
            </li>
          ))}
          {banRows.length === 0 && <li className="muted p-4">Never banned.</li>}
        </ul>
      </section>

      {ips && (
        <section className="card" aria-labelledby="ip-h">
          <h2 id="ip-h" className="card-head">IP addresses (admins only)</h2>
          <div className="space-y-3 p-4 text-sm">
            <p>Registration IP: {ips.registerIp ?? "unknown"}</p>
            <table className="w-full">
              <thead className="muted text-left text-xs uppercase">
                <tr>
                  <th className="py-1">IP</th>
                  <th className="py-1">Uses</th>
                  <th className="py-1">Actions</th>
                  <th className="py-1">Last</th>
                </tr>
              </thead>
              <tbody>
                {ips.logs.map((l) => (
                  <tr key={l.ip}>
                    <td className="py-1">
                      <Link className="link font-mono" href={`/mod/ip?ip=${encodeURIComponent(l.ip)}`}>
                        {l.ip}
                      </Link>
                    </td>
                    <td className="py-1">{l.n}</td>
                    <td className="py-1">{l.actions}</td>
                    <td className="py-1">
                      <Time ts={l.last} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {ips.shared.length > 0 && (
              <p>
                Other accounts on these IPs:{" "}
                {ips.shared.map((s, i) => (
                  <span key={`${s.id}-${s.ip}`}>
                    {i > 0 && ", "}
                    <Link className="link" href={`/mod/users/${s.id}`}>
                      {s.username}
                    </Link>{" "}
                    <span className="muted font-mono text-xs">({s.ip})</span>
                  </span>
                ))}
              </p>
            )}
          </div>
        </section>
      )}
    </>
  );
}
