import { redirect } from "next/navigation";
import { ActionForm, Field, SubmitButton } from "@/components/form";
import { getCsrfToken, getViewer } from "@/server/next";
import { twoFactorAction } from "../../actions";

export const metadata = { title: "Two-factor authentication" };

export default async function TwoFactorPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const sp = await searchParams;
  const [viewer, csrf] = await Promise.all([getViewer(), getCsrfToken()]);
  if (viewer.user) redirect("/");
  if (!viewer.mfaPending) redirect("/login");
  return (
    <div className="mx-auto max-w-md">
      <div className="card">
        <h1 className="card-head text-lg">Two-factor authentication</h1>
        <div className="p-4">
          <p className="muted mb-3 text-sm">Enter the 6-digit code from your authenticator app, or one of your backup codes.</p>
          <ActionForm action={twoFactorAction} csrf={csrf}>
            <input type="hidden" name="next" value={sp.next ?? "/"} />
            <Field name="code" label="Authentication code" required autoComplete="one-time-code" maxLength={11} />
            <SubmitButton>Verify</SubmitButton>
          </ActionForm>
        </div>
      </div>
    </div>
  );
}
