/**
 * Sets a new password for an existing account directly in D1, without email.
 * Use it to recover the admin account.
 *
 *   npm run set-password:remote -- admin     # production database
 *   npm run set-password:local  -- admin     # local (wrangler dev) database
 *
 * The username (or email) can be given as an argument; otherwise you are asked for it.
 * The new password is typed at a hidden prompt, hashed on this machine with PBKDF2-SHA256
 * (600,000 iterations, the same format the forum uses), and only the hash is sent to D1.
 * All of the account's sessions are signed out.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { hashPassword } from "../src/lib/crypto.ts";

const mode = process.argv.includes("--remote") ? "--remote" : "--local";
const positional = process.argv.slice(2).filter((a) => !a.startsWith("--"));

// One readline interface for every question, so piped input is not lost between prompts.
const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY ?? false });
let muted = false;
const rlOut = rl as unknown as { _writeToOutput: (s: string) => void };
const writeOut = rlOut._writeToOutput.bind(rl);
rlOut._writeToOutput = (s: string) => {
  if (!muted) writeOut(s);
};

// Lines are read through one buffered iterator so piped input works as well as typing.
const lines = rl[Symbol.asyncIterator]();

async function ask(question: string, hidden = false): Promise<string> {
  process.stdout.write(question);
  muted = hidden;
  const { value, done } = await lines.next();
  muted = false;
  if (hidden) process.stdout.write("\n");
  return done ? "" : String(value);
}

const identifier = (positional[0] ?? (await ask("Username or email: "))).trim();
if (!identifier || identifier.length > 254 || !/^[A-Za-z0-9_.@+-]+$/.test(identifier)) {
  console.error("Enter a valid username or email address.");
  process.exit(1);
}

const password = await ask("New password (hidden): ", true);
const confirm = await ask("Repeat the new password (hidden): ", true);
rl.close();
if (password !== confirm) {
  console.error("The passwords do not match. Nothing was changed.");
  process.exit(1);
}
if (password.length < 10) {
  console.error("Use at least 10 characters. Nothing was changed.");
  process.exit(1);
}
if (password.length > 1000) {
  console.error("That password is too long. Nothing was changed.");
  process.exit(1);
}

console.log("Hashing (a few seconds)...");
const hash = await hashPassword(password);

// The identifier is restricted to safe characters above and the hash is base64url plus "$",
// so both are safe inside single-quoted SQL strings.
const who = identifier.toLowerCase();
const match = `(username_lower = '${who}' OR email_lower = '${who}') AND deleted_at IS NULL`;
const sql = [
  `UPDATE users SET password_hash = '${hash}' WHERE ${match};`,
  `DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE ${match});`,
  `SELECT id, username, email FROM users WHERE ${match};`,
].join("\n");

const dir = mkdtempSync(join(tmpdir(), "forum-pw-"));
const file = join(dir, "set-password.sql");
writeFileSync(file, sql);
try {
  // On Windows npx is a .cmd shim, which Node only runs through a shell. The arguments contain no spaces.
  const out = execFileSync("npx", ["wrangler", "d1", "execute", "DB", mode, `--file=${file}`, "--yes", "--json"], {
    encoding: "utf8",
    shell: process.platform === "win32",
    stdio: ["inherit", "pipe", "inherit"],
  });
  const results = JSON.parse(out) as { results?: { id: number; username: string; email: string }[] }[];
  const rows = results.flatMap((r) => r.results ?? []).filter((r) => r && typeof r.id === "number");
  if (!rows.length) {
    console.error(`No account found for "${identifier}". Nothing was changed.`);
    process.exit(1);
  }
  for (const r of rows) console.log(`Password updated for ${r.username} (${r.email}). All of its sessions were signed out.`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
