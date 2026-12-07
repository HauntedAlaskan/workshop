import Link from "next/link";
import { pageSchema } from "@/lib/validation";
import { AuditTable } from "@/components/audit-table";
import { getCtx, requireStaff } from "@/server/next";
import { listAudit } from "@/server/services/audit-log";

export const metadata = { title: "Moderation log" };

export default async function ModAuditPage({ searchParams }: { searchParams: Promise<{ page?: string; action?: string }> }) {
  await requireStaff();
  const sp = await searchParams;
  const page = pageSchema.parse(sp.page);
  const action = (sp.action ?? "").slice(0, 40);
  const ctx = await getCtx();
  const { rows, hasMore } = await listAudit(ctx, { page, action }, "mod");
  const qs = (p: number) => `/mod/audit?${new URLSearchParams({ ...(action ? { action } : {}), page: String(p) })}`;
  return (
    <>
      <h1 className="text-2xl font-bold">Moderation log</h1>
      <form method="get" className="flex gap-2" role="search">
        <label htmlFor="al-action" className="sr-only">
          Filter by action
        </label>
        <input id="al-action" name="action" className="input max-w-xs" placeholder="e.g. thread. or user.ban" defaultValue={action} />
        <button className="btn">Filter</button>
      </form>
      <AuditTable rows={rows} showIp={false} />
      <div className="flex justify-between">
        {page > 1 ? (
          <Link className="btn btn-sm" href={qs(page - 1)}>
            ‹ Newer
          </Link>
        ) : (
          <span />
        )}
        {hasMore && (
          <Link className="btn btn-sm" href={qs(page + 1)}>
            Older ›
          </Link>
        )}
      </div>
    </>
  );
}
