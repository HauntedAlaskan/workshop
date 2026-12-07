import Link from "next/link";
import { getCtx, getForumAccess, getGroupMap, getSiteSettings } from "@/server/next";
import { activeThreads, allPrefixes, forumTree, unreadThreadIds, type ForumNode } from "@/server/services/forum";
import { usersByIds } from "@/server/services/posts";
import type { User } from "@/db/schema";
import { ThreadRows, ThreadTableHead } from "./thread-list";

/** Shared body for /new-posts and /unread. */
export async function ActivityList({ user, since, unreadOnly, page, title, basePath }: { user: User; since: number; unreadOnly: boolean; page: number; title: string; basePath: string }) {
  const [ctx, access, groups, settings] = await Promise.all([getCtx(), getForumAccess(), getGroupMap(), getSiteSettings()]);
  const { rows, hasMore } = await activeThreads(ctx, { forumIds: access.readableForumIds(), since, user, unreadOnly, page, perPage: settings.threadsPerPage });
  const [usersMap, unread, prefixes, tree] = await Promise.all([
    usersByIds(ctx, rows.flatMap((t) => [t.userId, t.lastPostUserId ?? 0])),
    unreadThreadIds(ctx, user, rows.map((r) => r.id)),
    allPrefixes(ctx),
    forumTree(ctx, access),
  ]);
  const names = new Map<number, string>();
  const walk = (fs: ForumNode[]) => fs.forEach((f) => (names.set(f.id, f.title), walk(f.children)));
  tree.forEach((c) => walk(c.forums));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{title}</h1>
        <nav className="flex gap-2 text-sm">
          <Link className="btn btn-sm" href="/new-posts">New since last visit</Link>
          <Link className="btn btn-sm" href="/unread">Unread</Link>
        </nav>
      </div>
      <section className="card overflow-hidden">
        <table className="table-forum">
          <caption className="sr-only">{title}</caption>
          <ThreadTableHead />
          <tbody>
            <ThreadRows threads={rows} unread={unread} users={usersMap} groups={groups} prefixes={new Map(prefixes.map((p) => [p.id, p]))} perPage={settings.postsPerPage} showForum={names} />
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="py-8 text-center muted">
                  Nothing new. You are all caught up!
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
      <div className="flex justify-between">
        {page > 1 ? <Link className="btn btn-sm" href={`${basePath}?page=${page - 1}`}>‹ Previous</Link> : <span />}
        {hasMore && <Link className="btn btn-sm" href={`${basePath}?page=${page + 1}`}>Next ›</Link>}
      </div>
    </div>
  );
}
