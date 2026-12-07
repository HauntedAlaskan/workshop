import Link from "next/link";
import { notFound } from "next/navigation";
import { idSchema, pageSchema } from "@/lib/validation";
import { Avatar, UserLink } from "@/components/user";
import { Time } from "@/components/time";
import { Pagination } from "@/components/pagination";
import { ActionForm, SubmitButton } from "@/components/form";
import { GiveRepForm } from "@/components/rep-form";
import { getCtx, getCsrfToken, getGroupMap, getSiteSettings, getViewer } from "@/server/next";
import { getProfileUser } from "@/server/services/profile";
import { listReputation, nextRepAllowedAt, repSummary } from "@/server/services/reputation";
import { deleteRepAction } from "@/app/member-actions";

export const metadata = { title: "Reputation" };

export default async function ReputationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ page?: string }> }) {
  const parsed = idSchema.safeParse((await params).id);
  if (!parsed.success) notFound();
  const page = pageSchema.parse((await searchParams).page);
  const [ctx, viewer, groups, settings, csrf] = await Promise.all([getCtx(), getViewer(), getGroupMap(), getSiteSettings(), getCsrfToken()]);
  if (!viewer.perms.canViewProfiles) return <div className="card p-6">You do not have permission to view member profiles.</div>;
  const user = await getProfileUser(ctx, parsed.data).catch(() => null);
  if (!user || user.deletedAt) notFound();
  const perPage = 25;
  const [summary, list, nextRep] = await Promise.all([
    repSummary(ctx, user.id),
    listReputation(ctx, user.id, page, perPage),
    viewer.user && viewer.user.id !== user.id ? nextRepAllowedAt(ctx, viewer.user.id, user.id) : Promise.resolve(null),
  ]);
  const staff = viewer.perms.isModerator || viewer.perms.isAdmin;
  const pages = Math.max(1, Math.ceil((summary.positive + summary.negative) / perPage));
  const canRep = !!viewer.user && viewer.user.id !== user.id && viewer.perms.canGiveRep && !viewer.perms.isBanned && viewer.user.postCount >= settings.repMinPostsToGive && !nextRep;

  return (
    <div className="space-y-4">
      <nav className="muted text-sm" aria-label="Breadcrumb">
        <Link className="link" href={`/user/${user.id}`}>
          {user.username}
        </Link>{" "}
        › Reputation
      </nav>
      <section className="card flex flex-wrap items-center gap-4 p-4">
        <Avatar user={user} size={64} />
        <div className="flex-1">
          <h1 className="text-xl font-bold">
            <UserLink id={user.id} username={user.username} group={groups.get(user.groupId)} />’s reputation
          </h1>
          <p className="text-sm">
            Total: <strong className={user.reputation > 0 ? "text-green-500" : user.reputation < 0 ? "text-red-500" : ""}>{user.reputation}</strong> ·{" "}
            <span className="text-green-500">+{summary.positive} positive</span> · <span className="text-red-500">−{summary.negative} negative</span>
          </p>
        </div>
      </section>

      {canRep && (
        <section className="card" aria-labelledby="give-h">
          <h2 id="give-h" className="card-head">Rate {user.username}</h2>
          <div className="p-4">
            <GiveRepForm csrf={csrf} toUserId={user.id} minComment={settings.repCommentMin} />
          </div>
        </section>
      )}
      {nextRep && (
        <p className="muted text-sm">
          You can rate {user.username} again <Time ts={nextRep} />.
        </p>
      )}

      <section className="card" aria-labelledby="hist-h">
        <h2 id="hist-h" className="card-head">History</h2>
        {list.rows.length === 0 ? (
          <p className="muted p-4 text-sm">No reputation received yet.</p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {list.rows.map((r) => (
              <li key={r.id} className="flex items-start gap-3 p-3 text-sm">
                <span
                  className={`mt-0.5 inline-flex h-7 w-9 shrink-0 items-center justify-center rounded font-bold ${r.value > 0 ? "bg-green-500/15 text-green-500" : "bg-red-500/15 text-red-500"}`}
                  aria-label={r.value > 0 ? "Positive" : "Negative"}
                >
                  {r.value > 0 ? "+1" : "−1"}
                </span>
                <div className="min-w-0 flex-1">
                  <div>
                    <UserLink id={r.fromUserId} username={r.fromUsername} group={groups.get(r.fromGroupId ?? 0)} />{" "}
                    <span className="muted text-xs">
                      · <Time ts={r.createdAt} />
                      {r.postId && (
                        <>
                          {" "}
                          · for{" "}
                          <Link className="link" href={`/post/${r.postId}`}>
                            this post
                          </Link>
                        </>
                      )}
                    </span>
                  </div>
                  <p className="mt-0.5 break-words">{r.comment}</p>
                </div>
                {staff && (
                  <ActionForm action={deleteRepAction} csrf={csrf}>
                    <input type="hidden" name="repId" value={r.id} />
                    <SubmitButton className="btn btn-sm btn-danger" confirm="Remove this reputation entry?">
                      Remove
                    </SubmitButton>
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <Pagination page={page} pages={pages} href={(p) => `/user/${user.id}/reputation?page=${p}`} />
    </div>
  );
}
