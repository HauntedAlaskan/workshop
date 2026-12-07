import Link from "next/link";
import { pageSchema } from "@/lib/validation";
import { toPlainText } from "@/lib/bbcode";
import { ActionForm, SubmitButton } from "@/components/form";
import { Time } from "@/components/time";
import { getCtx, getCsrfToken, getForumAccess, requireStaff } from "@/server/next";
import { deletedContent } from "@/server/services/moderation";
import { postBulkAction } from "../actions";

export const metadata = { title: "Deleted content" };

export default async function DeletedPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const viewer = await requireStaff();
  const page = pageSchema.parse((await searchParams).page);
  const [ctx, access, csrf] = await Promise.all([getCtx(), getForumAccess(), getCsrfToken()]);
  const { rows, hasMore } = await deletedContent(ctx, access, page);
  return (
    <>
      <h1 className="text-2xl font-bold">Deleted content</h1>
      <p className="muted text-sm">Soft-deleted posts and threads stay here until restored{viewer.perms.isAdmin ? " or purged" : ""}.</p>
      <ActionForm action={postBulkAction} csrf={csrf} className="card">
        <ul className="divide-y divide-[var(--border)] text-sm">
          {rows.map((r) => (
            <li key={r.post.id} className="flex items-start gap-3 p-3">
              <input type="checkbox" name="postIds" value={r.post.id} aria-label={`Select post #${r.post.id}`} className="mt-1" />
              <div className="min-w-0 flex-1">
                <div>
                  {r.thread.firstPostId === r.post.id ? "Thread " : "Post in "}
                  <Link className="font-semibold hover:underline" href={`/post/${r.post.id}`}>
                    {r.thread.title}
                  </Link>{" "}
                  by {r.username ?? "deleted user"}
                </div>
                <p className="muted line-clamp-2">{toPlainText(r.post.content).slice(0, 200)}</p>
                <p className="muted text-xs">
                  Deleted by {r.deleter ?? "unknown"} <Time ts={r.post.deletedAt} />
                </p>
              </div>
            </li>
          ))}
          {rows.length === 0 && <li className="muted p-6 text-center">Nothing deleted.</li>}
        </ul>
        {rows.length > 0 && (
          <div className="flex flex-wrap gap-2 border-t border-[var(--border)] p-3">
            <SubmitButton className="btn btn-primary" name="op" value="restore">
              Restore selected
            </SubmitButton>
            {viewer.perms.isAdmin && (
              <SubmitButton className="btn btn-danger" name="op" value="purge" confirm="Permanently delete the selected content? This cannot be undone.">
                Purge selected
              </SubmitButton>
            )}
          </div>
        )}
      </ActionForm>
      <div className="flex justify-between">
        {page > 1 ? (
          <Link className="btn btn-sm" href={`/mod/deleted?page=${page - 1}`}>
            ‹ Newer
          </Link>
        ) : (
          <span />
        )}
        {hasMore && (
          <Link className="btn btn-sm" href={`/mod/deleted?page=${page + 1}`}>
            Older ›
          </Link>
        )}
      </div>
    </>
  );
}
