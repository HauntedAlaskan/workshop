import Link from "next/link";
import type { PostView } from "@/server/services/posts";
import { ActionForm, SubmitButton } from "./form";
import { MultiQuoteButton, ReactionBar } from "./post-client";
import { Time } from "./time";
import { Avatar, GroupBadge, TitleText, UserLink } from "./user";
import { PostModTools } from "./post-mod-tools";
import { deletePostAction } from "@/app/forum-actions";

export function Postbit({
  view,
  csrf,
  viewerId,
  canReply,
  canReact,
  staff,
  isAdmin,
  threadId,
}: {
  view: PostView;
  csrf: string;
  viewerId: number | null;
  canReply: boolean;
  canReact: boolean;
  staff: boolean;
  isAdmin: boolean;
  threadId: number;
}) {
  const { post, author, group, rank } = view;
  const deleted = !author || !!author.deletedAt;
  const own = viewerId === post.userId;
  return (
    <article
      id={`pid${post.id}`}
      aria-labelledby={`pid${post.id}-author`}
      className={`card scroll-mt-4 overflow-hidden ${post.status === "pending" ? "border-amber-500/50" : post.status === "deleted" ? "border-red-500/50 opacity-75" : ""}`}
    >
      <div className="flex flex-col md:flex-row">
        <aside className="flex gap-3 border-b border-[var(--border)] bg-[var(--panel-2)] p-3 text-xs md:w-48 md:shrink-0 md:flex-col md:border-b-0 md:border-r">
          {author && !deleted ? <Avatar user={author} size={72} /> : <Avatar user={{ username: "?" }} size={72} />}
          <div className="min-w-0 space-y-1">
            <div id={`pid${post.id}-author`} className="text-sm">
              {deleted ? <span className="muted">Deleted user</span> : <UserLink id={author!.id} username={author!.username} group={group} />}
            </div>
            {author?.displayTitle && (
              <div className="italic">
                <TitleText text={author.displayTitle} group={group} />
              </div>
            )}
            {group && <GroupBadge group={group} />}
            {rank && (
              <div title={rank.title}>
                <span style={rank.color ? { color: rank.color } : undefined}>{rank.title}</span>
                <div aria-label={`${rank.stars} stars`} className="text-amber-400">
                  {"★".repeat(Math.min(rank.stars, 10))}
                </div>
              </div>
            )}
            {author && !deleted && (
              <dl className="muted grid grid-cols-[auto_1fr] gap-x-2">
                <dt>Posts:</dt>
                <dd>{author.postCount}</dd>
                <dt>Rep:</dt>
                <dd className={author.reputation > 0 ? "text-green-500" : author.reputation < 0 ? "text-red-500" : ""}>
                  <Link className="hover:underline" href={`/user/${author.id}/reputation`}>
                    {author.reputation}
                  </Link>
                </dd>
                <dt>Credits:</dt>
                <dd>{author.credits}</dd>
                <dt>Joined:</dt>
                <dd>
                  <Time ts={author.createdAt} mode="date" />
                </dd>
                {staff && author.warningPoints > 0 && (
                  <>
                    <dt>Warn:</dt>
                    <dd className="text-amber-500">{author.warningPoints} pts</dd>
                  </>
                )}
              </dl>
            )}
            {view.awards.length > 0 && (
              <div className="flex flex-wrap gap-1" aria-label="Awards">
                {view.awards.map((a, i) =>
                  a.imageKey ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={i} src={`/files/${a.imageKey}`} alt={a.name} title={a.name} className="h-5 w-5" />
                  ) : (
                    <span key={i} title={a.name} role="img" aria-label={a.name}>
                      {a.icon}
                    </span>
                  ),
                )}
              </div>
            )}
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-2 text-xs muted">
            <span>
              <Time ts={post.createdAt} mode="full" />
              {post.status === "pending" && <span className="badge ml-2 bg-amber-500/15 text-amber-500">Awaiting approval</span>}
              {post.status === "deleted" && <span className="badge ml-2 bg-red-500/15 text-red-500">Deleted</span>}
              {isAdmin && post.ip && <span className="ml-2" title="IP address (admins only)">IP: {post.ip}</span>}
            </span>
            <Link href={`/post/${post.id}`} className="hover:underline" aria-label={`Permalink to post ${view.position}`}>
              #{view.position}
            </Link>
          </header>
          <div className="bbcode flex-1 px-4 py-3" dangerouslySetInnerHTML={{ __html: view.html }} />
          {view.attachments.length > 0 && (
            <div className="mx-4 mb-3 rounded-md border border-[var(--border)] p-2 text-sm">
              <div className="muted mb-1 text-xs font-semibold">Attachments</div>
              <ul className="space-y-1">
                {view.attachments.map((a) => (
                  <li key={a.id}>
                    {a.mime.startsWith("image/") ? "🖼️" : "📄"}{" "}
                    <a className="link" href={`/files/${a.r2Key}`} target="_blank" rel="noreferrer">
                      {a.filename}
                    </a>{" "}
                    <span className="muted text-xs">
                      ({Math.ceil(a.size / 1024)} KB, {a.downloads} downloads)
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {post.editedAt && (
            <p className="muted px-4 pb-2 text-xs italic">
              Last edited <Time ts={post.editedAt} /> by {view.editedByName ?? "unknown"}
              {post.editCount > 1 ? ` (${post.editCount} edits)` : ""}
              {staff && (
                <>
                  {" · "}
                  <Link className="link" href={`/post/${post.id}/history`}>
                    view history
                  </Link>
                </>
              )}
            </p>
          )}
          {view.signatureHtml && <div className="bbcode muted mx-4 mb-3 max-h-40 overflow-hidden border-t border-[var(--border)] pt-2 text-xs" dangerouslySetInnerHTML={{ __html: view.signatureHtml }} />}
          <footer className="flex flex-wrap items-center gap-1 border-t border-[var(--border)] px-3 py-2">
            <ReactionBar postId={post.id} csrf={csrf} initial={view.reactions} mine={view.myReaction} canReact={canReact && !own && post.status === "visible"} />
            <div className="ml-auto flex flex-wrap items-center gap-1">
              {canReply && post.status === "visible" && (
                <>
                  <Link className="btn btn-sm" href={`/thread/${threadId}/reply?quote=${post.id}`}>
                    ❝ Quote
                  </Link>
                  <MultiQuoteButton postId={post.id} />
                </>
              )}
              {viewerId && !own && author && !deleted && (
                <Link className="btn btn-sm" href={`/user/${author.id}/reputation?post=${post.id}`}>
                  ± Rep
                </Link>
              )}
              {viewerId && !own && (
                <Link className="btn btn-sm" href={`/report?type=post&id=${post.id}`}>
                  ⚑ Report
                </Link>
              )}
              {view.canEdit && (
                <Link className="btn btn-sm" href={`/post/${post.id}/edit`}>
                  ✎ Edit
                </Link>
              )}
              {view.canDelete && post.status !== "deleted" && (
                <ActionForm action={deletePostAction} csrf={csrf} refreshOnSuccess={false}>
                  <input type="hidden" name="postId" value={post.id} />
                  <SubmitButton className="btn btn-sm" confirm={view.position === 1 ? "Delete this post? Deleting the first post deletes the whole thread." : "Delete this post?"}>
                    🗑 Delete
                  </SubmitButton>
                </ActionForm>
              )}
              {staff && <PostModTools csrf={csrf} postId={post.id} status={post.status} authorId={post.userId} />}
            </div>
          </footer>
        </div>
      </div>
    </article>
  );
}
