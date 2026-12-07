/**
 * Starts an isolated forum for the Playwright E2E suite:
 * a fresh local D1/KV/R2 state in .wrangler/e2e, migrations + seed data, test-friendly settings,
 * then `wrangler dev` on port 8788 in development mode (dev mailbox on, Turnstile and real email off).
 * Builds the Worker first if `.open-next/worker.js` does not exist.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";

const PERSIST = ".wrangler/e2e";
const PORT = process.env.E2E_PORT ?? "8788";
// On Windows npx is a .cmd shim, which Node only runs through a shell.
const shell = process.platform === "win32";
const run = (args) => execFileSync("npx", args, { stdio: "inherit", shell });

if (!existsSync(".open-next/worker.js") || process.env.E2E_BUILD === "1") run(["opennextjs-cloudflare", "build"]);

rmSync(PERSIST, { recursive: true, force: true });
run(["wrangler", "d1", "migrations", "apply", "DB", "--local", "--persist-to", PERSIST]);

// Seed without an admin (none is needed) and relax new-member restrictions so posts publish directly.
const { buildSeedSql } = await import("../../src/db/seed-data.ts");
const settings = { newUserApprovalPosts: 0, postFloodSeconds: 0, newUserMaxLinks: 10 };
const sql =
  buildSeedSql() +
  "\n" +
  Object.entries(settings)
    .map(([k, v]) => `INSERT OR REPLACE INTO settings (key, value) VALUES ('${k}', '${JSON.stringify(v)}');`)
    .join("\n");
writeFileSync(`${PERSIST}-seed.sql`, sql);
run(["wrangler", "d1", "execute", "DB", "--local", "--persist-to", PERSIST, `--file=${PERSIST}-seed.sql`, "--yes"]);

const vars = {
  ENVIRONMENT: "development",
  SITE_URL: `http://localhost:${PORT}`,
  SESSION_SECRET: "e2e-session-secret-e2e-session-secret-0123456789",
  TURNSTILE_SITE_KEY: "",
  TURNSTILE_SECRET_KEY: "",
  EMAIL_API_TOKEN: "",
  CLOUDFLARE_ACCOUNT_ID: "",
  EMAIL_FROM: "",
};
const child = spawn(
  "npx",
  ["wrangler", "dev", "--port", PORT, "--persist-to", PERSIST, ...Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`])],
  { stdio: "inherit", shell },
);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 0));
