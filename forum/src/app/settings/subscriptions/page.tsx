import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { threads, threadSubscriptions } from "@/db/schema";
import { ActionForm, SubmitButton } from "@/components/form";
import { Time } from "@/components/time";
import { getCtx, getCsrfToken, getForumAccess, requireUser } from "@/server/next";
import { subscribeAction } from "@/app/forum-actions";

export const metadata = { title: "Followed threads" };

export default async function SubscriptionsPage() {
  const viewer = await requireUser("/settings/subscriptions");
  const [ctx, csrf, access] = await Promise.all([getCtx(), getCsrfToken(), getForumAccess()]);
  const rows = await ctx.db
    .select({ threadId: threads.id, title: threads.title, forumId: threads.forumId, lastPostAt: threads.lastPostAt, replyCount: threads.replyCount, status: threads.status, since: threadSubscriptions.createdAt })
    .from(threadSubscriptions)
    .innerJoin(threads, eq(threads.id, threadSubscriptions.threadId))
    .where(and(eq(threadSubscriptions.userId, viewer.user.id)))
    .orderBy(desc(threads.lastPostAt))
    .limit(500);
  return (
    <section className="card" aria-labelledby="s-h">
      <h1 id="s-h" className="card-head">Followed threads ({rows.length})</h1>
      <p className="muted px-4 pt-3 text-sm">You are notified about new replies in these threads and they are included in your email digest.</p>
      <ul className="divide-y divide-[var(--border)]">
        {rows.map((r) => {
          const readable = r.status === "visible" && access.get(r.forumId).canRead;
          return (
            <li key={r.threadId} className="flex items-center gap-3 p-3 text-sm">
              <div className="min-w-0 flex-1">
                {readable ? (
                  <Link className="font-semibold hover:underline" href={`/thread/${r.threadId}`}>
                    {r.title}
                  </Link>
                ) : (
                  <span className="muted">Unavailable thread</span>
                )}
                <div className="muted text-xs">
                  {r.replyCount} replies · last post <Time ts={r.lastPostAt} /> · following since <Time ts={r.since} mode="date" />
                </div>
              </div>
              <ActionForm action={subscribeAction} csrf={csrf}>
                <input type="hidden" name="threadId" value={r.threadId} />
                <input type="hidden" name="on" value="0" />
                <SubmitButton className="btn btn-sm">Unfollow</SubmitButton>
              </ActionForm>
            </li>
          );
        })}
        {rows.length === 0 && <li className="muted p-6 text-center">You are not following any threads. Use “Follow thread” on a thread to add it.</li>}
      </ul>
    </section>
  );
}
