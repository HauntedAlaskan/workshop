import { eq, sql } from "drizzle-orm";
import { creditLog, users } from "@/db/schema";
import type { Ctx } from "./ctx";

export type CreditType = "post" | "thread" | "daily" | "transfer_in" | "transfer_out" | "admin" | "upgrade" | "starting";

/** Statements that adjust a balance and log it. Negative amounts fail the batch if the balance would go below 0 (CHECK constraint). */
export function creditStmts(ctx: Ctx, userId: number, amount: number, type: CreditType, note = "", relatedUserId: number | null = null) {
  return [
    ctx.db.update(users).set({ credits: sql`${users.credits} + ${amount}` }).where(eq(users.id, userId)),
    ctx.db.insert(creditLog).values({ userId, amount, type, note, relatedUserId, createdAt: ctx.now() }),
  ] as const;
}
