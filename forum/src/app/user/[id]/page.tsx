import Link from "next/link";
import { notFound } from "next/navigation";
import { renderBBCode, toPlainText } from "@/lib/bbcode";
import { idSchema } from "@/lib/validation";
import { Avatar, GroupBadge, TitleText, UserLink } from "@/components/user";
import { Time } from "@/components/time";
import { getCtx, getCsrfToken, getForumAccess, getGroupMap, getSiteSettings, getViewer } from "@/server/next";
import { profileView, memberLastActive } from "@/server/services/profile";
import { nextRepAllowedAt, repSummary } from "@/server/services/reputation";
import { GiveRepForm } from "@/components/rep-form";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return { title: "Member" };
  const ctx = await getCtx();
  const { getProfileUser } = await import("@/server/services/profile");
  const u = await getProfileUser(ctx, id.data).catch(() => null);
  return { title: u && !u.deletedAt ? `${u.username}'s profile` : "Member" };
}

export default async function ProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = idSchema.safeParse((await params).id);
  if (!parsed.success) notFound();
  const [ctx, viewer, access, groups, settings] = await Promise.all([getCtx(), getViewer(), getForumAccess(), getGroupMap(), getSiteSettings()]);
  if (!viewer.perms.canViewProfiles) return <div className="card p-6">You do not have permission to view member profiles.</div>;
  const view = await profileView(ctx, access, parsed.data).catch(() => null);
  if (!view || view.user.deletedAt) notFound();
  const { user, rank, awards, secondary, recent } = view;
  const group = groups.get(user.groupId);
  const staff = viewer.perms.isModerator || viewer.perms.isAdmin;
  const isMe = viewer.user?.id === user.id;
  const [summary, nextRep, csrf] = await Promise.all([
    repSummary(ctx, user.id),
    viewer.user && !isMe ? nextRepAllowedAt(ctx, viewer.user.id, user.id) : Promise.resolve(null),
    getCsrfToken(),
  ]);
  const lastActive = memberLastActive(viewer, user);
  const bioHtml = user.bio ? renderBBCode(user.bio, { canSeeHidden: false, disallow: ["hide"], mentions: true }) : "";
  const sigHtml = user.signature && group?.canUseSignature !== false ? renderBBCode(user.signature, { canSeeHidden: false, disallow: ["hide", "quote", "spoiler", "code", "list"] }) : "";
  const canRep = !!viewer.user && !isMe && viewer.perms.canGiveRep && !viewer.perms.isBanned;

  return (
    <div className="space-y-4">
      <section className="card overflow-hidden">
        <div
          className="h-36 bg-gradient-to-r from-[var(--accent)]/40 to-[var(--panel-2)] bg-cover bg-center md:h-48"
          style={user.bannerKey ? { backgroundImage: `url(/files/${user.bannerKey})` } : undefined}
          role="img"
          aria-label={user.bannerKey ? `${user.username}'s banner` : undefined}
        />
        <div className="flex flex-wrap items-end gap-4 px-4 pb-4">
          <div className="-mt-12 rounded-lg border-4 border-[var(--panel)] bg-[var(--panel)]">
            <Avatar user={user} size={96} />
          </div>
          <div className="min-w-0 flex-1 pt-2">
            <h1 className="text-2xl font-bold">
              <UserLink id={user.id} username={user.username} group={group} />
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
              {group && <GroupBadge group={group} />}
              {secondary.map((gid) => {
                const g = groups.get(gid);
                return g ? <GroupBadge key={gid} group={g} /> : null;
              })}
              {user.displayTitle && <TitleText text={user.displayTitle} group={group} className="muted" />}
              {rank && (
                <span title={`Rank: ${rank.title}`} style={rank.color ? { color: rank.color } : undefined}>
                  {rank.title} <span className="text-amber-400" aria-label={`${rank.stars} stars`}>{"★".repeat(Math.min(rank.stars, 10))}</span>
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {isMe && (
              <Link className="btn" href="/settings">
                Edit profile
              </Link>
            )}
            {viewer.user && !isMe && viewer.perms.canUsePm && user.allowPms && (
              <Link className="btn btn-primary" href={`/messages/new?to=${encodeURIComponent(user.username)}`}>
                Send message
              </Link>
            )}
            {viewer.user && !isMe && viewer.perms.canTransferCredits && (
              <Link className="btn" href={`/credits?to=${encodeURIComponent(user.username)}`}>
                Send credits
              </Link>
            )}
            {viewer.user && !isMe && (
              <Link className="btn" href={`/report?type=user&id=${user.id}`}>
                ⚑ Report
              </Link>
            )}
            {staff && !isMe && (
              <Link className="btn" href={`/mod/users/${user.id}`}>
                Moderate
              </Link>
            )}
          </div>
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-[280px_1fr]">
        <aside className="space-y-4">
          <section className="card" aria-labelledby="stats-h">
            <h2 id="stats-h" className="card-head">Statistics</h2>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 p-4 text-sm">
              <dt className="muted">Joined</dt>
              <dd><Time ts={user.createdAt} mode="date" /></dd>
              <dt className="muted">Last active</dt>
              <dd>{lastActive ? <Time ts={lastActive} /> : <span className="muted">Hidden</span>}</dd>
              <dt className="muted">Posts</dt>
              <dd>
                <Link className="link" href={`/search?author=${encodeURIComponent(user.username)}`}>
                  {user.postCount.toLocaleString("en-US")}
                </Link>
              </dd>
              <dt className="muted">Threads</dt>
              <dd>{user.threadCount.toLocaleString("en-US")}</dd>
              <dt className="muted">Reputation</dt>
              <dd>
                <Link href={`/user/${user.id}/reputation`} className={`font-semibold hover:underline ${user.reputation > 0 ? "text-green-500" : user.reputation < 0 ? "text-red-500" : ""}`}>
                  {user.reputation}
                </Link>{" "}
                <span className="muted text-xs">
                  (+{summary.positive} / −{summary.negative})
                </span>
              </dd>
              <dt className="muted">Credits</dt>
              <dd>{user.credits.toLocaleString("en-US")}</dd>
              {user.location && (
                <>
                  <dt className="muted">Location</dt>
                  <dd className="break-words">{user.location}</dd>
                </>
              )}
              {user.website && (
                <>
                  <dt className="muted">Website</dt>
                  <dd className="truncate">
                    <a className="link" href={user.website} rel="nofollow ugc noopener noreferrer" target="_blank">
                      {user.website.replace(/^https?:\/\//, "")}
                    </a>
                  </dd>
                </>
              )}
              {staff && (
                <>
                  <dt className="muted">Warning points</dt>
                  <dd>{user.warningPoints}</dd>
                </>
              )}
            </dl>
          </section>

          <section className="card" aria-labelledby="awards-h">
            <h2 id="awards-h" className="card-head">Awards ({awards.length})</h2>
            {awards.length === 0 ? (
              <p className="muted p-4 text-sm">No awards yet.</p>
            ) : (
              <ul className="space-y-2 p-4">
                {awards.map((a) => (
                  <li key={a.id} className="flex items-start gap-2 text-sm">
                    {a.imageKey ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={`/files/${a.imageKey}`} alt="" className="h-6 w-6" />
                    ) : (
                      <span aria-hidden className="text-xl leading-none">{a.icon}</span>
                    )}
                    <div>
                      <div className="font-semibold" title={a.description}>{a.name}</div>
                      {a.reason && <div className="muted text-xs">{a.reason}</div>}
                      <div className="muted text-xs"><Time ts={a.createdAt} mode="date" /></div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>

        <div className="min-w-0 space-y-4">
          <section className="card" aria-labelledby="about-h">
            <h2 id="about-h" className="card-head">About</h2>
            <div className="p-4">{bioHtml ? <div className="bbcode" dangerouslySetInnerHTML={{ __html: bioHtml }} /> : <p className="muted text-sm">This member has not written a bio.</p>}</div>
            {sigHtml && (
              <div className="border-t border-[var(--border)] p-4">
                <h3 className="muted mb-1 text-xs uppercase">Signature</h3>
                <div className="bbcode text-sm" dangerouslySetInnerHTML={{ __html: sigHtml }} />
              </div>
            )}
          </section>

          {canRep && (
            <section className="card" aria-labelledby="rep-h">
              <h2 id="rep-h" className="card-head">Give reputation</h2>
              <div className="p-4">
                {nextRep ? (
                  <p className="muted text-sm">
                    You rated {user.username} recently. You can rate them again <Time ts={nextRep} />.
                  </p>
                ) : viewer.user!.postCount < settings.repMinPostsToGive ? (
                  <p className="muted text-sm">You need {settings.repMinPostsToGive} posts before you can give reputation.</p>
                ) : (
                  <GiveRepForm csrf={csrf} toUserId={user.id} minComment={settings.repCommentMin} />
                )}
              </div>
            </section>
          )}

          <section className="card" aria-labelledby="recent-h">
            <h2 id="recent-h" className="card-head">Recent activity</h2>
            {recent.length === 0 ? (
              <p className="muted p-4 text-sm">No recent posts.</p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {recent.map((r) => (
                  <li key={r.postId} className="p-3 text-sm">
                    <div>
                      <span className="muted">{r.isFirst ? "Started " : "Replied to "}</span>
                      <Link className="font-semibold hover:underline" href={`/post/${r.postId}`}>
                        {r.title}
                      </Link>{" "}
                      <span className="muted text-xs">
                        · <Time ts={r.createdAt} />
                      </span>
                    </div>
                    <p className="muted mt-1 line-clamp-2">{toPlainText(r.content).slice(0, 240)}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
