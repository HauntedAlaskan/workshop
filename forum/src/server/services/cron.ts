import { lt } from "drizzle-orm";
import { emailTokens, sessions } from "@/db/schema";
import type { Ctx } from "../ctx";
import { prunePresence } from "./activity";
import { expireSecondaryGroups } from "./upgrades";
import { runDigests } from "./digest";
import { runDisciplineMaintenance } from "./discipline";
import { pruneNotifications } from "./notify";
import { pruneOrphanAttachments } from "./uploads";

/** Hourly maintenance. Each step is independent so one failure does not block the rest. */
export async function runHourly(ctx: Ctx) {
  const steps: [string, () => Promise<unknown>][] = [
    ["sessions", () => ctx.db.delete(sessions).where(lt(sessions.expiresAt, ctx.now())).run()],
    ["email_tokens", () => ctx.db.delete(emailTokens).where(lt(emailTokens.expiresAt, ctx.now() - 7 * 86400_000)).run()],
    ["presence", () => prunePresence(ctx)],
    ["secondary_groups", () => expireSecondaryGroups(ctx)],
    ["discipline", () => runDisciplineMaintenance(ctx)],
  ];
  for (const [name, fn] of steps) {
    try {
      await fn();
    } catch (e) {
      console.error(`cron step ${name} failed`, e);
    }
  }
}

/** Daily jobs: email digests and housekeeping. */
export async function runDaily(ctx: Ctx) {
  const steps: [string, () => Promise<unknown>][] = [
    ["digests", () => runDigests(ctx)],
    ["notifications", () => pruneNotifications(ctx)],
    ["orphan_attachments", () => pruneOrphanAttachments(ctx)],
  ];
  for (const [name, fn] of steps) {
    try {
      await fn();
    } catch (e) {
      console.error(`daily cron step ${name} failed`, e);
    }
  }
}
