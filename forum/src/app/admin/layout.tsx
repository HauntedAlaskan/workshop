import Link from "next/link";
import { requireAdmin } from "@/server/next";

export const metadata = { title: { template: "%s · Admin CP", default: "Admin CP" } };

const LINKS: [string, string][] = [
  ["/admin", "Dashboard"],
  ["/admin/settings", "Settings"],
  ["/admin/forums", "Forums & categories"],
  ["/admin/prefixes", "Thread prefixes"],
  ["/admin/users", "Members"],
  ["/admin/groups", "Groups"],
  ["/admin/ranks", "Ranks"],
  ["/admin/awards", "Awards"],
  ["/admin/upgrades", "Upgrades"],
  ["/admin/warnings", "Warning levels"],
  ["/admin/filters", "Word filters"],
  ["/admin/email", "Email templates"],
  ["/admin/ncmec", "Child safety (NCMEC)"],
  ["/admin/audit", "Audit log"],
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();
  return (
    <div className="grid gap-4 md:grid-cols-[210px_1fr]">
      <nav aria-label="Admin control panel" className="card h-fit p-2">
        <p className="muted px-3 py-1 text-xs uppercase">Admin CP</p>
        <ul className="flex flex-wrap gap-1 md:flex-col">
          {LINKS.map(([href, label]) => (
            <li key={href}>
              <Link href={href} className="block rounded px-3 py-1.5 text-sm hover:bg-[var(--panel-2)]">
                {label}
              </Link>
            </li>
          ))}
          <li>
            <Link href="/mod" className="block rounded px-3 py-1.5 text-sm hover:bg-[var(--panel-2)]">
              Mod CP →
            </Link>
          </li>
        </ul>
      </nav>
      <div className="min-w-0 space-y-4">{children}</div>
    </div>
  );
}
