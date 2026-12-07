import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { creditLog, users } from "@/db/schema";
import type { SiteSettings } from "../settings";
import { AppError, ForbiddenError, NotFoundError, type Ctx } from "../ctx";
import type { Viewer } from "../session";
import { runBatch } from "../batch";
import { creditStmts } from "../credits";
import { enforce } from "../ratelimit";
import { auditStmt } from "../audit";
import { notify } from "./notify";

export const CREDIT_RATE = { transfersPerHour: 20 };

const transferSchema = z.object({
  to: z.string().trim().min(1, "Enter a username.").max(30),
  amount: z.coerce.number({ error: "Enter an amount." }).int("Whole credits only.").positive("Amount must be positive.").max(100_000_000),
  note: z.string().trim().max(200, "Note is too long.").default(""),
});

/** Is this a SQLite CHECK failure on the non-negative balance constraint? */
export function isInsufficientFunds(e: unknown) {
  const msg = String((e as Error)?.message ?? e) + String((e as { cause?: Error })?.cause?.message ?? "");
  return /CHECK constraint failed/i.test(msg);
}

export async function transferCredits(ctx: Ctx, viewer: Viewer, settings: SiteSettings, input: unknown) {
  const me = viewer.user;
  if (!me) throw new AppError("You need to be logged in.", 401);
  if (!viewer.perms.canTransferCredits || viewer.perms.isBanned) throw new ForbiddenError("You cannot transfer credits.");
  const data = transferSchema.parse(input);
  if (data.amount < settings.creditTransferMin) throw new AppError(`The minimum transfer is ${settings.creditTransferMin} credits.`);
  const to = await ctx.db.select().from(users).where(and(eq(users.usernameLower, data.to.toLowerCase()), isNull(users.deletedAt))).get();
  if (!to) throw new NotFoundError(`No member named “${data.to}”.`);
  if (to.id === me.id) throw new AppError("You cannot send credits to yourself.");
  await enforce(ctx.env.KV, `credits:transfer:${me.id}`, CREDIT_RATE.transfersPerHour, 3600, ctx.now());
  try {
    // Debit first: if the balance would go negative the CHECK constraint aborts the whole batch.
    await runBatch(ctx.db, [
      ...creditStmts(ctx, me.id, -data.amount, "transfer_out", data.note, to.id),
      ...creditStmts(ctx, to.id, data.amount, "transfer_in", data.note, me.id),
    ]);
  } catch (e) {
    if (isInsufficientFunds(e)) throw new AppError("You do not have enough credits.");
    throw e;
  }
  await notify(ctx, { userId: to.id, type: "credits", actorId: me.id, text: `${me.username} sent you ${data.amount} credits${data.note ? `: “${data.note.slice(0, 100)}”` : "."}` });
  return { to, amount: data.amount };
}

const adjustSchema = z.object({
  amount: z.coerce.number().int().refine((n) => n !== 0, "Amount cannot be zero.").pipe(z.number().min(-100_000_000).max(100_000_000)),
  note: z.string().trim().min(1, "A reason is required.").max(200),
});

/** Admin grant (positive) or revoke (negative). Revoking more than the balance fails. */
export async function adminAdjustCredits(ctx: Ctx, viewer: Viewer, userId: number, input: unknown) {
  if (!viewer.user || !viewer.perms.isAdmin) throw new ForbiddenError();
  const data = adjustSchema.parse(input);
  const u = await ctx.db.select({ id: users.id, username: users.username }).from(users).where(eq(users.id, userId)).get();
  if (!u) throw new NotFoundError("Member not found.");
  try {
    await runBatch(ctx.db, [
      ...creditStmts(ctx, userId, data.amount, "admin", data.note, viewer.user.id),
      auditStmt(ctx, viewer.user.id, data.amount > 0 ? "credits.grant" : "credits.revoke", "user", userId, { amount: data.amount, note: data.note }),
    ]);
  } catch (e) {
    if (isInsufficientFunds(e)) throw new AppError(`${u.username} does not have that many credits.`);
    throw e;
  }
  await notify(ctx, {
    userId,
    type: "credits",
    actorId: viewer.user.id,
    text: data.amount > 0 ? `You were granted ${data.amount} credits: ${data.note}` : `${-data.amount} credits were revoked: ${data.note}`,
  });
}

export async function creditHistory(ctx: Ctx, userId: number, page: number, perPage = 30) {
  const rows = await ctx.db
    .select({
      id: creditLog.id,
      amount: creditLog.amount,
      type: creditLog.type,
      note: creditLog.note,
      createdAt: creditLog.createdAt,
      relatedUserId: creditLog.relatedUserId,
      relatedUsername: users.username,
    })
    .from(creditLog)
    .leftJoin(users, eq(users.id, creditLog.relatedUserId))
    .where(eq(creditLog.userId, userId))
    .orderBy(desc(creditLog.createdAt), desc(creditLog.id))
    .limit(perPage + 1)
    .offset((page - 1) * perPage);
  return { rows: rows.slice(0, perPage), hasMore: rows.length > perPage };
}

export const CREDIT_TYPE_LABEL: Record<string, string> = {
  post: "Reply posted",
  thread: "Thread started",
  daily: "Daily login",
  starting: "Welcome bonus",
  transfer_in: "Received from",
  transfer_out: "Sent to",
  admin: "Staff adjustment",
  upgrade: "Upgrade purchase",
  revoke: "Content removed",
};
