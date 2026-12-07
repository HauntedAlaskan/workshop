import { describe, expect, it } from "vitest";
import { buildCsp, isCrossSiteRequest, parseCookies, securityHeaders } from "@/server/security-headers";

describe("CSP", () => {
  it("uses a nonce with strict-dynamic and no unsafe-inline/eval for scripts", () => {
    const csp = buildCsp("abc123", true);
    const script = csp.split("; ").find((d) => d.startsWith("script-src"))!;
    expect(script).toContain("'nonce-abc123'");
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toContain("unsafe-inline");
    expect(script).not.toContain("unsafe-eval");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("upgrade-insecure-requests");
  });
  it("sets HSTS only over https", () => {
    expect(securityHeaders("x", true)["Strict-Transport-Security"]).toBeDefined();
    expect(securityHeaders("x", false)["Strict-Transport-Security"]).toBeUndefined();
  });
});

describe("cross-site request blocking", () => {
  const allowed = ["https://forum.example"];
  const req = (method: string, headers: Record<string, string>) => new Request("https://forum.example/x", { method, headers });
  it("allows safe methods and same-origin posts", () => {
    expect(isCrossSiteRequest(req("GET", { Origin: "https://evil.example" }), allowed)).toBe(false);
    expect(isCrossSiteRequest(req("POST", { Origin: "https://forum.example" }), allowed)).toBe(false);
    expect(isCrossSiteRequest(req("POST", { "Sec-Fetch-Site": "same-origin" }), allowed)).toBe(false);
  });
  it("blocks cross-origin posts and cross-site websocket handshakes", () => {
    expect(isCrossSiteRequest(req("POST", { Origin: "https://evil.example" }), allowed)).toBe(true);
    expect(isCrossSiteRequest(req("POST", { Origin: "null" }), allowed)).toBe(true);
    expect(isCrossSiteRequest(req("POST", { "Sec-Fetch-Site": "cross-site" }), allowed)).toBe(true);
    expect(isCrossSiteRequest(req("GET", { Origin: "https://evil.example", Upgrade: "websocket" }), allowed, true)).toBe(true);
  });
  it("parses cookies", () => {
    expect(parseCookies("a=1; b=hello%20world; a=2")).toEqual({ a: "1", b: "hello world" });
    expect(parseCookies(null)).toEqual({});
  });
});
