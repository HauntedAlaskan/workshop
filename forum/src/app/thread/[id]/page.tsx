import Link from "next/link";
import { notFound } from "next/navigation";
import { AppError } from "@/server/ctx";
import { ActionForm, SubmitButton } from "@/components/form";
import { BBEditor } from "@/components/editor";
import { Breadcrumbs, PrefixBadge } from "@/components/forum-list";
import { Pagination } from "@/components/pagination";
import { Postbit } from "@/components/postbit";
import { ThreadModTools } from "@/components/thread-mod-tools";
import { UserLink } from "@/components/user";
import { idSchema, pageSchema } from "@/lib/validation";
import { getCsrfToken, getCtx, getForumAccess, getGroupMap, getSiteSettings, getViewer } from "@/server/next";
import { forumBreadcrumbs } from "@/server/services/forum";
import { getThreadView } from "@/server/services/posts";
import { onlineUsers, trackPresence } from "@/server/services/activity";
import { replyAction, subscribeAction } from "../../forum-actions";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return {};
  try {
    const v = await getThreadView(await getCtx(), await getViewer(), await getForumAccess(), id.data, 1);
    return { title: v.thread.title };
  } catch {
    return {};
  }
}

export default async function ThreadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ page?: string; pending?: string }> }) {
  const idParse = idSchema.safeParse((await params).id);
  if (!idParse.success) notFound();
  const sp = await searchParams;
  const [ctx, viewer, access, groups, settings, csrf] = await Promise.all([getCtx(), getViewer(), getForumAccess(), getGroupMap(), getSiteSettings(), getCsrfToken()]);
  let view;
  try {
    view = await getThreadView(ctx, viewer, access, idParse.data, pageSchema.parse(sp.page));
  } catch (e) {
    if (e instanceof AppError && e.status === 403) return <div className="card p-6">{e.message}</div>;
    notFound();
  }
  const { thread, forum } = view;
  const location = `thread:${thread.id}`;
  const [crumbs, viewing] = await Promise.all([forumBreadcrumbs(ctx, forum.id), onlineUsers(ctx, 15, location)]);
  ctx.waitUntil(trackPresence(ctx, viewer.user?.id ?? null, location, viewer.user?.hideOnline).catch(() => {}));
  const perms = access.get(forum.id);
  const href = (p: number) => `/thread/${thread.id}?page=${p}`;

  return (
    <div className="space-y-4">
      <Breadcrumbs items={[...crumbs.map((c) => ({ label: c.title, href: `/forum/${c.id}` })), { label: thread.title }]} />
      {sp.pending && (
        <div role="status" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm">
          Thanks! Your post was submitted and will appear once a moderator approves it.
        </div>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold break-words">
            <PrefixBadge prefix={view.prefix} />
            {thread.title}
          </h1>
          <p className="muted text-sm">
            {thread.isAnnouncement && "📢 Announcement · "}
            {thread.isSticky && "📌 Sticky · "}
            {thread.isLocked && "🔒 Locked · "}
            {thread.status === "deleted" && "🗑 Deleted · "}
            {thread.status === "pending" && "⏳ Awaiting approval · "}
            {thread.replyCount} replies · {thread.viewCount} views
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {viewer.user && (
            <ActionForm action={subscribeAction} csrf={csrf}>
              <input type="hidden" name="threadId" value={thread.id} />
              <input type="hidden" name="on" value={view.subscribed ? "0" : "1"} />
              <SubmitButton className="btn">{view.subscribed ? "★ Following" : "☆ Follow thread"}</SubmitButton>
            </ActionForm>
          )}
          {view.canReply && (
            <Link className="btn btn-primary" href={`/thread/${thread.id}/reply`}>
              Reply
            </Link>
          )}
        </div>
      </div>

      {view.staff && <ThreadModTools csrf={csrf} thread={thread} />}

      <Pagination page={view.page} pages={view.pages} href={href} />
      <div className="space-y-3">
        {view.posts.map((p) => (
          <Postbit
            key={p.post.id}
            view={p}
            csrf={csrf}
            viewerId={viewer.user?.id ?? null}
            canReply={view.canReply}
            canReact={!!viewer.user && viewer.perms.canReact}
            staff={view.staff}
            isAdmin={viewer.perms.isAdmin}
            threadId={thread.id}
          />
        ))}
      </div>
      <Pagination page={view.page} pages={view.pages} href={href} />

      <section className="card p-3 text-sm" aria-label="Who is viewing this thread">
        <span className="font-semibold">Viewing this thread:</span>{" "}
        {viewing.members.filter((m) => !m.hideOnline || view.staff).map((m, i) => (
          <span key={m.key}>
            {i > 0 && ", "}
            <UserLink id={m.userId} username={m.username} group={groups.get(m.groupId ?? 0)} />
          </span>
        ))}
        {viewing.members.length > 0 && viewing.guests > 0 && ", "}
        {viewing.guests > 0 && <span className="muted">{viewing.guests} guest{viewing.guests === 1 ? "" : "s"}</span>}
        {viewing.total === 0 && <span className="muted">just you</span>}
      </section>

      {view.canReply ? (
        <section className="card" aria-labelledby="qr-h">
          <h2 id="qr-h" className="card-head">Quick reply</h2>
          <div className="p-4">
            <ActionForm action={replyAction} csrf={csrf} resetOnSuccess>
              <input type="hidden" name="threadId" value={thread.id} />
              <BBEditor csrf={csrf} forumId={forum.id} canUpload={perms.canUpload && settings.attachmentsPerPost > 0} maxLength={settings.maxPostLength} rows={6} label="Your reply" />
              <SubmitButton>Post reply</SubmitButton>
            </ActionForm>
          </div>
        </section>
      ) : !viewer.user ? (
        <p className="card p-4 text-sm">
          <Link className="link" href={`/login?next=/thread/${thread.id}`}>
            Log in
          </Link>{" "}
          or{" "}
          <Link className="link" href="/register">
            register
          </Link>{" "}
          to reply.
        </p>
      ) : thread.isLocked ? (
        <p className="card p-4 text-sm">🔒 This thread is locked.</p>
      ) : null}
    </div>
  );
}
