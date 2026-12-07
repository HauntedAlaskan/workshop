import { ActionForm, Field, SubmitButton } from "@/components/form";
import { UserLink } from "@/components/user";
import { Time } from "@/components/time";
import { getCtx, getCsrfToken, getGroupMap, requireUser } from "@/server/next";
import { listBlocks } from "@/server/services/messages";
import { blockUserAction, unblockUserAction } from "@/app/messages/actions";

export const metadata = { title: "Blocked users" };

export default async function BlockedPage() {
  const viewer = await requireUser("/settings/blocked");
  const [ctx, csrf, groups] = await Promise.all([getCtx(), getCsrfToken(), getGroupMap()]);
  const rows = await listBlocks(ctx, viewer.user.id);
  return (
    <section className="card" aria-labelledby="b-h">
      <h1 id="b-h" className="card-head">Blocked users</h1>
      <div className="p-4">
        <p className="muted mb-3 text-sm">Blocked members cannot send you private messages and do not trigger notifications for you. Their messages in shared conversations are hidden.</p>
        <ActionForm action={blockUserAction} csrf={csrf} resetOnSuccess className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1">
            <Field name="username" label="Username to block" required maxLength={30} />
          </div>
          <div className="mb-3">
            <SubmitButton className="btn btn-danger">Block</SubmitButton>
          </div>
        </ActionForm>
      </div>
      <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-3 p-3 text-sm">
            <div className="flex-1">
              <UserLink id={r.id} username={r.username} group={groups.get(r.groupId)} />{" "}
              <span className="muted text-xs">
                blocked <Time ts={r.createdAt} />
              </span>
            </div>
            <ActionForm action={unblockUserAction} csrf={csrf}>
              <input type="hidden" name="userId" value={r.id} />
              <SubmitButton className="btn btn-sm">Unblock</SubmitButton>
            </ActionForm>
          </li>
        ))}
        {rows.length === 0 && <li className="muted p-6 text-center">You have not blocked anyone.</li>}
      </ul>
    </section>
  );
}
