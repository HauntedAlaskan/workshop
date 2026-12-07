import Link from "next/link";
import { Time } from "@/components/time";
import { getCtx, getGroupMap, requireAdmin } from "@/server/next";
import { adminListUsers } from "@/server/services/admin-users";

export const metadata = { title: "Members" };

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const viewer = await requireAdmin();
  const sp = await searchParams;
  const [ctx, groupMap] = await Promise.all([getCtx(), getGroupMap()]);
  const { rows, total, pages, query } = await adminListUsers(ctx, viewer, sp);
  const qs = (page: number) => `/admin/users?${new URLSearchParams({ ...(query.q ? { q: query.q } : {}), ...(query.group ? { group: String(query.group) } : {}), page: String(page) })}`;
  return (
    <>
      <h1 className="text-2xl font-bold">Members</h1>
      <form method="get" role="search" className="flex flex-wrap items-end gap-2">
        <div>
          <label htmlFor="au-q" className="label">
            Username, email or ID
          </label>
          <input id="au-q" name="q" className="input" defaultValue={query.q} maxLength={254} />
        </div>
        <div>
          <label htmlFor="au-g" className="label">
            Primary group
          </label>
          <select id="au-g" name="group" className="input" defaultValue={query.group ?? ""}>
            <option value="">Any</option>
            {[...groupMap.values()].map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </div>
        <button className="btn">Search</button>
      </form>
      <p className="muted text-sm">{total.toLocaleString("en-US")} member(s)</p>
      <section className="card overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">Members</caption>
          <thead className="muted text-left text-xs uppercase">
            <tr>
              <th className="p-3">ID</th>
              <th className="p-3">Username</th>
              <th className="p-3">Email</th>
              <th className="p-3">Group</th>
              <th className="p-3">Posts</th>
              <th className="p-3">Joined</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {rows.map((u) => (
              <tr key={u.id}>
                <td className="p-3">{u.id}</td>
                <td className="p-3">
                  <Link className="link font-medium" href={`/admin/users/${u.id}`}>
                    {u.username}
                  </Link>
                  {u.totpEnabled && <span className="muted text-xs"> · 2FA</span>}
                </td>
                <td className="p-3 break-all">
                  {u.email} {!u.emailVerifiedAt && <span className="text-xs text-amber-500">(unverified)</span>}
                </td>
                <td className="p-3">{groupMap.get(u.groupId)?.name ?? u.groupId}</td>
                <td className="p-3">{u.postCount}</td>
                <td className="p-3">
                  <Time ts={u.createdAt} />
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="muted p-3">
                  No members found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
      <nav className="flex items-center justify-between text-sm" aria-label="Pagination">
        {query.page > 1 ? (
          <Link className="btn btn-sm" href={qs(query.page - 1)}>
            ‹ Previous
          </Link>
        ) : (
          <span />
        )}
        <span className="muted">
          Page {query.page} of {pages}
        </span>
        {query.page < pages ? (
          <Link className="btn btn-sm" href={qs(query.page + 1)}>
            Next ›
          </Link>
        ) : (
          <span />
        )}
      </nav>
    </>
  );
}
