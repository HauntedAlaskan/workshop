import type { BatchItem } from "drizzle-orm/batch";
import type { DB } from "@/db";

export type Stmt = BatchItem<"sqlite">;

/** Runs statements atomically in one D1 batch (an implicit transaction). */
export async function runBatch(db: DB, stmts: readonly Stmt[]) {
  if (stmts.length === 0) return [];
  return db.batch(stmts as unknown as [Stmt, ...Stmt[]]);
}
