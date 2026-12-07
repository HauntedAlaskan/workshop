import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm, Field, SubmitButton, Turnstile } from "@/components/form";
import { getCsrfToken, getCtx, getSiteSettings, getViewer } from "@/server/next";
import { registerAction } from "../actions";

export const metadata = { title: "Register" };

export default async function RegisterPage() {
  const [viewer, settings, csrf, ctx] = await Promise.all([getViewer(), getSiteSettings(), getCsrfToken(), getCtx()]);
  if (viewer.user) redirect("/");
  return (
    <div className="mx-auto max-w-md">
      <div className="card">
        <h1 className="card-head text-lg">Create an account</h1>
        <div className="p-4">
          {!settings.registrationOpen ? (
            <p role="alert">Registration is currently closed.</p>
          ) : (
            <ActionForm action={registerAction} csrf={csrf}>
              <Field name="username" label="Username" required autoComplete="username" minLength={3} maxLength={24} hint="3 to 24 characters: letters, numbers, _ . -" />
              <Field name="email" label="Email" type="email" required autoComplete="email" />
              <Field name="password" label="Password" type="password" required autoComplete="new-password" minLength={10} hint="At least 10 characters." />
              <Field name="confirm" label="Confirm password" type="password" required autoComplete="new-password" />
              <Turnstile siteKey={ctx.env.TURNSTILE_SITE_KEY} />
              <SubmitButton>Register</SubmitButton>
              {settings.requireEmailVerification && <p className="muted mt-3 text-xs">You will need to confirm your email address before you can post.</p>}
            </ActionForm>
          )}
          <p className="mt-4 text-sm">
            Already have an account? <Link className="link" href="/login">Log in</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
