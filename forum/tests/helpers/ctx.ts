import { makeDb } from "@/db";
import { buildSeedSql } from "@/db/seed-data";
import { users, type User } from "@/db/schema";
import { eq } from "drizzle-orm";
import { hashPassword } from "@/lib/crypto";
import { GROUP } from "@/lib/constants";
import type { Ctx } from "@/server/ctx";
import { viewerForUser, type Viewer } from "@/server/session";
import { FakeD1, FakeKV, FakeR2 } from "./d1";

export interface TestCtx extends Ctx {
  d1: FakeD1;
  kv: FakeKV;
  r2: FakeR2;
  clock: { t: number };
  fetchCalls: { url: string; init?: RequestInit }[];
}

/** Fresh in-memory database with migrations + seed data, KV/R2 fakes and a controllable clock. */
export function makeCtx(overrides: Partial<CloudflareEnv> = {}): TestCtx {
  const d1 = new FakeD1().migrate();
  d1.raw.exec(buildSeedSql());
  const kv = new FakeKV();
  const r2 = new FakeR2();
  const clock = { t: Date.UTC(2026, 0, 15, 12, 0, 0) };
  kv.now = () => clock.t;
  const fetchCalls: TestCtx["fetchCalls"] = [];
  const env = {
    DB: d1 as unknown as D1Database,
    KV: kv as unknown as KVNamespace,
    UPLOADS: r2 as unknown as R2Bucket,
    SHOUTBOX: undefined as unknown as DurableObjectNamespace,
    NOTIFY: undefined as unknown as DurableObjectNamespace,
    ASSETS: undefined as unknown as Fetcher,
    ENVIRONMENT: "test",
    SITE_URL: "http://localhost:8787",
    SESSION_SECRET: "test-secret-test-secret-test-secret-123456",
    ...overrides,
  } as CloudflareEnv;
  const pending: Promise<unknown>[] = [];
  return {
    env,
    db: makeDb(env.DB),
    now: () => clock.t,
    ip: "203.0.113.7",
    userAgent: "vitest",
    waitUntil: (p) => void pending.push(p.catch(() => {})),
    fetch: (async (url: string, init?: RequestInit) => {
      fetchCalls.push({ url: String(url), init });
      return new Response(JSON.stringify({ success: true, result: {} }), { headers: { "content-type": "application/json" } });
    }) as typeof fetch,
    d1,
    kv,
    r2,
    clock,
    fetchCalls,
  };
}

let counter = 0;
// Cheap hashes keep tests fast; production always uses PBKDF2_ITERATIONS.
export async function createUser(ctx: TestCtx, opts: Partial<User> & { password?: string } = {}): Promise<User> {
  counter++;
  const username = opts.username ?? `user${counter}`;
  const email = opts.email ?? `${username}@example.com`;
  const { password, ...rest } = opts;
  return ctx.db
    .insert(users)
    .values({
      usernameLower: username.toLowerCase(),
      emailLower: email.toLowerCase(),
      passwordHash: await hashPassword(password ?? "correct horse battery", 1000),
      groupId: GROUP.MEMBER,
      emailVerifiedAt: ctx.now(),
      createdAt: ctx.now() - 86400_000 * 30,
      ...rest,
      username,
      email,
    })
    .returning()
    .get();
}

export async function viewer(ctx: TestCtx, user: User | number): Promise<Viewer> {
  const u = typeof user === "number" ? await ctx.db.select().from(users).where(eq(users.id, user)).get() : await ctx.db.select().from(users).where(eq(users.id, user.id)).get();
  return viewerForUser(ctx, u!, "sess", false);
}

export async function reload(ctx: TestCtx, id: number) {
  return (await ctx.db.select().from(users).where(eq(users.id, id)).get())!;
}

export async function lastDevMail(ctx: TestCtx) {
  const r = ctx.d1.raw.prepare("SELECT * FROM dev_mail ORDER BY id DESC LIMIT 1").get() as { to: string; subject: string; body: string } | undefined;
  return r;
}

export function tokenFromMail(body: string) {
  const m = body.match(/token=([A-Za-z0-9_\-%]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}
