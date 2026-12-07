import Link from "next/link";
import { notFound } from "next/navigation";
import { count, desc, eq } from "drizzle-orm";
import { attachments, ncmecCases, posts, threads, users } from "@/db/schema";
import { HELD } from "@/lib/constants";
import { idSchema } from "@/lib/validation";
import { ActionForm, FormMessage, SubmitButton } from "@/components/form";
import { Time } from "@/components/time";
import { getCsrfToken, getCtx, getForumAccess, requireStaff } from "@/server/next";
import { ncmecFlagAction } from "../../actions";

export const metadata = { title: "Escalate to NCMEC" };

/**
 * Confirmation step before a moderator escalates a post as apparent CSAM. Deliberately shows no
 * post content: the moderator has already seen it, and nobody should need to look at it again.
 */
export default async function NcmecFlagPage({ params }: { params: Promise<{ postId: string }> }) {
  const viewer = await requireStaff();
  const id = idSchema.safeParse((await params).postId);
  if (!id.success) notFound();
  const [ctx, access, csrf] = await Promise.all([getCtx(), getForumAccess(), getCsrfToken()]);
  const row = await ctx.db
    .select({ post: posts, thread: threads, author: users.username })
    .from(posts)
    .innerJoin(threads, eq(threads.id, posts.threadId))
    .leftJoin(users, eq(users.id, posts.userId))
    .where(eq(posts.id, id.data))
    .get();
  if (!row || !access.get(row.thread.forumId).canView) notFound();
  const held = row.post.status === HELD || row.thread.status === HELD;
  const existing = held ? await ctx.db.select().from(ncmecCases).where(eq(ncmecCases.postId, row.post.id)).orderBy(desc(ncmecCases.id)).get() : null;
  const files = (await ctx.db.select({ n: count() }).from(attachments).where(eq(attachments.postId, row.post.id)).get())?.n ?? 0;
  const isOpening = row.thread.firstPostId === row.post.id;

  return (
    <>
      <h1 className="text-2xl font-bold">Escalate to NCMEC</h1>
      <section className="card p-4 text-sm" aria-labelledby="post-h">
        <h2 id="post-h" className="sr-only">
          Post
        </h2>
        <p>
          Post #{row.post.id} by <strong>{row.author ?? "deleted user"}</strong> in “{held ? "[hidden]" : row.thread.title}”, posted <Time ts={row.post.createdAt} />.
          {files > 0 && ` ${files} attached file${files === 1 ? "" : "s"}.`}
        </p>
      </section>

      {held ? (
        <section className="card p-4 text-sm" role="status">
          <p className="font-semibold">This post has already been escalated{existing ? ` (case #${existing.id})` : ""}.</p>
          <p className="mt-1">It is hidden from everyone and the admins have been alerted. There is nothing more you need to do.</p>
          {existing && (
            <p className="mt-1">{existing.banApplied ? "The poster has been banned and logged out." : "The poster was not banned. An admin will decide what to do about the account."}</p>
          )}
          <p className="mt-3">
            <Link className="btn btn-sm" href="/mod">
              Back to Mod CP
            </Link>
          </p>
        </section>
      ) : (
        <section className="card space-y-3 p-4 text-sm" aria-labelledby="what-h">
          <h2 id="what-h" className="font-semibold">
            Use this only for apparent child sexual abuse material
          </h2>
          <p>
            That means sexual images or videos of anyone who appears to be under 18, or links to them. For anything else, such as adult content, gore or harassment, use the normal
            delete, warn and ban tools instead.
          </p>
          <p>When you escalate:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>The {isOpening ? "whole thread" : "post"} is hidden from everyone at once, moderators included. You won't be able to open it again.</li>
            <li>Its files are moved to locked storage and kept as evidence. Nothing is deleted.</li>
            <li>The poster is banned and logged out (untick below if you'd rather an admin decide). The ban message doesn't mention this report.</li>
            <li>Every admin gets an email and a notification, and an admin files the report with NCMEC.</li>
          </ul>
          <p className="font-semibold">
            Don't download, screenshot, copy or share the material, even with other staff. Don't tell the poster or anyone else about the report.
          </p>
          <ActionForm action={ncmecFlagAction} csrf={csrf} className="space-y-3">
            <input type="hidden" name="postId" value={row.post.id} />
            <div>
              <label htmlFor="ncmec-notes" className="label">
                Notes for the admins (optional)
              </label>
              <textarea
                id="ncmec-notes"
                name="notes"
                className="input min-h-24"
                maxLength={2000}
                placeholder="Describe what you saw in words, without links: for example, how many images and why the person appears to be a minor."
              />
            </div>
            <label className="flex items-start gap-2">
              <input type="checkbox" name="ban" defaultChecked /> Ban the poster permanently and log them out
            </label>
            <label className="flex items-start gap-2">
              <input type="checkbox" name="confirm" required /> I believe this post contains apparent child sexual abuse material
            </label>
            <FormMessage />
            <SubmitButton className="btn btn-danger" confirm="Hide this content and escalate it to the admins for an NCMEC report?">
              Escalate and hide
            </SubmitButton>
          </ActionForm>
          {!viewer.perms.isAdmin && <p className="muted text-xs">Only admins can see the case once it's open.</p>}
        </section>
      )}
    </>
  );
}
