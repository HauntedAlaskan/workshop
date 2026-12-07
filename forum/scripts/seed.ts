/**
 * Seeds default groups, ranks, categories/forums, permissions, prefixes, awards, warning levels,
 * upgrades and the first admin account.
 *
 *   node scripts/seed.ts --local     # seeds the local (wrangler dev) D1
 *   node scripts/seed.ts --remote    # seeds the production D1
 *
 * Admin credentials come from ADMIN_USERNAME, ADMIN_EMAIL, ADMIN_PASSWORD (environment variables,
 * or .dev.vars for --local). Re-running is safe: every insert is INSERT OR IGNORE.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { buildSeedSql, type SeedAdmin } from "../src/db/seed-data.ts";

const mode = process.argv.includes("--remote") ? "--remote" : "--local";

function readDevVars(): Record<string, string> {
  if (!existsSync(".dev.vars")) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(".dev.vars", "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

const vars = { ...(mode === "--local" ? readDevVars() : {}), ...process.env } as Record<string, string | undefined>;
const username = vars.ADMIN_USERNAME;
const email = vars.ADMIN_EMAIL;
const password = vars.ADMIN_PASSWORD;

function b64url(b: Uint8Array) {
  return Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hash(pw: string) {
  const iterations = 100_000; // Cloudflare Workers caps PBKDF2 at 100,000 iterations (see src/lib/crypto.ts)
  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  const key = await webcrypto.subtle.importKey("raw", new TextEncoder().encode(pw.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  const bits = await webcrypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return `pbkdf2_sha256$${iterations}$${b64url(salt)}$${b64url(new Uint8Array(bits))}`;
}

let admin: SeedAdmin | undefined;
if (username && email && password) {
  if (password.length < 10) throw new Error("ADMIN_PASSWORD must be at least 10 characters.");
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{2,23}$/.test(username)) throw new Error("ADMIN_USERNAME is not a valid username.");
  admin = { username, email, passwordHash: await hash(password), now: Date.now() };
} else {
  console.warn("ADMIN_USERNAME / ADMIN_EMAIL / ADMIN_PASSWORD not set: seeding without an admin account.");
}

const file = "scripts/.seed.sql";
writeFileSync(file, buildSeedSql(admin));
console.log(`Wrote ${file}; applying with wrangler (${mode})...`);
// On Windows npx is a .cmd shim, which Node only runs through a shell. The arguments are fixed strings.
execFileSync("npx", ["wrangler", "d1", "execute", "DB", mode, `--file=${file}`, "--yes"], { stdio: "inherit", shell: process.platform === "win32" });
console.log("Seed complete.");
