import Link from "next/link";
import { and, count, eq, gt, isNull } from "drizzle-orm";
import { bans, posts, users } from "@/db/schema";
import { getCtx, requireStaff } from "@/server/next";
import { openReportCount } from "@/server/services/reports";
import { listAudit } from "@/server/services/audit-log";
import { Time } from "@/components/time";

export const metadata = { title: "Overview" };

export default async function ModHome() {
  await requireStaff();
  const ctx = await getCtx();
  const now = ctx.now();
  const [reports, pending, activeBans, muted, recent] = await Promise.all([
    openReportCount(ctx),
    ctx.db.select({ n: count() }).from(posts).where(eq(posts.status, "pending")).get(),
    ctx.db.select({ n: count() }).from(bans).where(isNull(bans.liftedAt)).get(),
    ctx.db.select({ n: count() }).from(users).where(and(gt(users.mutedUntil, now))).get(),
    listAudit(ctx, { page: 1, perPage: 10 }, "mod"),
  ]);
  const tiles: [string, number, string][] = [
    ["Open reports", reports, "/mod/reports"],
    ["Awaiting approval", pending?.n ?? 0, "/mod/queue"],
    ["Active bans", activeBans?.n ?? 0, "/mod/bans"],
    ["Muted members", muted?.n ?? 0, "/mod/bans"],
  ];
  return (
    <>
      <h1 className="text-2xl font-bold">Moderator control panel</h1>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.map(([label, n, href]) => (
          <Link key={label} href={href} className="card p-4 hover:border-[var(--accent)]">
            <div className="text-3xl font-bold">{n}</div>
            <div className="muted text-sm">{label}</div>
          </Link>
        ))}
      </div>
      <section className="card" aria-labelledby="recent-h">
        <h2 id="recent-h" className="card-head">Recent moderation</h2>
        <ul className="divide-y divide-[var(--border)] text-sm">
          {recent.rows.map(({ entry, actor }) => (
            <li key={entry.id} className="flex flex-wrap justify-between gap-2 p-3">
              <span>
                <strong>{actor ?? "System"}</strong> · {entry.action} {entry.targetType && `${entry.targetType} #${entry.targetId}`}
              </span>
              <span className="muted">
                <Time ts={entry.createdAt} />
              </span>
            </li>
          ))}
          {recent.rows.length === 0 && <li className="muted p-4">Nothing yet.</li>}
        </ul>
      </section>
    </>
  );
}
