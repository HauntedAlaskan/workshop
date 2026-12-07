import { ActionForm, Field, SubmitButton, Turnstile } from "@/components/form";
import { getCsrfToken, getCtx } from "@/server/next";
import { resetPasswordAction } from "../actions";

export const metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const [csrf, ctx] = await Promise.all([getCsrfToken(), getCtx()]);
  return (
    <div className="mx-auto max-w-md">
      <div className="card">
        <h1 className="card-head text-lg">Choose a new password</h1>
        <div className="p-4">
          {!token ? (
            <p role="alert">This reset link is missing its token.</p>
          ) : (
            <ActionForm action={resetPasswordAction} csrf={csrf}>
              <input type="hidden" name="token" value={token} />
              <Field name="password" label="New password" type="password" required autoComplete="new-password" minLength={10} />
              <Field name="confirm" label="Confirm new password" type="password" required autoComplete="new-password" />
              <Turnstile siteKey={ctx.env.TURNSTILE_SITE_KEY} />
              <SubmitButton>Set password</SubmitButton>
            </ActionForm>
          )}
        </div>
      </div>
    </div>
  );
}
