-- Full-text search index (FTS5). Maintained by the application (src/server/services/search.ts)
-- with BBCode stripped and [hide] blocks removed so hidden content is never searchable.
CREATE VIRTUAL TABLE `search_index` USING fts5(
  `title`,
  `body`,
  `post_id` UNINDEXED,
  `thread_id` UNINDEXED,
  tokenize = 'unicode61 remove_diacritics 2'
);
