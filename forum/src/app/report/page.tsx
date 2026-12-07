import { ActionForm, FieldError, SubmitButton } from "@/components/form";
import { REPORT_REASONS } from "@/lib/constants";
import { idSchema } from "@/lib/validation";
import { getCtx, getCsrfToken, getForumAccess, requireUser } from "@/server/next";
import { describeReportTarget } from "@/server/services/reports";
import { createReportAction } from "../mod/actions";

export const metadata = { title: "Report content" };

const LABELS: Record<(typeof REPORT_REASONS)[number], string> = {
  spam: "Spam or advertising",
  harassment: "Harassment or abuse",
  "off-topic": "Off-topic / wrong forum",
  illegal: "Illegal content",
  nsfw: "Explicit content",
  other: "Something else",
};

export default async function ReportPage({ searchParams }: { searchParams: Promise<{ type?: string; id?: string }> }) {
  const sp = await searchParams;
  const viewer = await requireUser(`/report?type=${encodeURIComponent(sp.type ?? "")}&id=${encodeURIComponent(sp.id ?? "")}`);
  const [ctx, access, csrf] = await Promise.all([getCtx(), getForumAccess(), getCsrfToken()]);
  const id = idSchema.safeParse(sp.id);
  const target = id.success ? await describeReportTarget(ctx, viewer, access, sp.type ?? "", id.data).catch(() => null) : null;
  if (!target || !id.success) return <div className="card p-6">That content could not be found.</div>;
  return (
    <section className="card mx-auto max-w-xl" aria-labelledby="rep-h">
      <h1 id="rep-h" className="card-head">Report: {target.label}</h1>
      <div className="p-4">
        <p className="muted mb-4 text-sm">Reports go to the moderation team. Please only report content that breaks the rules.</p>
        <ActionForm action={createReportAction} csrf={csrf} resetOnSuccess>
          <input type="hidden" name="type" value={sp.type} />
          <input type="hidden" name="id" value={id.data} />
          <fieldset className="mb-3">
            <legend className="label">Reason</legend>
            <div className="space-y-1 text-sm">
              {REPORT_REASONS.map((r, i) => (
                <label key={r} className="flex items-center gap-2">
                  <input type="radio" name="reason" value={r} required defaultChecked={i === 0} /> {LABELS[r]}
                </label>
              ))}
            </div>
            <FieldError name="reason" />
          </fieldset>
          <div className="mb-3">
            <label htmlFor="rep-details" className="label">
              Details (optional)
            </label>
            <textarea id="rep-details" name="details" className="input" rows={4} maxLength={1000} />
            <FieldError name="details" />
          </div>
          <SubmitButton>Send report</SubmitButton>
        </ActionForm>
      </div>
    </section>
  );
}
