import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { ActionForm, Field, SubmitButton } from "@/components/form";
import { Time } from "@/components/time";
import { awards, userSecondaryGroups, users } from "@/db/schema";
import { GROUP } from "@/lib/constants";
import { idSchema } from "@/lib/validation";
import { getCsrfToken, getCtx, getGroupMap, requireAdmin } from "@/server/next";
import { CREDIT_TYPE_LABEL, creditHistory } from "@/server/services/credits";
import { userAwardsList } from "@/server/services/profile";
import { adjustCreditsAdminAction, grantAwardAction, revokeAwardAction, updateUserAction, userOpAction } from "../../actions";

export const metadata = { title: "Edit member" };

const OPS: [string, string, string?][] = [
  ["resend_verification", "Resend verification email"],
  ["reset_2fa", "Disable two-factor authentication", "Disable 2FA for this member?"],
  ["logout_all", "Sign out everywhere"],
  ["remove_avatar", "Remove avatar and banner", "Remove this member’s avatar and banner?"],
];

export default async function AdminUserPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireAdmin();
  const parsed = idSchema.safeParse((await params).id);
  if (!parsed.success) notFound();
  const [ctx, csrf, groupMap] = await Promise.all([getCtx(), getCsrfToken(), getGroupMap()]);
  const u = await ctx.db.select().from(users).where(eq(users.id, parsed.data)).get();
  if (!u || u.deletedAt) notFound();
  const [secondary, myAwards, allAwards, credits] = await Promise.all([
    ctx.db.select().from(userSecondaryGroups).where(eq(userSecondaryGroups.userId, u.id)),
    userAwardsList(ctx, u.id),
    ctx.db.select().from(awards).orderBy(asc(awards.name)),
    creditHistory(ctx, u.id, 1, 10),
  ]);
  const secondaryIds = new Set(secondary.filter((s) => s.source === "admin").map((s) => s.groupId));
  const upgradeGroups = secondary.filter((s) => s.source !== "admin");
  const groups = [...groupMap.values()];
  const primaryOptions = groups.filter((g) => g.id !== GROUP.GUEST && (g.id !== GROUP.BANNED || u.groupId === GROUP.BANNED));
  const secondaryOptions = groups.filter((g) => g.id !== GROUP.GUEST && g.id !== GROUP.BANNED && g.id !== GROUP.UNVERIFIED && !upgradeGroups.some((s) => s.groupId === g.id));
  const isSelf = viewer.user.id === u.id;

  return (
    <>
      <nav className="muted text-sm" aria-label="Breadcrumb">
        <Link className="link" href="/admin/users">
          Members
        </Link>{" "}
        › {u.username} ·{" "}
        <Link className="link" href={`/user/${u.id}`}>
          Profile
        </Link>{" "}
        ·{" "}
        <Link className="link" href={`/mod/users/${u.id}`}>
          Warnings, mutes & bans
        </Link>
      </nav>
      <section className="card" aria-labelledby="eu-h">
        <h1 id="eu-h" className="card-head">
          Edit {u.username}
        </h1>
        <dl className="muted grid grid-cols-2 gap-2 px-4 pt-3 text-xs md:grid-cols-4">
          <div>
            <dt>Joined</dt>
            <dd>
              <Time ts={u.createdAt} />
            </dd>
          </div>
          <div>
            <dt>Last active</dt>
            <dd>{u.lastActiveAt ? <Time ts={u.lastActiveAt} /> : "never"}</dd>
          </div>
          <div>
            <dt>Posts / threads</dt>
            <dd>
              {u.postCount} / {u.threadCount}
            </dd>
          </div>
          <div>
            <dt>Reputation · credits · warning points</dt>
            <dd>
              {u.reputation} · {u.credits} · {u.warningPoints}
            </dd>
          </div>
          <div>
            <dt>Registration IP</dt>
            <dd>{u.registerIp ? <Link className="link" href={`/mod/ip?ip=${encodeURIComponent(u.registerIp)}`}>{u.registerIp}</Link> : "—"}</dd>
          </div>
          <div>
            <dt>Two-factor</dt>
            <dd>{u.totpEnabled ? "enabled" : "off"}</dd>
          </div>
          <div>
            <dt>Muted until</dt>
            <dd>{u.mutedUntil && u.mutedUntil > ctx.now() ? <Time ts={u.mutedUntil} /> : "—"}</dd>
          </div>
        </dl>
        <div className="p-4">
          <ActionForm action={updateUserAction} csrf={csrf} className="grid gap-x-4 md:grid-cols-2">
            <input type="hidden" name="id" value={u.id} />
            <Field name="username" label="Username" defaultValue={u.username} required maxLength={24} />
            <Field name="email" label="Email" type="email" defaultValue={u.email} required maxLength={254} />
            <div className="mb-3">
              <label htmlFor="eu-group" className="label">
                Primary group
              </label>
              <select id="eu-group" name="groupId" className="input" defaultValue={u.groupId}>
                {primaryOptions.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              {u.groupId === GROUP.BANNED && <p className="muted mt-1 text-xs">This member is banned. Lift the ban from the Mod CP to restore their previous group.</p>}
            </div>
            <Field name="displayTitle" label="Custom title (blank = from group or rank)" defaultValue={u.displayTitle} maxLength={60} />
            <div className="mb-3">
              <label htmlFor="eu-sec" className="label">
                Additional groups
              </label>
              <select id="eu-sec" name="secondaryGroupIds" multiple size={5} className="input" defaultValue={[...secondaryIds].map(String)}>
                {secondaryOptions.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              {upgradeGroups.length > 0 && (
                <p className="muted mt-1 text-xs">
                  From upgrades:{" "}
                  {upgradeGroups.map((s) => (
                    <span key={s.groupId}>
                      {groupMap.get(s.groupId)?.name}
                      {s.expiresAt ? (
                        <>
                          {" "}
                          (until <Time ts={s.expiresAt} />)
                        </>
                      ) : (
                        " (permanent)"
                      )}{" "}
                    </span>
                  ))}
                </p>
              )}
            </div>
            <label className="mb-3 flex items-center gap-2 self-start text-sm">
              <input type="checkbox" name="emailVerified" defaultChecked={!!u.emailVerifiedAt} /> Email address verified
            </label>
            <div className="mb-3 md:col-span-2">
              <label htmlFor="eu-bio" className="label">
                Bio (BBCode)
              </label>
              <textarea id="eu-bio" name="bio" rows={4} className="input" defaultValue={u.bio} maxLength={10000} />
            </div>
            <div className="mb-3 md:col-span-2">
              <label htmlFor="eu-sig" className="label">
                Signature (BBCode)
              </label>
              <textarea id="eu-sig" name="signature" rows={3} className="input" defaultValue={u.signature} maxLength={5000} />
            </div>
            <div className="md:col-span-2">
              <SubmitButton>Save member</SubmitButton>
            </div>
          </ActionForm>
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="card" aria-labelledby="ops-h">
          <h2 id="ops-h" className="card-head">Account actions</h2>
          <div className="flex flex-wrap gap-2 p-4">
            {OPS.filter(([op]) => op !== "resend_verification" || !u.emailVerifiedAt)
              .filter(([op]) => op !== "reset_2fa" || u.totpEnabled)
              .map(([op, label, confirm]) => (
                <ActionForm key={op} action={userOpAction} csrf={csrf}>
                  <input type="hidden" name="id" value={u.id} />
                  <input type="hidden" name="op" value={op} />
                  <SubmitButton className="btn btn-sm" confirm={confirm}>
                    {label}
                  </SubmitButton>
                </ActionForm>
              ))}
            {!isSelf && (
              <ActionForm action={userOpAction} csrf={csrf}>
                <input type="hidden" name="id" value={u.id} />
                <input type="hidden" name="op" value="delete" />
                <SubmitButton className="btn btn-sm btn-danger" confirm={`Permanently delete ${u.username}’s account? Their posts stay, attributed to a deleted member.`}>
                  Delete account
                </SubmitButton>
              </ActionForm>
            )}
          </div>
        </section>

        <section className="card" aria-labelledby="cr-h">
          <h2 id="cr-h" className="card-head">Credits ({u.credits})</h2>
          <div className="p-4">
            <ActionForm action={adjustCreditsAdminAction} csrf={csrf} resetOnSuccess className="grid gap-x-3 md:grid-cols-[120px_1fr_auto] md:items-end">
              <input type="hidden" name="id" value={u.id} />
              <Field name="amount" label="Amount (±)" type="number" required />
              <Field name="note" label="Reason" required maxLength={200} />
              <div className="mb-3">
                <SubmitButton>Apply</SubmitButton>
              </div>
            </ActionForm>
            <ul className="divide-y divide-[var(--border)] text-sm">
              {credits.rows.map((c) => (
                <li key={c.id} className="flex justify-between gap-2 py-1.5">
                  <span>
                    {CREDIT_TYPE_LABEL[c.type] ?? c.type}
                    {c.note ? <span className="muted"> — {c.note}</span> : null}
                  </span>
                  <span className={c.amount < 0 ? "text-red-500" : "text-green-500"}>
                    {c.amount > 0 ? "+" : ""}
                    {c.amount}
                  </span>
                </li>
              ))}
              {credits.rows.length === 0 && <li className="muted py-1.5">No credit history.</li>}
            </ul>
          </div>
        </section>
      </div>

      <section className="card" aria-labelledby="aw-h">
        <h2 id="aw-h" className="card-head">Awards</h2>
        <div className="p-4">
          <ul className="mb-3 divide-y divide-[var(--border)] text-sm">
            {myAwards.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-2 py-1.5">
                <span>
                  <span aria-hidden>{a.icon}</span> {a.name}
                  {a.reason && <span className="muted"> — {a.reason}</span>} <span className="muted text-xs">(<Time ts={a.createdAt} />)</span>
                </span>
                <ActionForm action={revokeAwardAction} csrf={csrf}>
                  <input type="hidden" name="userAwardId" value={a.id} />
                  <SubmitButton className="btn btn-sm" confirm={`Revoke “${a.name}”?`}>
                    Revoke
                  </SubmitButton>
                </ActionForm>
              </li>
            ))}
            {myAwards.length === 0 && <li className="muted py-1.5">No awards.</li>}
          </ul>
          {allAwards.length > 0 ? (
            <ActionForm action={grantAwardAction} csrf={csrf} resetOnSuccess className="grid gap-x-3 md:grid-cols-[1fr_2fr_auto] md:items-end">
              <input type="hidden" name="id" value={u.id} />
              <div className="mb-3">
                <label htmlFor="ga-award" className="label">
                  Award
                </label>
                <select id="ga-award" name="awardId" className="input">
                  {allAwards.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.icon} {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <Field name="reason" label="Reason (shown on the profile)" maxLength={200} />
              <div className="mb-3">
                <SubmitButton>Grant</SubmitButton>
              </div>
            </ActionForm>
          ) : (
            <p className="muted text-sm">
              <Link className="link" href="/admin/awards">
                Create an award
              </Link>{" "}
              first.
            </p>
          )}
        </div>
      </section>
    </>
  );
}
