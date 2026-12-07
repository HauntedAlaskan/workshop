import { ActionForm, Field, SubmitButton } from "@/components/form";
import { getCsrfToken, requireUser } from "@/server/next";
import { changeEmailAction, changePasswordAction, deleteAccountAction } from "../actions";

export const metadata = { title: "Account settings" };

export default async function AccountSettingsPage() {
  const viewer = await requireUser("/settings/account");
  const csrf = await getCsrfToken();
  return (
    <>
      <section className="card" aria-labelledby="email-h">
        <h2 id="email-h" className="card-head">Email address</h2>
        <div className="p-4">
          <p className="muted mb-3 text-sm">
            Current: <strong>{viewer.user.email}</strong> {viewer.user.emailVerifiedAt ? "(verified)" : "(not verified)"}
          </p>
          <ActionForm action={changeEmailAction} csrf={csrf} resetOnSuccess>
            <Field name="email" label="New email" type="email" required autoComplete="email" />
            <Field name="password" label="Current password" type="password" required autoComplete="current-password" />
            <SubmitButton>Send confirmation</SubmitButton>
          </ActionForm>
        </div>
      </section>

      <section className="card" aria-labelledby="pw-h">
        <h2 id="pw-h" className="card-head">Change password</h2>
        <div className="p-4">
          <ActionForm action={changePasswordAction} csrf={csrf} resetOnSuccess>
            <Field name="current" label="Current password" type="password" required autoComplete="current-password" />
            <Field name="password" label="New password" type="password" required autoComplete="new-password" minLength={10} />
            <Field name="confirm" label="Confirm new password" type="password" required autoComplete="new-password" />
            <SubmitButton>Change password</SubmitButton>
          </ActionForm>
        </div>
      </section>

      <section className="card border-red-500/40" aria-labelledby="del-h">
        <h2 id="del-h" className="card-head text-red-500">Delete account</h2>
        <div className="p-4">
          <p className="muted mb-3 text-sm">
            Your profile, email and settings are erased and your username is replaced. Your posts stay in their threads, attributed to a deleted user. This cannot be undone.
          </p>
          <ActionForm action={deleteAccountAction} csrf={csrf}>
            <Field name="password" label="Current password" type="password" required autoComplete="current-password" />
            <Field name="confirm" label='Type "DELETE" to confirm' required />
            <SubmitButton className="btn btn-danger" confirm="Permanently delete your account?">
              Delete my account
            </SubmitButton>
          </ActionForm>
        </div>
      </section>
    </>
  );
}
