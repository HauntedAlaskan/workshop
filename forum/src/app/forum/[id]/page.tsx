import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/form";
import { Breadcrumbs, ForumTable } from "@/components/forum-list";
import { Pagination } from "@/components/pagination";
import { ThreadRows, ThreadTableHead } from "@/components/thread-list";
import { ForumModTools } from "@/components/mod-tools";
import { idSchema, pageSchema } from "@/lib/validation";
import { getCsrfToken, getCtx, getForumAccess, getGroupMap, getSiteSettings, getViewer } from "@/server/next";
import { allPrefixes, forumBreadcrumbs, forumTree, getForum, unreadByForum, unreadThreadIds, type ForumNode } from "@/server/services/forum";
import { listAnnouncements, listForumThreads, usersByIds } from "@/server/services/posts";
import { trackPresence } from "@/server/services/activity";
import { isStaff } from "@/server/session";
import { markForumReadAction } from "../../forum-actions";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return {};
  const access = await getForumAccess();
  const f = await getForum(await getCtx(), id.data);
  return f && access.get(f.id).canView ? { title: f.title } : {};
}

export default async function ForumPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ page?: string }> }) {
  const idParse = idSchema.safeParse((await params).id);
  if (!idParse.success) notFound();
  const page = pageSchema.parse((await searchParams).page);
  const [ctx, viewer, access, groups, settings, csrf] = await Promise.all([getCtx(), getViewer(), getForumAccess(), getGroupMap(), getSiteSettings(), getCsrfToken()]);
  const forum = await getForum(ctx, idParse.data);
  if (!forum || !access.get(forum.id).canView) notFound();
  const perms = access.get(forum.id);
  const crumbs = await forumBreadcrumbs(ctx, forum.id);

  if (!perms.canRead) {
    return (
      <>
        <Breadcrumbs items={crumbs.map((c) => ({ label: c.title, href: `/forum/${c.id}` }))} />
        <div className="card p-6">You do not have permission to read threads in this forum.</div>
      </>
    );
  }

  const tree = await forumTree(ctx, access);
  const find = (nodes: ForumNode[]): ForumNode | undefined => {
    for (const n of nodes) {
      if (n.id === forum.id) return n;
      const c = find(n.children);
      if (c) return c;
    }
  };
  const node = find(tree.flatMap((c) => c.forums));
  const subforums = node?.children ?? [];
  const { rows, pages } = await listForumThreads(ctx, viewer, forum.id, page, settings.threadsPerPage);
  const announcements = page === 1 ? await listAnnouncements(ctx, access) : [];
  const allThreads = [...announcements, ...rows];
  const [usersMap, unread, prefixes, unreadForums] = await Promise.all([
    usersByIds(ctx, allThreads.flatMap((t) => [t.userId, t.lastPostUserId ?? 0]).concat(subforums.map((f) => f.lastPostUserId ?? 0))),
    viewer.user ? unreadThreadIds(ctx, viewer.user, allThreads.map((t) => t.id)) : Promise.resolve(new Set<number>()),
    allPrefixes(ctx),
    viewer.user && subforums.length ? unreadByForum(ctx, viewer.user) : Promise.resolve(new Map<number, number>()),
  ]);
  const prefixMap = new Map(prefixes.map((p) => [p.id, p]));
  ctx.waitUntil(trackPresence(ctx, viewer.user?.id ?? null, `forum:${forum.id}`, viewer.user?.hideOnline).catch(() => {}));
  const staff = isStaff(viewer);
  const canPost = !!viewer.user && perms.canPostThread && (!forum.isClosed || staff);

  return (
    <div className="space-y-4">
      <Breadcrumbs items={crumbs.map((c, i) => ({ label: c.title, href: i < crumbs.length - 1 ? `/forum/${c.id}` : undefined }))} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">
            {forum.icon} {forum.title}
          </h1>
          {forum.description && <p className="muted">{forum.description}</p>}
        </div>
        <div className="flex gap-2">
          {viewer.user && (
            <ActionForm action={markForumReadAction} csrf={csrf}>
              <input type="hidden" name="forumId" value={forum.id} />
              <SubmitButton className="btn">Mark read</SubmitButton>
            </ActionForm>
          )}
          {canPost ? (
            <Link href={`/forum/${forum.id}/new`} className="btn btn-primary">
              + New thread
            </Link>
          ) : !viewer.user ? (
            <Link href={`/login?next=/forum/${forum.id}`} className="btn">
              Log in to post
            </Link>
          ) : null}
        </div>
      </div>

      {subforums.length > 0 && (
        <section className="card overflow-hidden" aria-label="Subforums">
          <div className="card-head">Subforums</div>
          <ForumTable forums={subforums} unread={unreadForums} users={usersMap} groups={groups} caption="Subforums" />
        </section>
      )}

      <Pagination page={page} pages={pages} href={(p) => `/forum/${forum.id}?page=${p}`} />
      <ForumModTools enabled={staff} csrf={csrf} forumId={forum.id}>
        <section className="card overflow-hidden" aria-label="Threads">
          <table className="table-forum">
            <caption className="sr-only">Threads in {forum.title}</caption>
            <ThreadTableHead selectable={staff} />
            <tbody>
              <ThreadRows threads={allThreads} unread={unread} users={usersMap} groups={groups} prefixes={prefixMap} perPage={settings.postsPerPage} selectable={staff} />
              {allThreads.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center muted">
                    No threads yet.{canPost && " Be the first to start one!"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      </ForumModTools>
      <Pagination page={page} pages={pages} href={(p) => `/forum/${forum.id}?page=${p}`} />
    </div>
  );
}
