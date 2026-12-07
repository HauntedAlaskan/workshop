import type { ReactNode } from "react";
import { ActionForm, SubmitButton } from "./form";
import { getCtx, getForumAccess } from "@/server/next";
import { forumTree, type ForumNode } from "@/server/services/forum";
import { threadBulkAction } from "@/app/mod/actions";

/** All forums the viewer can see, flattened with depth for <select> menus. */
export async function forumOptions() {
  const [ctx, access] = await Promise.all([getCtx(), getForumAccess()]);
  const tree = await forumTree(ctx, access);
  const out: { id: number; title: string; depth: number; category: string }[] = [];
  const walk = (fs: ForumNode[], depth: number, category: string) => fs.forEach((f) => (out.push({ id: f.id, title: f.title, depth, category }), walk(f.children, depth + 1, category)));
  tree.forEach((c) => walk(c.forums, 0, c.title));
  return out;
}

export function ForumSelect({ options, name = "forumId", id, defaultValue, label = "Destination forum" }: { options: Awaited<ReturnType<typeof forumOptions>>; name?: string; id: string; defaultValue?: number; label?: string }) {
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <select id={id} name={name} className="input" defaultValue={defaultValue}>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {"- ".repeat(o.depth)}
            {o.title}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Wraps a thread list with moderator bulk actions; the rows' checkboxes (name="threadIds") submit with it. */
export async function ForumModTools({ enabled, csrf, forumId, children }: { enabled: boolean; csrf: string; forumId: number; children: ReactNode }) {
  if (!enabled) return <>{children}</>;
  const options = await forumOptions();
  return (
    <ActionForm action={threadBulkAction} csrf={csrf} className="space-y-2">
      {children}
      <fieldset className="card flex flex-wrap items-end gap-3 p-3 text-sm">
        <legend className="sr-only">Moderate selected threads</legend>
        <div>
          <label htmlFor="bulk-op" className="label">
            With selected threads
          </label>
          <select id="bulk-op" name="op" className="input" defaultValue="">
            <option value="" disabled>
              Choose...
            </option>
            <option value="lock">Lock</option>
            <option value="unlock">Unlock</option>
            <option value="stick">Make sticky</option>
            <option value="unstick">Remove sticky</option>
            <option value="announce">Make announcement</option>
            <option value="unannounce">Remove announcement</option>
            <option value="move">Move to forum...</option>
            <option value="merge">Merge into oldest selected</option>
            <option value="delete">Delete (soft)</option>
            <option value="restore">Restore</option>
          </select>
        </div>
        <ForumSelect options={options} id="bulk-forum" defaultValue={forumId} label={`Move to (for "Move")`} />
        <div className="min-w-40 flex-1">
          <label htmlFor="bulk-reason" className="label">
            Reason (optional, logged)
          </label>
          <input id="bulk-reason" name="reason" className="input" maxLength={300} />
        </div>
        <SubmitButton className="btn" confirm="Apply this action to the selected threads?">
          Apply
        </SubmitButton>
      </fieldset>
    </ActionForm>
  );
}
