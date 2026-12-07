import Link from "next/link";
import { Time } from "./time";
import type { auditLog } from "@/db/schema";

function targetLink(type: string, id: number | null) {
  if (!id) return null;
  if (type === "thread") return `/thread/${id}`;
  if (type === "post") return `/post/${id}`;
  if (type === "user") return `/user/${id}`;
  if (type === "forum") return `/forum/${id}`;
  return null;
}

/** Shared audit log table for the Mod CP and Admin CP. */
export function AuditTable({ rows, showIp }: { rows: { entry: typeof auditLog.$inferSelect; actor: string | null }[]; showIp: boolean }) {
  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="muted text-left text-xs uppercase">
          <tr>
            <th className="p-3">When</th>
            <th className="p-3">Who</th>
            <th className="p-3">Action</th>
            <th className="p-3">Target</th>
            <th className="p-3">Details</th>
            {showIp && <th className="p-3">IP</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border)]">
          {rows.map(({ entry: e, actor }) => {
            const href = targetLink(e.targetType, e.targetId);
            let details = "";
            try {
              const obj = JSON.parse(e.details) as Record<string, unknown>;
              details = Object.entries(obj)
                .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
                .join(" · ");
            } catch {
              details = e.details;
            }
            return (
              <tr key={e.id} className="align-top">
                <td className="whitespace-nowrap p-3">
                  <Time ts={e.createdAt} />
                </td>
                <td className="p-3">{e.actorId ? <Link className="link" href={`/user/${e.actorId}`}>{actor ?? `#${e.actorId}`}</Link> : <span className="muted">System</span>}</td>
                <td className="p-3 font-mono text-xs">{e.action}</td>
                <td className="p-3">
                  {e.targetType && (href ? <Link className="link" href={href}>{`${e.targetType} #${e.targetId}`}</Link> : `${e.targetType} #${e.targetId ?? ""}`)}
                </td>
                <td className="muted max-w-md break-words p-3 text-xs">{details.slice(0, 400)}</td>
                {showIp && <td className="p-3 font-mono text-xs">{e.ip}</td>}
              </tr>
            );
          })}
          {rows.length === 0 && (
            <tr>
              <td colSpan={showIp ? 6 : 5} className="muted p-6 text-center">
                No entries.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
