import Link from "next/link";
import { Time } from "@/components/time";
import { getCtx, requireAdmin } from "@/server/next";
import { listCases } from "@/server/services/ncmec";

export const metadata = { title: "Child safety (NCMEC)" };

const STATUS_LABEL: Record<string, string> = { pending: "Needs filing", filed: "Filed", declined: "Declined", destroyed: "Evidence destroyed" };

export default async function NcmecCasesPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const viewer = await requireAdmin();
  const status = (await searchParams).status === "closed" ? "closed" : "open";
  const rows = await listCases(await getCtx(), viewer, status);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Child safety (NCMEC)</h1>
        <nav className="flex gap-1" aria-label="Case status">
          <Link className={`btn btn-sm ${status === "open" ? "btn-primary" : ""}`} href="/admin/ncmec">
            Needs filing
          </Link>
          <Link className={`btn btn-sm ${status === "closed" ? "btn-primary" : ""}`} href="/admin/ncmec?status=closed">
            Closed
          </Link>
        </nav>
      </div>
      <p className="muted text-sm">
        Posts moderators escalated as apparent child sexual abuse material. Report each open case to the NCMEC CyberTipline without delay, then record the CyberTip report number.
      </p>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">Child-safety cases</caption>
          <thead className="muted text-left text-xs uppercase">
            <tr>
              <th className="p-3">Case</th>
              <th className="p-3">Member</th>
              <th className="p-3">Escalated</th>
              <th className="p-3">Status</th>
              <th className="p-3">CyberTip #</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {rows.map(({ c, subject }) => (
              <tr key={c.id}>
                <td className="p-3">
                  <Link className="link font-semibold" href={`/admin/ncmec/${c.id}`}>
                    #{c.id}
                  </Link>
                </td>
                <td className="p-3">{subject ?? `user #${c.subjectUserId}`}</td>
                <td className="p-3">
                  <Time ts={c.flaggedAt} />
                </td>
                <td className="p-3">{STATUS_LABEL[c.status] ?? c.status}</td>
                <td className="p-3">{c.cybertipReportId ?? "-"}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td className="muted p-4" colSpan={5}>
                  {status === "open" ? "No cases need filing." : "No closed cases."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
