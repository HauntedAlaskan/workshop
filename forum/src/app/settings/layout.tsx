import Link from "next/link";
import { requireUser } from "@/server/next";

const LINKS = [
  ["/settings", "Profile"],
  ["/settings/account", "Account"],
  ["/settings/security", "Security & 2FA"],
  ["/settings/notifications", "Notifications"],
  ["/settings/subscriptions", "Followed threads"],
  ["/settings/blocked", "Blocked users"],
] as const;

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  await requireUser("/settings");
  return (
    <div className="grid gap-4 md:grid-cols-[200px_1fr]">
      <nav aria-label="Settings" className="card h-fit p-2">
        <ul className="flex flex-wrap gap-1 md:flex-col">
          {LINKS.map(([href, label]) => (
            <li key={href}>
              <Link href={href} className="block rounded px-3 py-1.5 text-sm hover:bg-[var(--panel-2)]">
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 space-y-4">{children}</div>
    </div>
  );
}
