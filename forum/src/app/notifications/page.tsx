import Link from "next/link";
import { pageSchema } from "@/lib/validation";
import { ActionForm, SubmitButton } from "@/components/form";
import { Time } from "@/components/time";
import { getCtx, getCsrfToken, requireUser } from "@/server/next";
import { listNotifications, notificationLink } from "@/server/services/notify";
import { deleteReadNotificationsAction, markNotificationsReadAction } from "../messages/actions";

export const metadata = { title: "Notifications" };

const ICON: Record<string, string> = { reply: "💬", quote: "❝", mention: "@", rep: "⭐", pm: "✉️", like: "👍", warning: "⚠️", award: "🏅", credits: "🪙", moderation: "🛡️" };

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const viewer = await requireUser("/notifications");
  const page = pageSchema.parse((await searchParams).page);
  const [ctx, csrf] = await Promise.all([getCtx(), getCsrfToken()]);
  const rows = await listNotifications(ctx, viewer.user.id, page);
  const list = rows.slice(0, 30);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Notifications</h1>
        <div className="flex gap-2">
          <ActionForm action={markNotificationsReadAction} csrf={csrf}>
            <SubmitButton className="btn btn-sm">Mark all read</SubmitButton>
          </ActionForm>
          <ActionForm action={deleteReadNotificationsAction} csrf={csrf}>
            <SubmitButton className="btn btn-sm btn-danger" confirm="Delete all read notifications?">
              Clear read
            </SubmitButton>
          </ActionForm>
          <Link className="btn btn-sm" href="/settings/notifications">
            Settings
          </Link>
        </div>
      </div>
      <section className="card">
        <ul className="divide-y divide-[var(--border)]">
          {list.map((n) => (
            <li key={n.id} className={`flex items-start gap-3 p-3 ${n.isRead ? "" : "bg-[var(--accent)]/5"}`}>
              <span aria-hidden className="w-6 text-center text-lg">
                {ICON[n.type] ?? "•"}
              </span>
              <div className="min-w-0 flex-1">
                {!n.isRead && <span className="sr-only">Unread: </span>}
                <Link href={notificationLink(n)} className={`break-words hover:underline ${n.isRead ? "" : "font-semibold"}`}>
                  {n.text}
                </Link>
                <div className="muted text-xs">
                  <Time ts={n.createdAt} />
                </div>
              </div>
              {!n.isRead && (
                <ActionForm action={markNotificationsReadAction} csrf={csrf}>
                  <input type="hidden" name="ids" value={n.id} />
                  <SubmitButton className="btn btn-sm">Mark read</SubmitButton>
                </ActionForm>
              )}
            </li>
          ))}
          {list.length === 0 && <li className="muted p-6 text-center">No notifications.</li>}
        </ul>
      </section>
      <div className="flex justify-between">
        {page > 1 ? (
          <Link className="btn btn-sm" href={`/notifications?page=${page - 1}`}>
            ‹ Newer
          </Link>
        ) : (
          <span />
        )}
        {rows.length > 30 && (
          <Link className="btn btn-sm" href={`/notifications?page=${page + 1}`}>
            Older ›
          </Link>
        )}
      </div>
    </div>
  );
}
