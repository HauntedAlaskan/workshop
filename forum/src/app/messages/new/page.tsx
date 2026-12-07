import Link from "next/link";
import { ActionForm, Field, SubmitButton } from "@/components/form";
import { BBEditor } from "@/components/editor";
import { getCsrfToken, getSiteSettings, requireUser } from "@/server/next";
import { newConversationAction } from "../actions";

export const metadata = { title: "New message" };

export default async function NewMessagePage({ searchParams }: { searchParams: Promise<{ to?: string }> }) {
  const viewer = await requireUser("/messages/new");
  const [csrf, settings] = await Promise.all([getCsrfToken(), getSiteSettings()]);
  const to = ((await searchParams).to ?? "").slice(0, 300);
  if (!viewer.perms.canUsePm || viewer.perms.isBanned) return <div className="card p-6">You cannot send private messages.</div>;
  if (!viewer.user.emailVerifiedAt) return <div className="card p-6">Verify your email address before sending private messages.</div>;
  return (
    <div className="space-y-4">
      <nav className="muted text-sm" aria-label="Breadcrumb">
        <Link className="link" href="/messages">
          Messages
        </Link>{" "}
        › New
      </nav>
      <section className="card" aria-labelledby="new-h">
        <h1 id="new-h" className="card-head">New private message</h1>
        <div className="p-4">
          <ActionForm action={newConversationAction} csrf={csrf} refreshOnSuccess={false}>
            <Field name="to" label={`To (usernames separated by commas, max ${settings.maxPmRecipients})`} required defaultValue={to} maxLength={500} />
            <Field name="subject" label="Subject" required maxLength={120} />
            <BBEditor csrf={csrf} maxLength={settings.maxPostLength} label="Message" />
            <SubmitButton>Send message</SubmitButton>
          </ActionForm>
        </div>
      </section>
    </div>
  );
}
