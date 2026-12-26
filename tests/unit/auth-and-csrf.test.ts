import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/auth";
import { assertSameOriginForCookieAuth } from "@/lib/csrf";
import { TwiggyError } from "@/lib/types";

describe("async scrypt password hashing", () => {
  it("hashes and verifies passwords asynchronously with per-user salts", async () => {
    const h1 = await hashPassword("StrongPass123!");
    const h2 = await hashPassword("StrongPass123!");
    expect(h1).toMatch(/^scrypt:/);
    expect(h1).not.toBe(h2);
    expect(await verifyPassword("StrongPass123!", h1)).toBe(true);
    expect(await verifyPassword("WrongPass!", h1)).toBe(false);
    expect(await verifyPassword("StrongPass123!", "invalid")).toBe(false);
  });
});

describe("assertSameOriginForCookieAuth", () => {
  it("skips CSRF check when Authorization: Bearer header is present", () => {
    const req = new Request("http://localhost:3000/api/orders", {
      method: "POST",
      headers: {
        Authorization: "Bearer twg_some_token",
        Origin: "https://evil.example",
      },
    });
    expect(() => assertSameOriginForCookieAuth(req)).not.toThrow();
  });

  it("allows same-origin cookie requests", () => {
    const req = new Request("http://localhost:3000/api/orders", {
      method: "POST",
      headers: {
        Cookie: "twiggy_session=twg_abc",
        Origin: "http://localhost:3000",
      },
    });
    expect(() => assertSameOriginForCookieAuth(req)).not.toThrow();
  });

  it("blocks cross-origin cookie requests with 403", () => {
    const req = new Request("http://localhost:3000/api/orders", {
      method: "POST",
      headers: {
        Cookie: "twiggy_session=twg_abc",
        Origin: "https://attacker.example",
      },
    });
    expect(() => assertSameOriginForCookieAuth(req)).toThrowError(TwiggyError);
    try {
      assertSameOriginForCookieAuth(req);
    } catch (err) {
      expect((err as TwiggyError).status).toBe(403);
    }
  });
});
