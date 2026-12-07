import Link from "next/link";
import { pageSchema } from "@/lib/validation";
import { ActionForm, SubmitButton } from "@/components/form";
import { Time } from "@/components/time";
import { getCtx, getCsrfToken, getForumAccess, requireStaff } from "@/server/next";
import { listReports } from "@/server/services/reports";
import { toPlainText } from "@/lib/bbcode";
import { closeReportsAction, postBulkAction } from "../actions";

export const metadata = { title: "Reports" };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ status?: string; page?: string }> }) {
  const viewer = await requireStaff();
  const sp = await searchParams;
  const status = sp.status === "closed" ? "closed" : "open";
  const page = pageSchema.parse(sp.page);
  const [ctx, access, csrf] = await Promise.all([getCtx(), getForumAccess(), getCsrfToken()]);
  const { rows, hasMore } = await listReports(ctx, viewer, access, status, page);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Reports</h1>
        <nav className="flex gap-1" aria-label="Report status">
          <Link className={`btn btn-sm ${status === "open" ? "btn-primary" : ""}`} href="/mod/reports">
            Open
          </Link>
          <Link className={`btn btn-sm ${status === "closed" ? "btn-primary" : ""}`} href="/mod/reports?status=closed">
            Closed
          </Link>
        </nav>
      </div>
      <ul className="space-y-3">
        {rows.map(({ report, reporter, handler, target }) => (
          <li key={report.id} className="card p-4 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <span className="badge bg-red-500/15 text-red-500">{report.reason}</span>{" "}
                {target.link ? (
                  <Link className="font-semibold hover:underline" href={target.link}>
                    {target.label}
                  </Link>
                ) : (
                  <span className="font-semibold">{target.label}</span>
                )}
                {target.status && target.status !== "visible" && <span className="muted"> ({target.status})</span>}
              </div>
              <span className="muted text-xs">
                Reported by {reporter ?? "deleted user"} · <Time ts={report.createdAt} />
              </span>
            </div>
            {target.ownerName && (
              <p className="mt-1">
                Author:{" "}
                <Link className="link" href={`/mod/users/${target.ownerId}`}>
                  {target.ownerName}
                </Link>
              </p>
            )}
            {target.excerpt && <blockquote className="mt-2 whitespace-pre-wrap break-words rounded bg-[var(--panel-2)] p-2">{toPlainText(target.excerpt, { keepQuotes: true }).slice(0, 600)}</blockquote>}
            {report.details && <p className="mt-2 break-words">"{report.details}"</p>}
            {status === "open" ? (
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <ActionForm action={closeReportsAction} csrf={csrf} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="reportIds" value={report.id} />
                  <div>
                    <label className="label" htmlFor={`note-${report.id}`}>
                      Note
                    </label>
                    <input id={`note-${report.id}`} name="note" className="input" maxLength={500} />
                  </div>
                  <SubmitButton className="btn btn-sm btn-primary" name="status" value="resolved">
                    Resolve
                  </SubmitButton>
                  <SubmitButton className="btn btn-sm" name="status" value="dismissed">
                    Dismiss
                  </SubmitButton>
                </ActionForm>
                {report.targetType === "post" && target.status === "visible" && (
                  <ActionForm action={postBulkAction} csrf={csrf}>
                    <input type="hidden" name="postIds" value={report.targetId} />
                    <input type="hidden" name="op" value="delete" />
                    <input type="hidden" name="reason" value={`Report #${report.id}: ${report.reason}`} />
                    <SubmitButton className="btn btn-sm btn-danger" confirm="Delete the reported post?">
                      Delete post
                    </SubmitButton>
                  </ActionForm>
                )}
                {report.targetType === "post" && target.status && target.status !== "held" && (
                  <Link className="btn btn-sm text-red-500" href={`/mod/ncmec/${report.targetId}`}>
                    Report CSAM
                  </Link>
                )}
                {target.ownerId && (
                  <Link className="btn btn-sm" href={`/mod/users/${target.ownerId}${report.targetType === "post" ? `?post=${report.targetId}` : ""}`}>
                    Warn / ban author
                  </Link>
                )}
              </div>
            ) : (
              <p className="muted mt-2 text-xs">
                {report.status} by {handler ?? "unknown"} <Time ts={report.handledAt} />
                {report.resolutionNote && `: ${report.resolutionNote}`}
              </p>
            )}
          </li>
        ))}
        {rows.length === 0 && <li className="card muted p-6 text-center">No {status} reports.</li>}
      </ul>
      <div className="flex justify-between">
        {page > 1 ? (
          <Link className="btn btn-sm" href={`/mod/reports?status=${status}&page=${page - 1}`}>
            ‹ Newer
          </Link>
        ) : (
          <span />
        )}
        {hasMore && (
          <Link className="btn btn-sm" href={`/mod/reports?status=${status}&page=${page + 1}`}>
            Older ›
          </Link>
        )}
      </div>
    </>
  );
}
