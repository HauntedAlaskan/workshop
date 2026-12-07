import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Typed handle for the FTS5 virtual table created in drizzle/migrations/0001_search_fts.sql.
 * Deliberately not part of schema.ts so drizzle-kit never tries to manage it.
 */
export const searchIndex = sqliteTable("search_index", {
  rowid: integer("rowid"),
  title: text("title").notNull(),
  body: text("body").notNull(),
  postId: integer("post_id").notNull(),
  threadId: integer("thread_id").notNull(),
});
