import Link from "next/link";
import { count, eq } from "drizzle-orm";
import { posts } from "@/db/schema";
import { getCtx, requireStaff } from "@/server/next";
import { openReportCount } from "@/server/services/reports";

export const metadata = { title: { template: "%s · Mod CP", default: "Mod CP" } };

export default async function ModLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireStaff();
  const ctx = await getCtx();
  const [reports, pending] = await Promise.all([openReportCount(ctx), ctx.db.select({ n: count() }).from(posts).where(eq(posts.status, "pending")).get()]);
  const links: [string, string, number?][] = [
    ["/mod", "Overview"],
    ["/mod/reports", "Reports", reports],
    ["/mod/queue", "Approval queue", pending?.n ?? 0],
    ["/mod/deleted", "Deleted content"],
    ["/mod/bans", "Bans"],
    ["/mod/audit", "Mod log"],
  ];
  if (viewer.perms.isAdmin) links.push(["/mod/ip", "IP lookup"]);
  return (
    <div className="grid gap-4 md:grid-cols-[200px_1fr]">
      <nav aria-label="Moderator control panel" className="card h-fit p-2">
        <p className="muted px-3 py-1 text-xs uppercase">Mod CP</p>
        <ul className="flex flex-wrap gap-1 md:flex-col">
          {links.map(([href, label, n]) => (
            <li key={href}>
              <Link href={href} className="flex items-center justify-between gap-2 rounded px-3 py-1.5 text-sm hover:bg-[var(--panel-2)]">
                {label}
                {!!n && <span className="badge bg-[var(--accent)] text-white">{n}</span>}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 space-y-4">{children}</div>
    </div>
  );
}
