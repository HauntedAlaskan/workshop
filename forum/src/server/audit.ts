import { auditLog, ipLogs } from "@/db/schema";
import type { Ctx } from "./ctx";

export function auditStmt(ctx: Ctx, actorId: number | null, action: string, targetType = "", targetId: number | null = null, details: Record<string, unknown> = {}) {
  return ctx.db.insert(auditLog).values({
    actorId,
    action,
    targetType,
    targetId,
    details: JSON.stringify(details),
    ip: ctx.ip,
    createdAt: ctx.now(),
  });
}

export async function audit(ctx: Ctx, actorId: number | null, action: string, targetType = "", targetId: number | null = null, details: Record<string, unknown> = {}) {
  await auditStmt(ctx, actorId, action, targetType, targetId, details).run();
}

export function ipLogStmt(ctx: Ctx, userId: number | null, action: string) {
  return ctx.db.insert(ipLogs).values({ userId, ip: ctx.ip || "unknown", action, createdAt: ctx.now() });
}
