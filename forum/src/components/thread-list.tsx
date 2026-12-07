import Link from "next/link";
import type { Thread } from "@/db/schema";
import { PrefixBadge } from "./forum-list";
import { Time } from "./time";
import { UserLink, type GroupMap } from "./user";

export function ThreadRows({
  threads,
  unread,
  users,
  groups,
  prefixes,
  perPage,
  selectable = false,
  showForum,
}: {
  threads: Thread[];
  unread: Set<number>;
  users: Map<number, { id: number; username: string; groupId: number }>;
  groups: GroupMap;
  prefixes: Map<number, { name: string; color: string }>;
  perPage: number;
  selectable?: boolean;
  showForum?: Map<number, string>;
}) {
  return (
    <>
      {threads.map((t) => {
        const author = users.get(t.userId);
        const last = t.lastPostUserId ? users.get(t.lastPostUserId) : undefined;
        const pages = Math.ceil((t.replyCount + 1) / perPage);
        const isUnread = unread.has(t.id);
        const icon = t.isAnnouncement ? "📢" : t.isLocked ? "🔒" : t.isSticky ? "📌" : isUnread ? "🟠" : "⚪";
        return (
          <tr key={t.id} className={t.status === "pending" ? "bg-amber-500/5" : t.status === "deleted" ? "bg-red-500/5 opacity-70" : ""}>
            {selectable && (
              <td className="w-8">
                <input type="checkbox" name="threadIds" value={t.id} aria-label={`Select ${t.title}`} />
              </td>
            )}
            <td className="w-10 text-center" aria-label={`${t.isAnnouncement ? "Announcement" : t.isSticky ? "Sticky" : "Thread"}${t.isLocked ? ", locked" : ""}${isUnread ? ", unread" : ""}`}>
              {icon}
            </td>
            <td>
              <div>
                <PrefixBadge prefix={t.prefixId ? prefixes.get(t.prefixId) : null} />
                {t.isSticky && !t.isAnnouncement && <span className="badge mr-1.5 bg-sky-500/15 text-sky-500">Sticky</span>}
                {t.status === "pending" && <span className="badge mr-1.5 bg-amber-500/15 text-amber-500">Awaiting approval</span>}
                {t.status === "deleted" && <span className="badge mr-1.5 bg-red-500/15 text-red-500">Deleted</span>}
                <Link href={`/thread/${t.id}`} className={`hover:underline ${isUnread ? "font-bold" : "font-medium"}`}>
                  {t.title}
                </Link>
                {pages > 1 && (
                  <span className="muted ml-2 text-xs">
                    (Pages:{" "}
                    {Array.from({ length: Math.min(pages, 4) }, (_, i) => i + 1).map((p) => (
                      <Link key={p} className="link mr-1" href={`/thread/${t.id}?page=${p}`}>
                        {p}
                      </Link>
                    ))}
                    {pages > 4 && (
                      <Link className="link" href={`/thread/${t.id}?page=${pages}`}>
                        ... {pages}
                      </Link>
                    )}
                    )
                  </span>
                )}
              </div>
              <div className="muted text-xs">
                <UserLink id={author?.id} username={author?.username} group={author ? groups.get(author.groupId) : null} />, <Time ts={t.createdAt} />
                {showForum?.get(t.forumId) && (
                  <>
                    {" "}
                    in{" "}
                    <Link className="link" href={`/forum/${t.forumId}`}>
                      {showForum.get(t.forumId)}
                    </Link>
                  </>
                )}
                <span className="sm:hidden"> · {t.replyCount} replies</span>
              </div>
            </td>
            <td className="hidden text-right sm:table-cell">{t.replyCount}</td>
            <td className="hidden text-right sm:table-cell">{t.viewCount}</td>
            <td className="hidden text-xs md:table-cell">
              <Link className="link" href={t.lastPostId ? `/post/${t.lastPostId}` : `/thread/${t.id}`}>
                <Time ts={t.lastPostAt} />
              </Link>
              <div className="muted">
                by <UserLink id={last?.id} username={last?.username} group={last ? groups.get(last.groupId) : null} />
              </div>
            </td>
          </tr>
        );
      })}
    </>
  );
}

export function ThreadTableHead({ selectable = false }: { selectable?: boolean }) {
  return (
    <thead>
      <tr>
        {selectable && (
          <th scope="col">
            <span className="sr-only">Select</span>
          </th>
        )}
        <th scope="col">
          <span className="sr-only">Status</span>
        </th>
        <th scope="col">Thread / Author</th>
        <th scope="col" className="hidden w-20 text-right sm:table-cell">Replies</th>
        <th scope="col" className="hidden w-20 text-right sm:table-cell">Views</th>
        <th scope="col" className="hidden w-44 md:table-cell">Last post</th>
      </tr>
    </thead>
  );
}
