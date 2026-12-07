import QRCode from "qrcode";
import { count, and, eq, isNull } from "drizzle-orm";
import { backupCodes } from "@/db/schema";
import { ActionForm, Field, SubmitButton } from "@/components/form";
import { BackupCodes } from "@/components/backup-codes";
import { getCsrfToken, getCtx, getSiteSettings, requireUser } from "@/server/next";
import { getPendingTotpSecret } from "@/server/services/auth";
import { otpauthUrl } from "@/lib/totp";
import { beginTotpAction, confirmTotpAction, disableTotpAction, regenerateCodesAction } from "../actions";

export const metadata = { title: "Security" };

export default async function SecurityPage() {
  const viewer = await requireUser("/settings/security");
  const [csrf, ctx, settings] = await Promise.all([getCsrfToken(), getCtx(), getSiteSettings()]);
  const user = viewer.user;
  const pending = user.totpEnabled ? null : await getPendingTotpSecret(ctx, user);
  const qr = pending ? await QRCode.toDataURL(otpauthUrl(pending, user.username, settings.siteName), { margin: 1, width: 200 }) : null;
  const remaining = user.totpEnabled
    ? ((await ctx.db.select({ c: count() }).from(backupCodes).where(and(eq(backupCodes.userId, user.id), isNull(backupCodes.usedAt))).get())?.c ?? 0)
    : 0;

  return (
    <section className="card" aria-labelledby="tfa-h">
      <h2 id="tfa-h" className="card-head">Two-factor authentication (TOTP)</h2>
      <div className="space-y-4 p-4">
        {user.totpEnabled ? (
          <>
            <p className="text-sm">
              ✅ Two-factor authentication is <strong>enabled</strong>. {remaining} unused backup code{remaining === 1 ? "" : "s"} remaining.
            </p>
            <ActionForm action={regenerateCodesAction} csrf={csrf} resetOnSuccess refreshOnSuccess={false}>
              <BackupCodes />
              <Field name="password" label="Current password" type="password" required autoComplete="current-password" />
              <SubmitButton className="btn">Generate new backup codes</SubmitButton>
            </ActionForm>
            <hr className="border-[var(--border)]" />
            <ActionForm action={disableTotpAction} csrf={csrf}>
              <Field name="password" label="Current password" type="password" required autoComplete="current-password" />
              <Field name="code" label="Authenticator or backup code" required autoComplete="one-time-code" />
              <SubmitButton className="btn btn-danger">Disable 2FA</SubmitButton>
            </ActionForm>
          </>
        ) : pending && qr ? (
          <>
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              <li>Scan this QR code with an authenticator app (1Password, Authy, Google Authenticator...).</li>
              <li>Or enter the key manually: <code className="break-all rounded bg-[var(--panel-2)] px-1" data-testid="totp-secret">{pending}</code></li>
              <li>Enter the 6-digit code it shows to finish.</li>
            </ol>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr} alt="QR code for your authenticator app" width={200} height={200} className="rounded bg-white p-1" />
            <ActionForm action={confirmTotpAction} csrf={csrf} refreshOnSuccess={false}>
              <BackupCodes />
              <Field name="code" label="6-digit code" required autoComplete="one-time-code" maxLength={6} />
              <SubmitButton>Enable 2FA</SubmitButton>
            </ActionForm>
          </>
        ) : (
          <>
            <p className="muted text-sm">Protect your account with a time-based one-time code from an authenticator app, plus single-use backup codes.</p>
            <ActionForm action={beginTotpAction} csrf={csrf}>
              <SubmitButton>Set up two-factor authentication</SubmitButton>
            </ActionForm>
          </>
        )}
      </div>
    </section>
  );
}
