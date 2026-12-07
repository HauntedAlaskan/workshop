import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { groups, shouts, users } from "@/db/schema";
import { renderBBCode } from "@/lib/bbcode";
import { AppError, ForbiddenError, NotFoundError, type Ctx } from "../ctx";
import { audit } from "../audit";
import { broadcastShoutbox } from "../realtime";
import { cooldown, enforce } from "../ratelimit";
import { getSettings } from "../settings";
import { isStaff, type Viewer } from "../session";
import { filterText } from "./content";

export interface ShoutView {
  id: number;
  userId: number;
  username: string;
  color: string;
  effect: string;
  bold: boolean;
  italic: boolean;
  html: string;
  createdAt: number;
}

export function renderShout(content: string) {
  return renderBBCode(content, { canSeeHidden: false, mentions: true, disallow: ["img", "quote", "code", "spoiler", "hide", "list", "size"] });
}

export async function recentShouts(ctx: Ctx, limit = 30): Promise<ShoutView[]> {
  const rows = await ctx.db
    .select({ s: shouts, username: users.username, color: groups.color, effect: groups.nameEffect, bold: groups.styleBold, italic: groups.styleItalic })
    .from(shouts)
    .innerJoin(users, eq(users.id, shouts.userId))
    .innerJoin(groups, eq(groups.id, users.groupId))
    .where(isNull(shouts.deletedAt))
    .orderBy(desc(shouts.id))
    .limit(limit);
  return rows.reverse().map((r) => ({
    id: r.s.id,
    userId: r.s.userId,
    username: r.username,
    color: r.color,
    effect: r.effect,
    bold: r.bold,
    italic: r.italic,
    html: renderShout(r.s.content),
    createdAt: r.s.createdAt,
  }));
}

export async function postShout(ctx: Ctx, viewer: Viewer, input: unknown): Promise<ShoutView> {
  const settings = await getSettings(ctx);
  if (!settings.shoutboxEnabled) throw new ForbiddenError("The shoutbox is disabled.");
  const user = viewer.user;
  if (!user) throw new AppError("Log in to shout.", 401);
  if (!viewer.perms.canShout || viewer.perms.isBanned) throw new ForbiddenError("You cannot use the shoutbox.");
  if (settings.requireEmailVerification && !user.emailVerifiedAt) throw new ForbiddenError("Verify your email to use the shoutbox.");
  if (user.mutedUntil && user.mutedUntil > ctx.now()) throw new ForbiddenError("You are muted.");
  const { content } = z.object({ content: z.string().trim().min(1, "Say something!").max(settings.shoutMaxLength, `Max ${settings.shoutMaxLength} characters.`) }).parse(input);
  const staff = isStaff(viewer);
  await enforce(ctx.env.KV, `shout:${user.id}`, staff ? 60 : settings.shoutsPerMinute, 60, ctx.now());
  if (!staff) await cooldown(ctx.env.KV, `shout-slow:${user.id}`, settings.shoutSlowModeSeconds, ctx.now());
  const filtered = await filterText(ctx, content);
  const row = await ctx.db.insert(shouts).values({ userId: user.id, content: filtered, createdAt: ctx.now() }).returning().get();
  const view: ShoutView = {
    id: row.id,
    userId: user.id,
    username: user.username,
    color: viewer.group.color,
    effect: viewer.group.nameEffect,
    bold: viewer.group.styleBold,
    italic: viewer.group.styleItalic,
    html: renderShout(filtered),
    createdAt: row.createdAt,
  };
  broadcastShoutbox(ctx, { type: "shout", shout: view });
  return view;
}

export async function deleteShout(ctx: Ctx, viewer: Viewer, id: number) {
  if (!viewer.user || !isStaff(viewer)) throw new ForbiddenError("Only moderators can delete shouts.");
  const row = await ctx.db.select().from(shouts).where(and(eq(shouts.id, id), isNull(shouts.deletedAt))).get();
  if (!row) throw new NotFoundError("Shout not found.");
  await ctx.db.update(shouts).set({ deletedAt: ctx.now(), deletedBy: viewer.user.id }).where(eq(shouts.id, id)).run();
  await audit(ctx, viewer.user.id, "shout.delete", "shout", id, { content: row.content.slice(0, 200), userId: row.userId });
  broadcastShoutbox(ctx, { type: "delete", id });
}
