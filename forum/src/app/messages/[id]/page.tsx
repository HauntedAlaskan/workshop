import Link from "next/link";
import { notFound } from "next/navigation";
import { renderBBCode } from "@/lib/bbcode";
import { idSchema, pageSchema } from "@/lib/validation";
import { ActionForm, SubmitButton } from "@/components/form";
import { BBEditor } from "@/components/editor";
import { Avatar, UserLink } from "@/components/user";
import { Time } from "@/components/time";
import { Pagination } from "@/components/pagination";
import { getCtx, getCsrfToken, getGroupMap, getSiteSettings, requireUser } from "@/server/next";
import { getConversation, readBy } from "@/server/services/messages";
import { NotFoundError } from "@/server/ctx";
import { leaveConversationsAction, replyMessageAction } from "../actions";

export const metadata = { title: "Conversation" };

export default async function ConversationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ page?: string }> }) {
  const parsed = idSchema.safeParse((await params).id);
  if (!parsed.success) notFound();
  const viewer = await requireUser(`/messages/${parsed.data}`);
  const [ctx, csrf, groups, settings] = await Promise.all([getCtx(), getCsrfToken(), getGroupMap(), getSiteSettings()]);
  const requested = (await searchParams).page;
  const data = await getConversation(ctx, viewer, parsed.data, requested ? pageSchema.parse(requested) : 1_000_000).catch((e) => {
    if (e instanceof NotFoundError) notFound();
    throw e;
  });
  const { conversation, participants, messages, page, pages, blockedIds } = data;
  const last = messages[messages.length - 1];
  const canReply = viewer.perms.canUsePm && !viewer.perms.isBanned && participants.some((p) => p.userId !== viewer.user.id && !p.deleted);

  return (
    <div className="space-y-4">
      <nav className="muted text-sm" aria-label="Breadcrumb">
        <Link className="link" href="/messages">
          Messages
        </Link>{" "}
        › {conversation.subject}
      </nav>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">{conversation.subject}</h1>
          <p className="muted text-sm">
            Participants:{" "}
            {participants.map((p, i) => (
              <span key={p.userId}>
                {i > 0 && ", "}
                <UserLink id={p.deleted ? null : p.userId} username={p.username} group={groups.get(p.groupId)} />
                {p.leftAt && <span className="text-xs"> (deleted it)</span>}
              </span>
            ))}
          </p>
        </div>
        <ActionForm action={leaveConversationsAction} csrf={csrf}>
          <input type="hidden" name="ids" value={conversation.id} />
          <input type="hidden" name="redirect" value="1" />
          <SubmitButton className="btn btn-sm btn-danger" confirm="Delete this conversation from your folders? It reappears if someone replies.">
            Delete conversation
          </SubmitButton>
        </ActionForm>
      </div>
      <Pagination page={page} pages={pages} href={(p) => `/messages/${conversation.id}?page=${p}`} />
      <ol className="space-y-3">
        {messages.map((m) => {
          const mine = m.userId === viewer.user.id;
          const seenBy = mine ? readBy(m, participants) : [];
          const blocked = blockedIds.has(m.userId);
          return (
            <li key={m.id} id={`m${m.id}`} className={`card flex gap-3 p-4 ${mine ? "border-[var(--accent)]/40" : ""}`}>
              <div className="shrink-0">
                <Avatar user={{ username: m.username ?? "?", avatarKey: m.avatarKey }} size={40} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <UserLink id={m.userId} username={m.username} group={groups.get(m.groupId ?? 0)} />
                  <span className="muted flex items-center gap-2 text-xs">
                    <Time ts={m.createdAt} />
                    {!mine && (
                      <Link className="hover:underline" href={`/report?type=pm&id=${m.id}`}>
                        ⚑ Report
                      </Link>
                    )}
                  </span>
                </div>
                {blocked ? (
                  <p className="muted mt-2 text-sm italic">Message from a member you blocked.</p>
                ) : (
                  <div className="bbcode mt-2" dangerouslySetInnerHTML={{ __html: renderBBCode(m.content, { canSeeHidden: true, mentions: true }) }} />
                )}
                {mine && m.id === last?.id && (
                  <p className="muted mt-2 text-right text-xs" aria-label="Read receipt">
                    {seenBy.length ? `✓✓ Seen by ${seenBy.join(", ")}` : "✓ Delivered"}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {canReply ? (
        <section className="card" aria-labelledby="reply-h">
          <h2 id="reply-h" className="card-head">Reply</h2>
          <div className="p-4">
            <ActionForm action={replyMessageAction} csrf={csrf} resetOnSuccess>
              <input type="hidden" name="conversationId" value={conversation.id} />
              <BBEditor csrf={csrf} maxLength={settings.maxPostLength} rows={5} label="Your reply" />
              <SubmitButton>Send reply</SubmitButton>
            </ActionForm>
          </div>
        </section>
      ) : (
        <p className="muted text-sm">You cannot reply to this conversation.</p>
      )}
    </div>
  );
}
