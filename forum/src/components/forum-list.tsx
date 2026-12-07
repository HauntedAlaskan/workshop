import Link from "next/link";
import type { ForumNode } from "@/server/services/forum";
import { Time } from "./time";
import { UserLink, type GroupMap } from "./user";

/** Table of forums (used on the index for each category and on forum pages for subforums). */
export function ForumTable({
  forums,
  unread,
  users,
  groups,
  caption,
}: {
  forums: ForumNode[];
  unread: Map<number, number>;
  users: Map<number, { id: number; username: string; groupId: number }>;
  groups: GroupMap;
  caption: string;
}) {
  const hasUnread = (f: ForumNode): boolean => (unread.get(f.id) ?? 0) > 0 || f.children.some(hasUnread);
  const totals = (f: ForumNode): { threads: number; posts: number } =>
    f.children.reduce(
      (acc, c) => {
        const t = totals(c);
        return { threads: acc.threads + t.threads, posts: acc.posts + t.posts };
      },
      { threads: f.threadCount, posts: f.postCount },
    );
  return (
    <table className="table-forum">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          <th scope="col" className="w-10">
            <span className="sr-only">Status</span>
          </th>
          <th scope="col">Forum</th>
          <th scope="col" className="hidden w-20 text-right sm:table-cell">Threads</th>
          <th scope="col" className="hidden w-20 text-right sm:table-cell">Posts</th>
          <th scope="col" className="hidden w-56 md:table-cell">Last post</th>
        </tr>
      </thead>
      <tbody>
        {forums.map((f) => {
          const t = totals(f);
          const u = f.lastPostUserId ? users.get(f.lastPostUserId) : undefined;
          const isNew = hasUnread(f);
          return (
            <tr key={f.id}>
              <td className="text-center text-2xl" aria-label={isNew ? "Contains unread posts" : "No unread posts"}>
                <span className={isNew ? "" : "opacity-40 grayscale"}>{f.icon}</span>
              </td>
              <td>
                <Link href={`/forum/${f.id}`} className={`text-base hover:underline ${isNew ? "font-bold" : "font-semibold"}`}>
                  {f.title}
                </Link>
                {f.isClosed && <span className="badge ml-2 bg-zinc-500/20">closed</span>}
                {f.description && <p className="muted text-sm">{f.description}</p>}
                {f.children.length > 0 && (
                  <p className="mt-1 text-xs">
                    <span className="muted">Subforums: </span>
                    {f.children.map((c, i) => (
                      <span key={c.id}>
                        {i > 0 && ", "}
                        <Link className="link" href={`/forum/${c.id}`}>
                          {c.title}
                        </Link>
                      </span>
                    ))}
                  </p>
                )}
                <p className="muted mt-1 text-xs sm:hidden">
                  {t.threads} threads · {t.posts} posts
                </p>
              </td>
              <td className="hidden text-right sm:table-cell">{t.threads}</td>
              <td className="hidden text-right sm:table-cell">{t.posts}</td>
              <td className="hidden text-xs md:table-cell">
                {f.lastThreadId ? (
                  <>
                    <Link href={f.lastPostId ? `/post/${f.lastPostId}` : `/thread/${f.lastThreadId}`} className="line-clamp-1 font-medium hover:underline">
                      {f.lastThreadTitle}
                    </Link>
                    <div className="muted">
                      by <UserLink id={u?.id} username={u?.username} group={u ? groups.get(u.groupId) : null} />, <Time ts={f.lastPostAt} />
                    </div>
                  </>
                ) : (
                  <span className="muted">No posts yet</span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function Breadcrumbs({ items }: { items: { href?: string; label: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-3 text-sm">
      <ol className="flex flex-wrap items-center gap-1">
        <li>
          <Link className="link" href="/">
            Forums
          </Link>
        </li>
        {items.map((it, i) => (
          <li key={i} className="flex items-center gap-1">
            <span className="muted" aria-hidden>
              ›
            </span>
            {it.href ? (
              <Link className="link" href={it.href}>
                {it.label}
              </Link>
            ) : (
              <span aria-current="page">{it.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function PrefixBadge({ prefix }: { prefix: { name: string; color: string } | null | undefined }) {
  if (!prefix) return null;
  return (
    <span className="badge mr-1.5" style={{ background: `${prefix.color}26`, color: prefix.color, border: `1px solid ${prefix.color}55` }}>
      {prefix.name}
    </span>
  );
}
