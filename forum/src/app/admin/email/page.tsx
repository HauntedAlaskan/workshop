import { ActionForm, SubmitButton } from "@/components/form";
import { DEFAULT_TEMPLATES, TEMPLATE_KEYS, getTemplate, type TemplateKey } from "@/server/email";
import { getCsrfToken, getCtx, requireAdmin } from "@/server/next";
import { saveTemplateAction } from "../actions";

export const metadata = { title: "Email templates" };

const NAMES: Record<TemplateKey, string> = {
  verification: "Email verification",
  reset: "Password reset",
  email_change: "Email address change",
  notification: "Notification (PMs and alerts)",
  digest: "Followed-thread digest",
};

export default async function AdminEmailPage() {
  await requireAdmin();
  const [ctx, csrf] = await Promise.all([getCtx(), getCsrfToken()]);
  const templates = await Promise.all(TEMPLATE_KEYS.map(async (k) => ({ key: k, ...(await getTemplate(ctx, k)) })));
  const configured = !!(ctx.env.EMAIL_API_TOKEN && ctx.env.CLOUDFLARE_ACCOUNT_ID && ctx.env.EMAIL_FROM);
  return (
    <>
      <h1 className="text-2xl font-bold">Email templates</h1>
      <p className="muted text-sm">
        Plain-text templates; an HTML version is generated automatically. Variables are written as <code>{"{{name}}"}</code>. “Send test” emails the text in the form to your own
        address with sample values.
        {!configured && " Email sending is not configured: in development, mail is shown at /dev/mail; in production, sending fails until the email secrets are set."}
      </p>
      {templates.map((t) => {
        const isDefault = t.subject === DEFAULT_TEMPLATES[t.key].subject && t.body === DEFAULT_TEMPLATES[t.key].body;
        return (
          <section key={t.key} className="card" aria-labelledby={`et-${t.key}`}>
            <h2 id={`et-${t.key}`} className="card-head">
              {NAMES[t.key]} {isDefault && <span className="muted text-xs font-normal">(default)</span>}
            </h2>
            <div className="p-4">
              {/* Re-mount when the stored text changes (e.g. after a reset) so the fields show it. */}
              <ActionForm key={`${t.subject}\u0000${t.body}`} action={saveTemplateAction} csrf={csrf}>
                <input type="hidden" name="key" value={t.key} />
                <div className="mb-3">
                  <label htmlFor={`et-${t.key}-subject`} className="label">
                    Subject
                  </label>
                  <input id={`et-${t.key}-subject`} name="subject" className="input" defaultValue={t.subject} required maxLength={200} />
                </div>
                <div className="mb-3">
                  <label htmlFor={`et-${t.key}-body`} className="label">
                    Body
                  </label>
                  <textarea id={`et-${t.key}-body`} name="body" rows={8} className="input font-mono text-sm" defaultValue={t.body} required maxLength={10000} aria-describedby={`et-${t.key}-vars`} />
                  <p id={`et-${t.key}-vars`} className="muted mt-1 text-xs">
                    Variables: {DEFAULT_TEMPLATES[t.key].vars.map((v) => `{{${v}}}`).join(", ")}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <SubmitButton name="intent" value="save">
                    Save
                  </SubmitButton>
                  <SubmitButton className="btn" name="intent" value="test">
                    Send test to me
                  </SubmitButton>
                  {!isDefault && (
                    <SubmitButton className="btn btn-danger" name="intent" value="reset" confirm="Reset this template to the default text?">
                      Reset to default
                    </SubmitButton>
                  )}
                </div>
              </ActionForm>
            </div>
          </section>
        );
      })}
    </>
  );
}
