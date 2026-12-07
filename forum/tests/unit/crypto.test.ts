import { describe, expect, it } from "vitest";
import { hashPassword, needsRehash, PBKDF2_ITERATIONS, verifyPassword, safeEqual } from "@/lib/crypto";
import { base32Decode, base32Encode, generateBackupCodes, hotp, totp, verifyTotp } from "@/lib/totp";
import { issueCsrfToken, verifyCsrfToken } from "@/server/csrf";

describe("password hashing", () => {
  it("uses PBKDF2-SHA256 at the Workers maximum of 100k iterations and a per-user salt", async () => {
    const a = await hashPassword("hunter2hunter2");
    const b = await hashPassword("hunter2hunter2");
    expect(a.startsWith(`pbkdf2_sha256$${PBKDF2_ITERATIONS}$`)).toBe(true);
    expect(PBKDF2_ITERATIONS).toBe(100_000);
    expect(a).not.toEqual(b); // different salts
    expect(await verifyPassword("hunter2hunter2", a)).toBe(true);
    expect(await verifyPassword("hunter2hunter3", a)).toBe(false);
  });
  it("flags weak hashes for rehash and rejects malformed hashes", async () => {
    expect(needsRehash(await hashPassword("x", 1000))).toBe(true);
    expect(await verifyPassword("x", "md5$abc")).toBe(false);
  });
  it("rejects hashes above the Workers iteration cap instead of throwing", async () => {
    const tooStrong = (await hashPassword("x", 1000)).replace("$1000$", "$600000$");
    await expect(verifyPassword("x", tooStrong)).resolves.toBe(false);
  });
  it("safeEqual", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "ab")).toBe(false);
  });
});

describe("TOTP", () => {
  it("matches RFC 6238 SHA-1 test vectors", async () => {
    const secret = base32Encode(new TextEncoder().encode("12345678901234567890"));
    expect(await totp(secret, 59_000)).toBe("287082");
    expect(await totp(secret, 1111111109_000)).toBe("081804");
    expect(await hotp(base32Decode(secret), 1)).toBe("287082");
  });
  it("accepts ±1 step and rejects garbage", async () => {
    const secret = base32Encode(new TextEncoder().encode("12345678901234567890"));
    const now = 1_700_000_000_000;
    const prev = await totp(secret, now - 30_000);
    expect(await verifyTotp(secret, prev, now)).toBe(true);
    expect(await verifyTotp(secret, await totp(secret, now - 90_000), now)).toBe(false);
    expect(await verifyTotp(secret, "abc", now)).toBe(false);
  });
  it("generates unique backup codes", () => {
    const codes = generateBackupCodes(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[a-z0-9]{5}-[a-z0-9]{5}$/);
  });
});

describe("CSRF tokens", () => {
  const secret = "s".repeat(40);
  it("binds tokens to the session and expires them", async () => {
    const now = 1_700_000_000_000;
    const t = await issueCsrfToken(secret, "sess1", now);
    expect(await verifyCsrfToken(secret, "sess1", t, now + 1000)).toBe(true);
    expect(await verifyCsrfToken(secret, "sess2", t, now + 1000)).toBe(false);
    expect(await verifyCsrfToken(secret, null, t, now + 1000)).toBe(false);
    expect(await verifyCsrfToken(secret, "sess1", t, now + 13 * 3600 * 1000)).toBe(false);
    const tampered = t.slice(0, -1) + (t.endsWith("0") ? "1" : "0");
    expect(await verifyCsrfToken(secret, "sess1", tampered, now)).toBe(false);
    expect(await verifyCsrfToken(secret, "sess1", undefined, now)).toBe(false);
  });
});
