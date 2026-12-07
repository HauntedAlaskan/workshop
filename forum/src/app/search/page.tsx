import Link from "next/link";
import { and, eq, isNull } from "drizzle-orm";
import { users } from "@/db/schema";
import { escapeHtml } from "@/lib/bbcode";
import { Time } from "@/components/time";
import { UserLink } from "@/components/user";
import { getCtx, getForumAccess, getGroupMap, getViewer } from "@/server/next";
import { forumTree, type ForumNode } from "@/server/services/forum";
import { searchPosts } from "@/server/services/search";
import { usersByIds } from "@/server/services/posts";
import { hit } from "@/server/ratelimit";

export const metadata = { title: "Search" };

type SP = { q?: string; forum?: string; author?: string; since?: string; titles?: string; page?: string };

function snippetHtml(s: string) {
  return escapeHtml(s).replace(/\[\[\[/g, "<mark>").replace(/\]\]\]/g, "</mark>");
}

export default async function SearchPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const [ctx, viewer, access, groups] = await Promise.all([getCtx(), getViewer(), getForumAccess(), getGroupMap()]);
  if (!viewer.perms.canSearch) return <div className="card p-6">You do not have permission to search.</div>;
  const tree = await forumTree(ctx, access);
  const options: { id: number; title: string; depth: number }[] = [];
  const walk = (fs: ForumNode[], depth: number) => fs.forEach((f) => (options.push({ id: f.id, title: f.title, depth }), walk(f.children, depth + 1)));
  tree.forEach((c) => walk(c.forums, 0));

  const q = (sp.q ?? "").slice(0, 200);
  const page = Math.max(1, Math.min(50, Number(sp.page) || 1));
  let results: Awaited<ReturnType<typeof searchPosts>> | null = null;
  let error: string | null = null;
  let authorMissing = false;
  if (q.trim() || sp.author?.trim()) {
    const rl = await hit(ctx.env.KV, `search:${viewer.user?.id ?? ctx.ip}`, 30, 60, ctx.now());
    if (!rl.ok) error = `You are searching too quickly. Try again in ${rl.retryAfter}s.`;
    else {
      let forumIds = access.readableForumIds();
      const forumFilter = Number(sp.forum);
      if (forumFilter) {
        // Include subforums of the chosen forum.
        const ids = new Set([forumFilter]);
        const all = tree.flatMap((c) => c.forums);
        const collect = (fs: ForumNode[], inside: boolean) =>
          fs.forEach((f) => {
            const hitHere = inside || f.id === forumFilter;
            if (hitHere) ids.add(f.id);
            collect(f.children, hitHere);
          });
        collect(all, false);
        forumIds = forumIds.filter((id) => ids.has(id));
      }
      let authorId: number | null = null;
      if (sp.author?.trim()) {
        const a = await ctx.db.select({ id: users.id }).from(users).where(and(eq(users.usernameLower, sp.author.trim().toLowerCase()), isNull(users.deletedAt))).get();
        if (a) authorId = a.id;
        else authorMissing = true;
      }
      results = authorMissing
        ? { hits: [], hasMore: false }
        : await searchPosts(ctx, { q, forumIds, authorId, sinceDays: Number(sp.since) || null, titlesOnly: sp.titles === "1", page });
    }
  }
  const authors = results ? await usersByIds(ctx, results.hits.map((h) => h.userId)) : new Map();
  const forumTitle = new Map(options.map((o) => [o.id, o.title]));
  const qs = (p: number) => `/search?${new URLSearchParams({ ...(sp as Record<string, string>), page: String(p) }).toString()}`;

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Search</h1>
      <form method="get" action="/search" className="card grid gap-3 p-4 md:grid-cols-2" role="search">
        <div className="md:col-span-2">
          <label htmlFor="q" className="label">
            Keywords
          </label>
          <input id="q" name="q" className="input" defaultValue={q} placeholder="e.g. dragon* tips" maxLength={200} />
          <p className="muted mt-1 text-xs">All words must match. End a word with * for prefix search. Leave empty with an author to list their posts.</p>
        </div>
        <div>
          <label htmlFor="forum" className="label">
            Forum
          </label>
          <select id="forum" name="forum" className="input" defaultValue={sp.forum ?? ""}>
            <option value="">All forums</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {"- ".repeat(o.depth)}
                {o.title}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="author" className="label">
            Author (username)
          </label>
          <input id="author" name="author" className="input" defaultValue={sp.author ?? ""} maxLength={30} />
        </div>
        <div>
          <label htmlFor="since" className="label">
            Posted within
          </label>
          <select id="since" name="since" className="input" defaultValue={sp.since ?? ""}>
            <option value="">Any time</option>
            <option value="1">Last day</option>
            <option value="7">Last week</option>
            <option value="30">Last month</option>
            <option value="365">Last year</option>
          </select>
        </div>
        <div className="flex items-end gap-4">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="titles" value="1" defaultChecked={sp.titles === "1"} /> Search titles only
          </label>
          <button className="btn btn-primary ml-auto">Search</button>
        </div>
      </form>

      {error && <p role="alert" className="text-red-500">{error}</p>}
      {authorMissing && <p role="alert">No member named "{sp.author}".</p>}
      {results && (
        <section className="card" aria-label="Search results">
          <h2 className="card-head">{results.hits.length === 0 ? "No results" : `Results (page ${page})`}</h2>
          <ol className="divide-y divide-[var(--border)]">
            {results.hits.map((h) => {
              const a = authors.get(h.userId);
              return (
                <li key={h.postId} className="p-4">
                  <Link href={`/post/${h.postId}`} className="font-semibold hover:underline">
                    {h.threadTitle}
                  </Link>
                  <div className="muted text-xs">
                    <UserLink id={a?.id} username={a?.username} group={a ? groups.get(a.groupId) : null} /> · <Time ts={h.createdAt} /> ·{" "}
                    <Link className="link" href={`/forum/${h.forumId}`}>
                      {forumTitle.get(h.forumId)}
                    </Link>
                  </div>
                  <p className="mt-1 text-sm [&_mark]:rounded [&_mark]:bg-[var(--accent)]/30 [&_mark]:px-0.5 [&_mark]:text-inherit" dangerouslySetInnerHTML={{ __html: snippetHtml(h.snippet) }} />
                </li>
              );
            })}
          </ol>
          <div className="flex justify-between p-3">
            {page > 1 ? <Link className="btn btn-sm" href={qs(page - 1)}>‹ Previous</Link> : <span />}
            {results.hasMore && <Link className="btn btn-sm" href={qs(page + 1)}>Next ›</Link>}
          </div>
        </section>
      )}
    </div>
  );
}
