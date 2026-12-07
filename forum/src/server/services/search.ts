import { sql } from "drizzle-orm";
import { searchIndex } from "@/db/fts";
import { toPlainText } from "@/lib/bbcode";
import type { Ctx } from "../ctx";

/**
 * FTS5 index maintenance. The index stores plain text with BBCode stripped and [hide] blocks
 * removed, so hidden content is never searchable or shown in snippets.
 */
export function indexPostStmt(ctx: Ctx, post: { id: number; threadId: number; content: string }, title: string | null) {
  return ctx.db.insert(searchIndex).values({
    rowid: post.id,
    title: title ?? "",
    body: toPlainText(post.content, { keepQuotes: false }),
    postId: post.id,
    threadId: post.threadId,
  });
}

export async function reindexPost(ctx: Ctx, post: { id: number; threadId: number; content: string }, title: string | null) {
  await ctx.db.run(sql`DELETE FROM search_index WHERE rowid = ${post.id}`);
  await indexPostStmt(ctx, post, title).run();
}

export async function unindexPost(ctx: Ctx, postId: number) {
  await ctx.db.run(sql`DELETE FROM search_index WHERE rowid = ${postId}`);
}

export async function setIndexedTitle(ctx: Ctx, firstPostId: number, title: string) {
  await ctx.db.run(sql`UPDATE search_index SET title = ${title} WHERE rowid = ${firstPostId}`);
}

/**
 * Turns free text into a safe FTS5 query: every term is double-quoted (so FTS operators in user
 * input are inert); a trailing `*` on a term becomes a prefix search. Terms are ANDed.
 */
export function toFtsQuery(input: string): string | null {
  const terms = input
    .normalize("NFKC")
    .split(/\s+/)
    .map((t) => {
      const prefix = t.endsWith("*");
      const clean = t.replace(/["*]/g, "").replace(/[^\p{L}\p{N}_'-]/gu, "");
      if (clean.length < 2 && !prefix) return null;
      if (!clean) return null;
      return `"${clean}"${prefix ? "*" : ""}`;
    })
    .filter((t): t is string => !!t)
    .slice(0, 12);
  return terms.length ? terms.join(" ") : null;
}

export interface SearchFilters {
  q: string;
  forumIds: number[]; // readable forums to search (already permission-filtered)
  authorId?: number | null;
  sinceDays?: number | null;
  titlesOnly?: boolean;
  page: number;
  perPage?: number;
}

export interface SearchHit {
  postId: number;
  threadId: number;
  threadTitle: string;
  forumId: number;
  userId: number;
  createdAt: number;
  snippet: string;
}

export async function searchPosts(ctx: Ctx, f: SearchFilters): Promise<{ hits: SearchHit[]; hasMore: boolean }> {
  const q = toFtsQuery(f.q);
  // Keywords are required unless filtering by author ("all posts by X", newest first).
  if ((!q && !f.authorId) || !f.forumIds.length) return { hits: [], hasMore: false };
  const perPage = f.perPage ?? 20;
  const match = q ? (f.titlesOnly ? `title : (${q})` : q) : null;
  const conds = [match ? sql`search_index MATCH ${match}` : sql`1 = 1`, sql`p.status = 'visible'`, sql`t.status = 'visible'`, sql`p.forum_id IN (${sql.join(f.forumIds.map((id) => sql`${id}`), sql`, `)})`];
  if (f.authorId) conds.push(sql`p.user_id = ${f.authorId}`);
  if (f.sinceDays) conds.push(sql`p.created_at >= ${ctx.now() - f.sinceDays * 86400_000}`);
  const rows = await ctx.db.all<{
    post_id: number;
    thread_id: number;
    title: string;
    forum_id: number;
    user_id: number;
    created_at: number;
    snip: string;
  }>(sql`
    SELECT p.id AS post_id, p.thread_id, t.title, p.forum_id, p.user_id, p.created_at,
           ${match ? sql`snippet(search_index, 1, '[[[', ']]]', '...', 24)` : sql`substr(search_index.body, 1, 200)`} AS snip
    FROM search_index
    JOIN posts p ON p.id = search_index.rowid
    JOIN threads t ON t.id = p.thread_id
    WHERE ${sql.join(conds, sql` AND `)}
    ORDER BY ${match ? sql`bm25(search_index, 5.0, 1.0), ` : sql``}p.created_at DESC
    LIMIT ${perPage + 1} OFFSET ${(f.page - 1) * perPage}
  `);
  const hits = rows.slice(0, perPage).map((r) => ({
    postId: r.post_id,
    threadId: r.thread_id,
    threadTitle: r.title,
    forumId: r.forum_id,
    userId: r.user_id,
    createdAt: r.created_at,
    snippet: r.snip,
  }));
  return { hits, hasMore: rows.length > perPage };
}
