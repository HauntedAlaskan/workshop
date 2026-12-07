import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/form";
import { Breadcrumbs, ForumTable } from "@/components/forum-list";
import { groupColorStyle, UserLink } from "@/components/user";
import { effectClass } from "@/lib/effects";
import { Shoutbox } from "@/components/shoutbox";
import { getCsrfToken, getCtx, getForumAccess, getGroupMap, getSiteSettings, getViewer } from "@/server/next";
import { boardStats, forumTree, unreadByForum, type ForumNode } from "@/server/services/forum";
import { usersByIds } from "@/server/services/posts";
import { newestMember, onlineUsers, trackPresence } from "@/server/services/activity";
import { recentShouts } from "@/server/services/shoutbox";
import { markAllReadAction } from "./forum-actions";

export default async function IndexPage() {
  const [ctx, viewer, access, groups, settings, csrf] = await Promise.all([getCtx(), getViewer(), getForumAccess(), getGroupMap(), getSiteSettings(), getCsrfToken()]);
  const tree = await forumTree(ctx, access);
  const all: ForumNode[] = [];
  const walk = (fs: ForumNode[]) => fs.forEach((f) => (all.push(f), walk(f.children)));
  tree.forEach((c) => walk(c.forums));
  const [unread, lastUsers, stats, online, newest, shouts] = await Promise.all([
    viewer.user ? unreadByForum(ctx, viewer.user) : Promise.resolve(new Map<number, number>()),
    usersByIds(ctx, all.map((f) => f.lastPostUserId ?? 0)),
    boardStats(ctx),
    onlineUsers(ctx, settings.onlineMinutes),
    newestMember(ctx),
    settings.shoutboxEnabled && viewer.perms.canViewBoard ? recentShouts(ctx, 30) : Promise.resolve([]),
  ]);
  ctx.waitUntil(trackPresence(ctx, viewer.user?.id ?? null, "index", viewer.user?.hideOnline).catch(() => {}));
  const staff = viewer.perms.isAdmin || viewer.perms.isModerator;
  const visibleOnline = online.members.filter((m) => !m.hideOnline || staff);

  return (
    <div className="space-y-5">
      <h1 className="sr-only">{settings.siteName} forums</h1>
      {!viewer.perms.canViewBoard ? (
        <div className="card p-6">You do not have permission to view the board.</div>
      ) : (
        <>
          {settings.shoutboxEnabled && (
            <Shoutbox
              csrf={csrf}
              initial={shouts}
              canShout={!!viewer.user && viewer.perms.canShout}
              canModerate={staff}
              maxLength={settings.shoutMaxLength}
              slowMode={settings.shoutSlowModeSeconds}
            />
          )}
          {tree.map((cat) => (
            <section key={cat.id} className="card overflow-hidden" aria-labelledby={`cat-${cat.id}`}>
              <div className="card-head">
                <h2 id={`cat-${cat.id}`}>{cat.title}</h2>
                {cat.description && <p className="muted text-xs font-normal">{cat.description}</p>}
              </div>
              <ForumTable forums={cat.forums} unread={unread} users={lastUsers} groups={groups} caption={cat.title} />
            </section>
          ))}
          {tree.length === 0 && <div className="card p-6">No forums yet.</div>}
        </>
      )}

      {viewer.user && (
        <div className="flex justify-end">
          <ActionForm action={markAllReadAction} csrf={csrf}>
            <SubmitButton className="btn btn-sm">Mark all forums read</SubmitButton>
          </ActionForm>
        </div>
      )}

      <section className="card" aria-labelledby="stats-h">
        <h2 id="stats-h" className="card-head">Board statistics</h2>
        <div className="grid gap-4 p-4 text-sm md:grid-cols-2">
          <div>
            <h3 className="mb-1 font-semibold">
              <Link className="hover:underline" href="/online">
                Who&apos;s online
              </Link>
            </h3>
            <p className="muted mb-1">
              {online.total} online in the last {settings.onlineMinutes} minutes: {visibleOnline.length} members, {online.guests} guests.
            </p>
            <p>
              {visibleOnline.length === 0 && <span className="muted">No members online.</span>}
              {visibleOnline.map((m, i) => (
                <span key={m.key}>
                  {i > 0 && ", "}
                  <UserLink id={m.userId} username={m.username} group={groups.get(m.groupId ?? 0)} />
                  {m.hideOnline && <span className="muted">*</span>}
                </span>
              ))}
            </p>
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              {[...groups.values()]
                .filter((g) => !g.isBanned && g.color)
                .map((g) => (
                  <span key={g.id} className={`${g.styleBold ? "font-bold" : ""} ${g.styleItalic ? "italic" : ""} ${effectClass(g.nameEffect)}`} style={groupColorStyle(g.color)} data-text={g.name}>
                    {g.name}
                  </span>
                ))}
            </div>
          </div>
          <div>
            <h3 className="mb-1 font-semibold">Statistics</h3>
            <p>
              <strong>{stats.threads}</strong> threads · <strong>{stats.posts}</strong> posts · <strong>{stats.users}</strong> members
            </p>
            {newest && (
              <p className="mt-1">
                Welcome to our newest member, <UserLink id={newest.id} username={newest.username} group={groups.get(newest.groupId)} />!
              </p>
            )}
          </div>
        </div>
      </section>
      <Breadcrumbs items={[]} />
    </div>
  );
}
