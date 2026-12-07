import Link from "next/link";
import { and, gt, inArray, isNull } from "drizzle-orm";
import { forums, threads, users } from "@/db/schema";
import { UserLink } from "@/components/user";
import { Time } from "@/components/time";
import { getCtx, getForumAccess, getGroupMap, getSiteSettings, getViewer } from "@/server/next";
import { onlineUsers } from "@/server/services/activity";

export const metadata = { title: "Who's online" };

export default async function OnlinePage() {
  const [ctx, viewer, access, groups, settings] = await Promise.all([getCtx(), getViewer(), getForumAccess(), getGroupMap(), getSiteSettings()]);
  const staff = viewer.perms.isModerator || viewer.perms.isAdmin;
  const since = ctx.now() - settings.onlineMinutes * 60_000;
  const online = await onlineUsers(ctx, settings.onlineMinutes);

  // Members active on pages that do not record a location still count as online.
  const seen = new Set(online.members.map((m) => m.userId));
  const extra = await ctx.db
    .select({ userId: users.id, username: users.username, groupId: users.groupId, hideOnline: users.hideOnline, updatedAt: users.lastActiveAt })
    .from(users)
    .where(and(gt(users.lastActiveAt, since), isNull(users.deletedAt)))
    .limit(500);
  const rows = [
    ...online.members.map((m) => ({ userId: m.userId!, username: m.username!, groupId: m.groupId ?? 0, hidden: m.hideOnline || m.location.startsWith("hidden:"), location: m.location.replace(/^hidden:/, ""), updatedAt: m.updatedAt })),
    ...extra.filter((e) => !seen.has(e.userId)).map((e) => ({ userId: e.userId, username: e.username, groupId: e.groupId, hidden: e.hideOnline, location: "", updatedAt: e.updatedAt ?? 0 })),
  ].sort((a, b) => b.updatedAt - a.updatedAt);

  const forumIds = new Set<number>();
  const threadIds = new Set<number>();
  for (const r of rows) {
    const [kind, id] = r.location.split(":");
    if (kind === "forum" && Number(id)) forumIds.add(Number(id));
    if (kind === "thread" && Number(id)) threadIds.add(Number(id));
  }
  const [forumRows, threadRows] = await Promise.all([
    forumIds.size ? ctx.db.select({ id: forums.id, title: forums.title }).from(forums).where(inArray(forums.id, [...forumIds])) : [],
    threadIds.size ? ctx.db.select({ id: threads.id, title: threads.title, forumId: threads.forumId, status: threads.status }).from(threads).where(inArray(threads.id, [...threadIds])) : [],
  ]);
  const forumTitle = new Map(forumRows.map((f) => [f.id, f.title]));
  const threadInfo = new Map(threadRows.map((t) => [t.id, t]));
  const describe = (loc: string) => {
    const [kind, raw] = loc.split(":");
    const id = Number(raw);
    if (kind === "index") return <>Viewing the board index</>;
    if (kind === "forum" && access.get(id).canView && forumTitle.has(id))
      return (
        <>
          Viewing forum{" "}
          <Link className="link" href={`/forum/${id}`}>
            {forumTitle.get(id)}
          </Link>
        </>
      );
    const t = threadInfo.get(id);
    if (kind === "thread" && t && t.status === "visible" && access.get(t.forumId).canRead)
      return (
        <>
          Reading{" "}
          <Link className="link" href={`/thread/${id}`}>
            {t.title}
          </Link>
        </>
      );
    return <span className="muted">Browsing the forum</span>;
  };
  const visible = rows.filter((r) => !r.hidden || staff || r.userId === viewer.user?.id);
  const hiddenCount = rows.length - visible.length;

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Who&apos;s online</h1>
      <p className="muted text-sm">
        {rows.length} {rows.length === 1 ? "member" : "members"} ({hiddenCount} hidden) and {online.guests} {online.guests === 1 ? "guest" : "guests"} active in the last {settings.onlineMinutes} minutes.
      </p>
      <section className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="muted text-left text-xs uppercase">
            <tr>
              <th className="p-3">Member</th>
              <th className="p-3">Last seen</th>
              <th className="p-3">Location</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {visible.map((r) => (
              <tr key={r.userId}>
                <td className="p-3">
                  <UserLink id={r.userId} username={r.username} group={groups.get(r.groupId)} />
                  {r.hidden && <span className="muted text-xs"> (hidden)</span>}
                </td>
                <td className="p-3">
                  <Time ts={r.updatedAt} />
                </td>
                <td className="p-3">{describe(r.location)}</td>
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={3} className="muted p-6 text-center">
                  No members online.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
