import { ActionForm, SubmitButton } from "@/components/form";
import { getCsrfToken, requireUser } from "@/server/next";
import { notificationSettingsAction } from "@/app/messages/actions";

export const metadata = { title: "Notification settings" };

export default async function NotificationSettingsPage() {
  const viewer = await requireUser("/settings/notifications");
  const csrf = await getCsrfToken();
  const u = viewer.user;
  return (
    <section className="card" aria-labelledby="n-h">
      <h1 id="n-h" className="card-head">Notifications</h1>
      <div className="p-4">
        <p className="muted mb-4 text-sm">
          You always get on-site notifications (shown live in the header) for replies to your threads and followed threads, quotes, @mentions, reputation, likes and private
          messages. Members you block cannot notify you.
        </p>
        <ActionForm action={notificationSettingsAction} csrf={csrf}>
          <fieldset className="mb-4">
            <legend className="label">Email digest of followed threads</legend>
            <div className="space-y-1 text-sm">
              {(
                [
                  ["off", "Off"],
                  ["daily", "Daily summary"],
                  ["weekly", "Weekly summary"],
                ] as const
              ).map(([v, label]) => (
                <label key={v} className="flex items-center gap-2">
                  <input type="radio" name="emailDigest" value={v} defaultChecked={u.emailDigest === v} /> {label}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="mb-4 flex items-center gap-2 text-sm">
            <input type="checkbox" name="emailOnPm" defaultChecked={u.emailOnPm} /> Email me when I receive a private message
          </label>
          <SubmitButton>Save</SubmitButton>
        </ActionForm>
      </div>
    </section>
  );
}
