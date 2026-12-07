import Link from "next/link";
import { Avatar, UserLink } from "@/components/user";
import { Time } from "@/components/time";
import { Pagination } from "@/components/pagination";
import { getCtx, getGroupMap, getViewer } from "@/server/next";
import { listMembers, MEMBER_SORTS, memberLastActive } from "@/server/services/profile";
import { GROUP } from "@/lib/constants";

export const metadata = { title: "Members" };

export default async function MembersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const [ctx, viewer, groups] = await Promise.all([getCtx(), getViewer(), getGroupMap()]);
  if (!viewer.perms.canViewProfiles) return <div className="card p-6">You do not have permission to view the member list.</div>;
  const { rows, total, pages, query } = await listMembers(ctx, sp);
  const href = (over: Record<string, string | number | undefined>) => {
    const params = new URLSearchParams();
    const merged = { q: query.q, sort: query.sort, order: query.order, group: query.group, page: query.page, ...over };
    for (const [k, v] of Object.entries(merged)) if (v !== undefined && v !== "" && !(k === "page" && v === 1)) params.set(k, String(v));
    return `/members?${params.toString()}`;
  };
  const sortLink = (key: keyof typeof MEMBER_SORTS) => {
    const active = query.sort === key;
    const nextOrder = active ? (query.order === "asc" ? "desc" : "asc") : MEMBER_SORTS[key].dir;
    return (
      <Link href={href({ sort: key, order: nextOrder, page: 1 })} className="hover:underline">
        {MEMBER_SORTS[key].label}
        {active && <span aria-hidden>{query.order === "asc" ? " ▲" : " ▼"}</span>}
      </Link>
    );
  };
  const ariaSort = (key: string) => (query.sort === key ? (query.order === "asc" ? "ascending" : "descending") : undefined);
  const groupOptions = [...groups.values()].filter((g) => g.id !== GROUP.GUEST && g.id !== GROUP.UNVERIFIED).sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Members</h1>
      <form method="get" action="/members" className="card flex flex-wrap items-end gap-3 p-4" role="search">
        <div className="min-w-48 flex-1">
          <label htmlFor="mq" className="label">
            Username contains
          </label>
          <input id="mq" name="q" className="input" defaultValue={query.q} maxLength={30} />
        </div>
        <div>
          <label htmlFor="mg" className="label">
            Group
          </label>
          <select id="mg" name="group" className="input" defaultValue={query.group ?? ""}>
            <option value="">Any group</option>
            {groupOptions.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="ms" className="label">
            Sort by
          </label>
          <select id="ms" name="sort" className="input" defaultValue={query.sort}>
            {Object.entries(MEMBER_SORTS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </div>
        <button className="btn btn-primary">Filter</button>
      </form>

      <section className="card overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">Members, {total} total</caption>
          <thead className="muted text-left text-xs uppercase">
            <tr>
              <th className="p-3" aria-sort={ariaSort("username")}>{sortLink("username")}</th>
              <th className="hidden p-3 md:table-cell" aria-sort={ariaSort("joined")}>{sortLink("joined")}</th>
              <th className="p-3 text-right" aria-sort={ariaSort("posts")}>{sortLink("posts")}</th>
              <th className="p-3 text-right" aria-sort={ariaSort("reputation")}>{sortLink("reputation")}</th>
              <th className="hidden p-3 md:table-cell" aria-sort={ariaSort("active")}>{sortLink("active")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {rows.map((m) => {
              const g = groups.get(m.groupId);
              const last = memberLastActive(viewer, m);
              return (
                <tr key={m.id}>
                  <td className="p-3">
                    <div className="flex items-center gap-3">
                      <Avatar user={m} size={36} />
                      <div>
                        <UserLink id={m.id} username={m.username} group={g} />
                        <div className="muted text-xs">{g?.name}</div>
                      </div>
                    </div>
                  </td>
                  <td className="hidden p-3 md:table-cell">
                    <Time ts={m.createdAt} mode="date" />
                  </td>
                  <td className="p-3 text-right">{m.postCount.toLocaleString("en-US")}</td>
                  <td className={`p-3 text-right ${m.reputation > 0 ? "text-green-500" : m.reputation < 0 ? "text-red-500" : ""}`}>{m.reputation}</td>
                  <td className="hidden p-3 md:table-cell">{last ? <Time ts={last} /> : <span className="muted">-</span>}</td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="muted p-6 text-center">
                  No members match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
      <Pagination page={query.page} pages={pages} href={(p) => href({ page: p })} />
    </div>
  );
}
