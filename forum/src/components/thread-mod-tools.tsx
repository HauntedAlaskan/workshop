import type { Thread } from "@/db/schema";
import { ActionForm, SubmitButton } from "./form";
import { ForumSelect, forumOptions } from "./mod-tools";
import { getCtx } from "@/server/next";
import { mergeCandidates } from "@/server/services/moderation";
import { prefixesForForum } from "@/server/services/forum";
import { postBulkAction, threadBulkAction, threadEditAction } from "@/app/mod/actions";

function FlagButton({ csrf, threadId, op, label }: { csrf: string; threadId: number; op: string; label: string }) {
  return (
    <ActionForm action={threadBulkAction} csrf={csrf}>
      <input type="hidden" name="threadIds" value={threadId} />
      <input type="hidden" name="op" value={op} />
      <SubmitButton className={`btn btn-sm ${op === "delete" ? "btn-danger" : ""}`} confirm={op === "delete" ? "Delete this thread?" : undefined}>
        {label}
      </SubmitButton>
    </ActionForm>
  );
}

/** Thread moderation toolbar: flags, move, merge, edit title/prefix, and bulk actions on selected posts. */
export async function ThreadModTools({ csrf, thread }: { csrf: string; thread: Thread }) {
  const ctx = await getCtx();
  const [options, candidates, prefixes] = await Promise.all([forumOptions(), mergeCandidates(ctx, thread), prefixesForForum(ctx, thread.forumId)]);
  return (
    <details className="card" open={thread.status !== "visible"}>
      <summary className="card-head cursor-pointer select-none">🛡 Moderation tools</summary>
      <div className="space-y-4 p-4 text-sm">
        <div className="flex flex-wrap gap-2">
          <FlagButton csrf={csrf} threadId={thread.id} op={thread.isLocked ? "unlock" : "lock"} label={thread.isLocked ? "Unlock" : "Lock"} />
          <FlagButton csrf={csrf} threadId={thread.id} op={thread.isSticky ? "unstick" : "stick"} label={thread.isSticky ? "Unstick" : "Stick"} />
          <FlagButton csrf={csrf} threadId={thread.id} op={thread.isAnnouncement ? "unannounce" : "announce"} label={thread.isAnnouncement ? "Remove announcement" : "Make announcement"} />
          {thread.status === "deleted" ? <FlagButton csrf={csrf} threadId={thread.id} op="restore" label="Restore thread" /> : <FlagButton csrf={csrf} threadId={thread.id} op="delete" label="Delete thread" />}
          {thread.status === "pending" && thread.firstPostId && (
            <ActionForm action={postBulkAction} csrf={csrf}>
              <input type="hidden" name="postIds" value={thread.firstPostId} />
              <input type="hidden" name="op" value="approve" />
              <SubmitButton className="btn btn-sm btn-primary">Approve thread</SubmitButton>
            </ActionForm>
          )}
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <ActionForm action={threadEditAction} csrf={csrf} className="space-y-2">
            <input type="hidden" name="threadId" value={thread.id} />
            <div>
              <label htmlFor="mt-title" className="label">
                Title
              </label>
              <input id="mt-title" name="title" className="input" defaultValue={thread.title} required maxLength={120} />
            </div>
            <div>
              <label htmlFor="mt-prefix" className="label">
                Prefix
              </label>
              <select id="mt-prefix" name="prefixId" className="input" defaultValue={thread.prefixId ?? ""}>
                <option value="">None</option>
                {prefixes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <SubmitButton className="btn btn-sm">Save title</SubmitButton>
          </ActionForm>

          <ActionForm action={threadBulkAction} csrf={csrf} className="space-y-2">
            <input type="hidden" name="threadIds" value={thread.id} />
            <input type="hidden" name="op" value="move" />
            <ForumSelect options={options} id="mt-move" defaultValue={thread.forumId} label="Move thread to" />
            <SubmitButton className="btn btn-sm">Move</SubmitButton>
          </ActionForm>

          <ActionForm action={threadBulkAction} csrf={csrf} className="space-y-2">
            <input type="hidden" name="threadIds" value={thread.id} />
            <input type="hidden" name="targetId" value={thread.id} />
            <input type="hidden" name="op" value="merge" />
            <input type="hidden" name="follow" value="1" />
            <div>
              <label htmlFor="mt-merge" className="label">
                Merge another thread into this one
              </label>
              <select id="mt-merge" name="sourceIds" className="input" required defaultValue="">
                <option value="" disabled>
                  Choose a thread in this forum...
                </option>
                {candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.id} {c.title}
                  </option>
                ))}
              </select>
            </div>
            <SubmitButton className="btn btn-sm" confirm="Merge the chosen thread into this one? Its posts move here and it disappears.">
              Merge
            </SubmitButton>
          </ActionForm>
        </div>

        <ActionForm action={postBulkAction} csrf={csrf} id="post-bulk" className="flex flex-wrap items-end gap-3 border-t border-[var(--border)] pt-4">
          <input type="hidden" name="threadId" value={thread.id} />
          <div>
            <label htmlFor="pb-op" className="label">
              With posts ticked below
            </label>
            <select id="pb-op" name="op" className="input" defaultValue="">
              <option value="" disabled>
                Choose...
              </option>
              <option value="delete">Delete (soft)</option>
              <option value="restore">Restore</option>
              <option value="approve">Approve</option>
              <option value="split">Split into new thread...</option>
              <option value="purge">Purge permanently (admins, deleted posts only)</option>
            </select>
          </div>
          <div className="min-w-40 flex-1">
            <label htmlFor="pb-title" className="label">
              New thread title (for split)
            </label>
            <input id="pb-title" name="title" className="input" maxLength={120} />
          </div>
          <ForumSelect options={options} id="pb-forum" defaultValue={thread.forumId} label="New thread forum (for split)" />
          <div className="min-w-40 flex-1">
            <label htmlFor="pb-reason" className="label">
              Reason (optional)
            </label>
            <input id="pb-reason" name="reason" className="input" maxLength={300} />
          </div>
          <SubmitButton className="btn" confirm="Apply this action to the ticked posts?">
            Apply
          </SubmitButton>
        </ActionForm>
      </div>
    </details>
  );
}
