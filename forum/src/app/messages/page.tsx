import Link from "next/link";
import { pageSchema } from "@/lib/validation";
import { ActionForm, SubmitButton } from "@/components/form";
import { Time } from "@/components/time";
import { UserLink } from "@/components/user";
import { getCtx, getCsrfToken, getGroupMap, requireUser } from "@/server/next";
import { listConversations, type Folder } from "@/server/services/messages";
import { leaveConversationsAction, markAllMessagesReadAction } from "./actions";

export const metadata = { title: "Messages" };

const FOLDERS: [Folder, string][] = [
  ["inbox", "Inbox"],
  ["sent", "Sent"],
  ["all", "All conversations"],
];

export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ folder?: string; page?: string }> }) {
  const viewer = await requireUser("/messages");
  const sp = await searchParams;
  const folder: Folder = sp.folder === "sent" || sp.folder === "all" ? sp.folder : "inbox";
  const page = pageSchema.parse(sp.page);
  const [ctx, csrf, groups] = await Promise.all([getCtx(), getCsrfToken(), getGroupMap()]);
  const { rows, hasMore } = await listConversations(ctx, viewer.user.id, folder, page);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Private messages</h1>
        <div className="flex gap-2">
          <ActionForm action={markAllMessagesReadAction} csrf={csrf}>
            <SubmitButton className="btn btn-sm">Mark all read</SubmitButton>
          </ActionForm>
          {viewer.perms.canUsePm && !viewer.perms.isBanned && (
            <Link className="btn btn-sm btn-primary" href="/messages/new">
              New message
            </Link>
          )}
        </div>
      </div>
      <nav aria-label="Folders" className="flex gap-1">
        {FOLDERS.map(([key, label]) => (
          <Link key={key} href={`/messages?folder=${key}`} className={`btn btn-sm ${folder === key ? "btn-primary" : ""}`} aria-current={folder === key ? "page" : undefined}>
            {label}
          </Link>
        ))}
        <Link href="/settings/blocked" className="btn btn-sm ml-auto">
          Blocked users
        </Link>
      </nav>

      <ActionForm action={leaveConversationsAction} csrf={csrf} className="card">
        <ul className="divide-y divide-[var(--border)]">
          {rows.map((c) => {
            const others = c.participants.filter((p) => p.userId !== viewer.user.id);
            const lastSeen = c.lastSenderId === viewer.user.id ? others.every((o) => o.lastReadAt != null && o.lastReadAt >= c.lastMessageAt) : null;
            return (
              <li key={c.id} className={`flex items-center gap-3 p-3 ${c.unread ? "bg-[var(--accent)]/5" : ""}`}>
                <input type="checkbox" name="ids" value={c.id} aria-label={`Select "${c.subject}"`} />
                <div className="min-w-0 flex-1">
                  {c.unread && <span className="sr-only">Unread: </span>}
                  <Link href={`/messages/${c.id}`} className={`hover:underline ${c.unread ? "font-bold" : ""}`}>
                    {c.subject}
                  </Link>
                  <div className="muted text-xs">
                    With{" "}
                    {others.length === 0
                      ? "nobody"
                      : others.map((o, i) => (
                          <span key={o.userId}>
                            {i > 0 && ", "}
                            <UserLink id={o.userId} username={o.username} group={groups.get(o.groupId)} />
                          </span>
                        ))}{" "}
                    · {c.messageCount} {c.messageCount === 1 ? "message" : "messages"}
                  </div>
                </div>
                <div className="muted text-right text-xs">
                  <Time ts={c.lastMessageAt} />
                  {lastSeen !== null && <div>{lastSeen ? "✓✓ Read" : "✓ Sent"}</div>}
                </div>
              </li>
            );
          })}
          {rows.length === 0 && <li className="muted p-6 text-center">No conversations here.</li>}
        </ul>
        {rows.length > 0 && (
          <div className="flex items-center justify-between border-t border-[var(--border)] p-3">
            <SubmitButton className="btn btn-sm btn-danger" confirm="Delete the selected conversations from your folders?">
              Delete selected
            </SubmitButton>
            <div className="flex gap-2">
              {page > 1 && (
                <Link className="btn btn-sm" href={`/messages?folder=${folder}&page=${page - 1}`}>
                  ‹ Newer
                </Link>
              )}
              {hasMore && (
                <Link className="btn btn-sm" href={`/messages?folder=${folder}&page=${page + 1}`}>
                  Older ›
                </Link>
              )}
            </div>
          </div>
        )}
      </ActionForm>
    </div>
  );
}
