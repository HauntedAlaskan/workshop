import type { DB } from "@/db";

/**
 * Everything a service needs, passed explicitly so services are framework-free and unit-testable.
 * Built per request by `getCtx()` (Next.js) or by the worker entry / Durable Objects.
 */
export interface Ctx {
  env: CloudflareEnv;
  db: DB;
  now: () => number;
  ip: string;
  userAgent: string;
  waitUntil: (p: Promise<unknown>) => void;
  fetch: typeof fetch;
}

export function isDev(env: Pick<CloudflareEnv, "ENVIRONMENT">): boolean {
  return env.ENVIRONMENT === "development" || env.ENVIRONMENT === "test";
}

export class AppError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
    this.name = "AppError";
  }
}
export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to do that.") {
    super(message, 403);
  }
}
export class NotFoundError extends AppError {
  constructor(message = "Not found.") {
    super(message, 404);
  }
}
export class RateLimitError extends AppError {
  constructor(public retryAfter: number) {
    super(`Too many requests. Try again in ${retryAfter} seconds.`, 429);
  }
}
