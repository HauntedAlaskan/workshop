import { and, desc, eq, like, or, type SQL } from "drizzle-orm";
import { auditLog, users } from "@/db/schema";
import type { Ctx } from "../ctx";

export interface AuditFilters {
  actorId?: number | null;
  action?: string;
  targetType?: string;
  targetId?: number | null;
  page: number;
  perPage?: number;
}

/** Action prefixes moderators may see; admin configuration changes stay admin-only. */
export const MOD_PREFIXES = ["thread.", "post.", "user.", "report.", "rep.", "shout."];

const esc = (s: string) => s.replace(/[%_\\]/g, "");

export async function listAudit(ctx: Ctx, f: AuditFilters, scope: "mod" | "all") {
  const perPage = f.perPage ?? 50;
  const conds: (SQL | undefined)[] = [];
  if (f.actorId) conds.push(eq(auditLog.actorId, f.actorId));
  if (f.action) conds.push(like(auditLog.action, `${esc(f.action)}%`));
  if (f.targetType) conds.push(eq(auditLog.targetType, f.targetType));
  if (f.targetId) conds.push(eq(auditLog.targetId, f.targetId));
  if (scope === "mod") conds.push(or(...MOD_PREFIXES.map((p) => like(auditLog.action, `${p}%`))));
  const rows = await ctx.db
    .select({ entry: auditLog, actor: users.username })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.actorId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(auditLog.id))
    .limit(perPage + 1)
    .offset((f.page - 1) * perPage);
  return { rows: rows.slice(0, perPage), hasMore: rows.length > perPage };
}
