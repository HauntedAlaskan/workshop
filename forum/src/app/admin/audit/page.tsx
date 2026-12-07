import Link from "next/link";
import { z } from "zod";
import { AuditTable } from "@/components/audit-table";
import { pageSchema } from "@/lib/validation";
import { getCtx, requireAdmin } from "@/server/next";
import { listAudit } from "@/server/services/audit-log";

export const metadata = { title: "Audit log" };

const optId = z.coerce.number().int().positive().optional().catch(undefined);

export default async function AdminAuditPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdmin();
  const sp = await searchParams;
  const page = pageSchema.parse(sp.page);
  const action = (sp.action ?? "").slice(0, 60);
  const actorId = optId.parse(sp.actor || undefined);
  const targetId = optId.parse(sp.target || undefined);
  const ctx = await getCtx();
  const { rows, hasMore } = await listAudit(ctx, { page, action, actorId, targetId }, "all");
  const qs = (p: number) =>
    `/admin/audit?${new URLSearchParams({ ...(action ? { action } : {}), ...(actorId ? { actor: String(actorId) } : {}), ...(targetId ? { target: String(targetId) } : {}), page: String(p) })}`;
  return (
    <>
      <h1 className="text-2xl font-bold">Audit log</h1>
      <p className="muted text-sm">Every moderator and administrator action, including configuration changes, with the IP address it came from.</p>
      <form method="get" role="search" className="flex flex-wrap items-end gap-2">
        <div>
          <label htmlFor="aa-action" className="label">
            Action starts with
          </label>
          <input id="aa-action" name="action" className="input" placeholder="e.g. admin. or user.ban" defaultValue={action} maxLength={60} />
        </div>
        <div>
          <label htmlFor="aa-actor" className="label">
            Actor user ID
          </label>
          <input id="aa-actor" name="actor" type="number" min={1} className="input w-32" defaultValue={actorId ?? ""} />
        </div>
        <div>
          <label htmlFor="aa-target" className="label">
            Target ID
          </label>
          <input id="aa-target" name="target" type="number" min={1} className="input w-32" defaultValue={targetId ?? ""} />
        </div>
        <button className="btn">Filter</button>
      </form>
      <AuditTable rows={rows} showIp />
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
