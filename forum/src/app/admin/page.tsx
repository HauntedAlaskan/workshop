import Link from "next/link";
import { Time } from "@/components/time";
import { getCtx, getSiteSettings, requireAdmin } from "@/server/next";
import { dashboardStats } from "@/server/services/admin-config";
import { turnstileEnabled } from "@/server/turnstile";

export const metadata = { title: "Dashboard" };

export default async function AdminDashboard() {
  await requireAdmin();
  const [ctx, settings] = await Promise.all([getCtx(), getSiteSettings()]);
  const s = await dashboardStats(ctx);
  const env = ctx.env;
  const checks: [string, boolean, string][] = [
    ["Email sending configured", !!(env.EMAIL_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID && env.EMAIL_FROM), "Set EMAIL_API_TOKEN, CLOUDFLARE_ACCOUNT_ID and EMAIL_FROM."],
    ["Turnstile configured", turnstileEnabled(env), "Set TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY."],
    ["SITE_URL uses https", (env.SITE_URL ?? "").startsWith("https://"), "Secure cookies need an https SITE_URL in production."],
    ["Registration open", settings.registrationOpen, "Registration is closed in Settings."],
  ];
  const tiles: [string, number, string?][] = [
    ["Members", s.users, "/admin/users"],
    ["New today", s.newUsers, "/admin/users"],
    ["Unverified", s.unverified, "/admin/users?group=5"],
    ["Threads", s.threads],
    ["Posts", s.posts],
    ["Posts in 24h", s.postsToday],
    ["Awaiting approval", s.pending, "/mod/queue"],
    ["Open reports", s.openReports, "/mod/reports"],
  ];
  return (
    <>
      <h1 className="text-2xl font-bold">Dashboard</h1>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.map(([label, n, href]) => {
          const body = (
            <>
              <div className="text-3xl font-bold">{n.toLocaleString("en-US")}</div>
              <div className="muted text-sm">{label}</div>
            </>
          );
          return href ? (
            <Link key={label} href={href} className="card p-4 hover:border-[var(--accent)]">
              {body}
            </Link>
          ) : (
            <div key={label} className="card p-4">
              {body}
            </div>
          );
        })}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <section className="card" aria-labelledby="health-h">
          <h2 id="health-h" className="card-head">Configuration checks</h2>
          <ul className="divide-y divide-[var(--border)] text-sm">
            {checks.map(([label, ok, hint]) => (
              <li key={label} className="flex items-start gap-2 p-3">
                <span aria-hidden>{ok ? "✅" : "⚠️"}</span>
                <div>
                  <div>{label}</div>
                  {!ok && <div className="muted text-xs">{hint}</div>}
                </div>
              </li>
            ))}
          </ul>
        </section>
        <section className="card" aria-labelledby="new-h">
          <h2 id="new-h" className="card-head">Newest members</h2>
          <ul className="divide-y divide-[var(--border)] text-sm">
            {s.recent.map((u) => (
              <li key={u.id} className="flex justify-between gap-2 p-3">
                <Link className="link" href={`/admin/users/${u.id}`}>
                  {u.username}
                </Link>
                <span className="muted text-xs">
                  {u.verified ? "verified" : "unverified"} · <Time ts={u.createdAt} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
