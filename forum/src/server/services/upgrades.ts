import { and, asc, desc, eq, isNotNull, lt } from "drizzle-orm";
import { groups, upgradePurchases, upgrades, userSecondaryGroups, users, type Upgrade, type User } from "@/db/schema";
import { AppError, ForbiddenError, NotFoundError, type Ctx } from "../ctx";
import type { Viewer } from "../session";
import { runBatch } from "../batch";
import { creditStmts } from "../credits";
import { enforce } from "../ratelimit";
import { auditStmt } from "../audit";
import { isInsufficientFunds } from "./credits";

const DAY = 24 * 60 * 60 * 1000;

/**
 * A way to pay for a group upgrade. `credits` is built in. External providers (card processors
 * and the like) implement `startCheckout` to send the member to the provider, then confirm the
 * purchase from a verified webhook by calling `grantUpgrade`.
 */
export interface PaymentProvider {
  id: string;
  name: string;
  /** Whether members can choose this provider right now. */
  enabled(env: CloudflareEnv): boolean;
  /** Starts a purchase. Returns a URL to redirect to, or null when the purchase completed synchronously. */
  startCheckout(ctx: Ctx, user: User, upgrade: Upgrade): Promise<{ redirectUrl: string | null }>;
}

export const creditsProvider: PaymentProvider = {
  id: "credits",
  name: "Forum credits",
  enabled: () => true,
  async startCheckout(ctx, user, upgrade) {
    await grantUpgrade(ctx, user.id, upgrade, "credits", null, true);
    return { redirectUrl: null };
  },
};

/**
 * Placeholder for a real-money provider. It is deliberately disabled: no external payment
 * integration ships with the forum. To add one, implement startCheckout (create a checkout
 * session with the provider's API using a secret from env), add a webhook route that verifies
 * the provider's signature and calls grantUpgrade(ctx, userId, upgrade, "external", ref, false),
 * and return true from enabled() once its secrets are configured.
 */
export const externalProvider: PaymentProvider = {
  id: "external",
  name: "Card / PayPal (not configured)",
  enabled: () => false,
  async startCheckout() {
    throw new AppError("This payment method is not available.");
  },
};

export const PAYMENT_PROVIDERS: PaymentProvider[] = [creditsProvider, externalProvider];

export function getProvider(id: string) {
  return PAYMENT_PROVIDERS.find((p) => p.id === id) ?? null;
}

/**
 * Adds the upgrade's group as a secondary group (extending any running time) and records the
 * purchase. With `chargeCredits`, the price is debited in the same atomic batch.
 */
export async function grantUpgrade(ctx: Ctx, userId: number, upgrade: Upgrade, provider: string, externalRef: string | null, chargeCredits: boolean) {
  const now = ctx.now();
  const existing = await ctx.db
    .select()
    .from(userSecondaryGroups)
    .where(and(eq(userSecondaryGroups.userId, userId), eq(userSecondaryGroups.groupId, upgrade.groupId)))
    .get();
  const u = await ctx.db.select({ groupId: users.groupId }).from(users).where(eq(users.id, userId)).get();
  if (!u) throw new NotFoundError("Member not found.");
  if (u.groupId === upgrade.groupId || (existing && existing.expiresAt == null)) {
    throw new AppError("You already have this group permanently.");
  }
  let expiresAt: number | null = null;
  if (upgrade.durationDays != null) {
    const base = existing?.expiresAt && existing.expiresAt > now ? existing.expiresAt : now;
    expiresAt = base + upgrade.durationDays * DAY;
  }
  const stmts = [
    ...(chargeCredits && upgrade.price > 0 ? creditStmts(ctx, userId, -upgrade.price, "upgrade", upgrade.title) : []),
    ctx.db
      .insert(userSecondaryGroups)
      .values({ userId, groupId: upgrade.groupId, expiresAt, source: "upgrade" })
      .onConflictDoUpdate({ target: [userSecondaryGroups.userId, userSecondaryGroups.groupId], set: { expiresAt, source: "upgrade" } }),
    ctx.db.insert(upgradePurchases).values({ userId, upgradeId: upgrade.id, provider, price: upgrade.price, externalRef, createdAt: now, expiresAt }),
    auditStmt(ctx, userId, "upgrade.purchase", "upgrade", upgrade.id, { provider, price: upgrade.price, expiresAt }),
  ];
  try {
    await runBatch(ctx.db, stmts);
  } catch (e) {
    if (isInsufficientFunds(e)) throw new AppError(`You need ${upgrade.price} credits for this upgrade.`);
    throw e;
  }
  return { expiresAt };
}

export async function purchaseUpgrade(ctx: Ctx, viewer: Viewer, upgradeId: number, providerId: string) {
  if (!viewer.user) throw new AppError("You need to be logged in.", 401);
  if (viewer.perms.isBanned) throw new ForbiddenError("Banned accounts cannot buy upgrades.");
  if (!viewer.user.emailVerifiedAt) throw new ForbiddenError("Verify your email address first.");
  const provider = getProvider(providerId);
  if (!provider || !provider.enabled(ctx.env)) throw new AppError("This payment method is not available.");
  const upgrade = await ctx.db.select().from(upgrades).where(and(eq(upgrades.id, upgradeId), eq(upgrades.isActive, true))).get();
  if (!upgrade) throw new NotFoundError("Upgrade not found.");
  await enforce(ctx.env.KV, `upgrade:${viewer.user.id}`, 10, 3600, ctx.now());
  return provider.startCheckout(ctx, viewer.user, upgrade);
}

export async function listUpgrades(ctx: Ctx, includeInactive = false) {
  const rows = await ctx.db
    .select({ upgrade: upgrades, group: groups })
    .from(upgrades)
    .innerJoin(groups, eq(groups.id, upgrades.groupId))
    .where(includeInactive ? undefined : eq(upgrades.isActive, true))
    .orderBy(asc(upgrades.sortOrder), asc(upgrades.price));
  return rows;
}

export async function myUpgrades(ctx: Ctx, userId: number) {
  const active = await ctx.db
    .select({ groupId: userSecondaryGroups.groupId, expiresAt: userSecondaryGroups.expiresAt, source: userSecondaryGroups.source, name: groups.name })
    .from(userSecondaryGroups)
    .innerJoin(groups, eq(groups.id, userSecondaryGroups.groupId))
    .where(eq(userSecondaryGroups.userId, userId));
  const purchases = await ctx.db
    .select({ id: upgradePurchases.id, title: upgrades.title, price: upgradePurchases.price, provider: upgradePurchases.provider, createdAt: upgradePurchases.createdAt, expiresAt: upgradePurchases.expiresAt })
    .from(upgradePurchases)
    .leftJoin(upgrades, eq(upgrades.id, upgradePurchases.upgradeId))
    .where(eq(upgradePurchases.userId, userId))
    .orderBy(desc(upgradePurchases.createdAt))
    .limit(50);
  return { active: active.filter((a) => a.expiresAt == null || a.expiresAt > ctx.now()), purchases };
}

/** Cron: removes expired secondary-group memberships (upgrades or timed admin grants). */
export async function expireSecondaryGroups(ctx: Ctx) {
  await ctx.db.delete(userSecondaryGroups).where(and(isNotNull(userSecondaryGroups.expiresAt), lt(userSecondaryGroups.expiresAt, ctx.now()))).run();
}
