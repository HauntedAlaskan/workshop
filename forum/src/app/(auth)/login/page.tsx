import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm, Field, SubmitButton, Turnstile } from "@/components/form";
import { getCsrfToken, getCtx, getViewer } from "@/server/next";
import { loginAction } from "../actions";

export const metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; reset?: string; verified?: string }> }) {
  const sp = await searchParams;
  const [viewer, csrf, ctx] = await Promise.all([getViewer(), getCsrfToken(), getCtx()]);
  if (viewer.user) redirect("/");
  return (
    <div className="mx-auto max-w-md">
      <div className="card">
        <h1 className="card-head text-lg">Log in</h1>
        <div className="p-4">
          {sp.reset && <p role="status" className="mb-3 rounded-md bg-green-500/10 px-3 py-2 text-sm">Your password was reset. Log in with your new password.</p>}
          {sp.verified && <p role="status" className="mb-3 rounded-md bg-green-500/10 px-3 py-2 text-sm">Email verified! Log in to continue.</p>}
          <ActionForm action={loginAction} csrf={csrf}>
            <input type="hidden" name="next" value={sp.next ?? "/"} />
            <Field name="identifier" label="Username or email" required autoComplete="username" />
            <Field name="password" label="Password" type="password" required autoComplete="current-password" />
            <Turnstile siteKey={ctx.env.TURNSTILE_SITE_KEY} />
            <div className="flex items-center justify-between">
              <SubmitButton>Log in</SubmitButton>
              <Link className="link text-sm" href="/forgot-password">Forgot password?</Link>
            </div>
          </ActionForm>
          <p className="mt-4 text-sm">
            New here? <Link className="link" href="/register">Create an account</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
