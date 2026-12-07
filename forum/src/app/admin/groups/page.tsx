import Link from "next/link";
import { GroupBadge } from "@/components/user";
import { getCtx, requireAdmin } from "@/server/next";
import { groupMemberCounts, listGroups } from "@/server/services/admin-users";

export const metadata = { title: "Groups" };

export default async function AdminGroupsPage() {
  await requireAdmin();
  const ctx = await getCtx();
  const [groups, counts] = await Promise.all([listGroups(ctx), groupMemberCounts(ctx)]);
  return (
    <>
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Groups</h1>
        <Link className="btn btn-primary" href="/admin/groups/new">
          New group
        </Link>
      </div>
      <p className="muted text-sm">
        Each member has one primary group and any number of additional groups. Permissions are combined across all of them; forum-level settings are under Forums. Membership in the
        Banned group overrides everything.
      </p>
      <section className="card overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">User groups</caption>
          <thead className="muted text-left text-xs uppercase">
            <tr>
              <th className="p-3">Group</th>
              <th className="p-3">Type</th>
              <th className="p-3">Primary members</th>
              <th className="p-3">Order</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {groups.map((g) => (
              <tr key={g.id}>
                <td className="p-3">
                  <Link className="link font-medium" href={`/admin/groups/${g.id}`} style={g.color ? { color: g.color } : undefined}>
                    {g.name}
                  </Link>{" "}
                  {g.badgeKey && <GroupBadge group={g} />}
                  {g.description && <div className="muted text-xs">{g.description}</div>}
                </td>
                <td className="p-3 text-xs">
                  {[g.isAdmin && "admin", g.isModerator && "moderator", g.isBanned && "banned", g.isSystem && "system"].filter(Boolean).join(", ") || "custom"}
                </td>
                <td className="p-3">
                  <Link className="link" href={`/admin/users?group=${g.id}`}>
                    {counts.get(g.id) ?? 0}
                  </Link>
                </td>
                <td className="p-3">{g.sortOrder}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
