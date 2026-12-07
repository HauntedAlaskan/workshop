import { ActionForm, Field, SubmitButton, Turnstile } from "@/components/form";
import { getCsrfToken, getCtx } from "@/server/next";
import { forgotPasswordAction } from "../actions";

export const metadata = { title: "Forgot password" };

export default async function ForgotPasswordPage() {
  const [csrf, ctx] = await Promise.all([getCsrfToken(), getCtx()]);
  return (
    <div className="mx-auto max-w-md">
      <div className="card">
        <h1 className="card-head text-lg">Reset your password</h1>
        <div className="p-4">
          <ActionForm action={forgotPasswordAction} csrf={csrf} resetOnSuccess>
            <Field name="email" label="Account email" type="email" required autoComplete="email" />
            <Turnstile siteKey={ctx.env.TURNSTILE_SITE_KEY} />
            <SubmitButton>Send reset link</SubmitButton>
          </ActionForm>
        </div>
      </div>
    </div>
  );
}
