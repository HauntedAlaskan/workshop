import Link from "next/link";
import { pageSchema } from "@/lib/validation";
import { ActionForm, Field, SubmitButton } from "@/components/form";
import { Time } from "@/components/time";
import { getCtx, getCsrfToken, getSiteSettings, requireUser } from "@/server/next";
import { CREDIT_TYPE_LABEL, creditHistory } from "@/server/services/credits";
import { transferCreditsAction } from "@/app/member-actions";

export const metadata = { title: "Credits" };

export default async function CreditsPage({ searchParams }: { searchParams: Promise<{ page?: string; to?: string }> }) {
  const viewer = await requireUser("/credits");
  const sp = await searchParams;
  const page = pageSchema.parse(sp.page);
  const [ctx, settings, csrf] = await Promise.all([getCtx(), getSiteSettings(), getCsrfToken()]);
  const history = await creditHistory(ctx, viewer.user.id, page);
  const to = (sp.to ?? "").slice(0, 30);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Credits</h1>
        <Link className="btn" href="/upgrades">
          Spend on upgrades →
        </Link>
      </div>
      <div className="grid gap-4 md:grid-cols-[1fr_1.4fr]">
        <section className="card p-4" aria-label="Balance">
          <div className="muted text-sm">Your balance</div>
          <div className="text-4xl font-bold">{viewer.user.credits.toLocaleString("en-US")}</div>
          <ul className="muted mt-3 space-y-1 text-sm">
            <li>+{settings.creditsPerThread} for each new thread</li>
            <li>+{settings.creditsPerPost} for each reply</li>
            <li>+{settings.creditsDailyLogin} for your first visit each day (UTC)</li>
          </ul>
        </section>
        <section className="card" aria-labelledby="send-h">
          <h2 id="send-h" className="card-head">Send credits</h2>
          <div className="p-4">
            {viewer.perms.canTransferCredits && !viewer.perms.isBanned ? (
              <ActionForm action={transferCreditsAction} csrf={csrf} resetOnSuccess>
                <Field name="to" label="Recipient username" required defaultValue={to} maxLength={30} />
                <Field name="amount" label={`Amount (min ${settings.creditTransferMin})`} type="number" required />
                <Field name="note" label="Note (optional)" maxLength={200} />
                <SubmitButton confirm="Send these credits? Transfers cannot be undone.">Send</SubmitButton>
              </ActionForm>
            ) : (
              <p className="muted text-sm">Your group cannot transfer credits.</p>
            )}
          </div>
        </section>
      </div>

      <section className="card" aria-labelledby="log-h">
        <h2 id="log-h" className="card-head">History</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="muted text-left text-xs uppercase">
              <tr>
                <th className="p-3">Date</th>
                <th className="p-3">Type</th>
                <th className="p-3">Details</th>
                <th className="p-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {history.rows.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap p-3">
                    <Time ts={r.createdAt} />
                  </td>
                  <td className="p-3">
                    {CREDIT_TYPE_LABEL[r.type] ?? r.type}
                    {r.relatedUserId && (r.type === "transfer_in" || r.type === "transfer_out") && (
                      <>
                        {" "}
                        <Link className="link" href={`/user/${r.relatedUserId}`}>
                          {r.relatedUsername ?? "deleted user"}
                        </Link>
                      </>
                    )}
                  </td>
                  <td className="muted break-words p-3">{r.note}</td>
                  <td className={`p-3 text-right font-semibold ${r.amount >= 0 ? "text-green-500" : "text-red-500"}`}>
                    {r.amount >= 0 ? "+" : "−"}
                    {Math.abs(r.amount).toLocaleString("en-US")}
                  </td>
                </tr>
              ))}
              {history.rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted p-6 text-center">
                    No credit activity yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex justify-between p-3">
          {page > 1 ? (
            <Link className="btn btn-sm" href={`/credits?page=${page - 1}`}>
              ‹ Newer
            </Link>
          ) : (
            <span />
          )}
          {history.hasMore && (
            <Link className="btn btn-sm" href={`/credits?page=${page + 1}`}>
              Older ›
            </Link>
          )}
        </div>
      </section>
    </div>
  );
}
