import Link from "next/link";
import { renderBBCode } from "@/lib/bbcode";
import { ActionForm, SubmitButton } from "@/components/form";
import { Time } from "@/components/time";
import { getCtx, getCsrfToken, getForumAccess, requireStaff } from "@/server/next";
import { pendingQueue } from "@/server/services/moderation";
import { postBulkAction } from "../actions";

export const metadata = { title: "Approval queue" };

export default async function QueuePage() {
  await requireStaff();
  const [ctx, access, csrf] = await Promise.all([getCtx(), getForumAccess(), getCsrfToken()]);
  const rows = await pendingQueue(ctx, access);
  return (
    <>
      <h1 className="text-2xl font-bold">Approval queue</h1>
      <p className="muted text-sm">New members' first posts wait here until approved. Approving publishes them with the usual credits and notifications.</p>
      <ActionForm action={postBulkAction} csrf={csrf} className="space-y-3">
        {rows.map((r) => {
          const isThread = r.thread.firstPostId === r.post.id;
          return (
            <article key={r.post.id} className="card p-4 text-sm">
              <div className="flex flex-wrap items-start gap-3">
                <input type="checkbox" name="postIds" value={r.post.id} aria-label={`Select post #${r.post.id}`} className="mt-1" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span>
                      {isThread ? "New thread" : "Reply in"}{" "}
                      <Link className="font-semibold hover:underline" href={`/post/${r.post.id}`}>
                        {r.thread.title}
                      </Link>{" "}
                      by{" "}
                      <Link className="link" href={`/mod/users/${r.post.userId}`}>
                        {r.username ?? "deleted user"}
                      </Link>{" "}
                      <span className="muted">
                        ({r.userPosts} posts, joined <Time ts={r.userCreatedAt} mode="date" />)
                      </span>
                    </span>
                    <span className="muted text-xs">
                      <Time ts={r.post.createdAt} />
                    </span>
                  </div>
                  <div className="bbcode mt-2 max-h-60 overflow-auto rounded bg-[var(--panel-2)] p-2" dangerouslySetInnerHTML={{ __html: renderBBCode(r.post.content, { canSeeHidden: true }) }} />
                </div>
              </div>
            </article>
          );
        })}
        {rows.length === 0 ? (
          <p className="card muted p-6 text-center">The queue is empty.</p>
        ) : (
          <div className="card flex flex-wrap items-end gap-2 p-3">
            <div className="min-w-48 flex-1">
              <label htmlFor="q-reason" className="label">
                Rejection reason (sent to the author)
              </label>
              <input id="q-reason" name="reason" className="input" maxLength={300} />
            </div>
            <SubmitButton className="btn btn-primary" name="op" value="approve">
              Approve selected
            </SubmitButton>
            <SubmitButton className="btn btn-danger" name="op" value="reject" confirm="Reject the selected posts?">
              Reject selected
            </SubmitButton>
          </div>
        )}
      </ActionForm>
    </>
  );
}
