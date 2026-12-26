import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDbPool, db } from "@/db";
import { rateLimitBuckets, users } from "@/db/schema";
import { createEvalUserAndToken } from "@/lib/auth";
import { withIdempotency } from "@/lib/idempotency";
import { applyRateLimitHeaders, checkRateLimit } from "@/lib/rate-limit";

const hasDb = Boolean(process.env.DATABASE_URL);

describe("rate limiting (memory/header contract)", () => {
  it("sets standard X-RateLimit-* and Retry-After headers when blocked", () => {
    const headers = new Headers();
    applyRateLimitHeaders(headers, {
      allowed: false,
      limit: 10,
      remaining: 0,
      resetAt: new Date(Date.now() + 30_000),
      retryAfterSec: 30,
    });
    expect(headers.get("X-RateLimit-Limit")).toBe("10");
    expect(headers.get("X-RateLimit-Remaining")).toBe("0");
    expect(headers.get("Retry-After")).toBe("30");
  });
});

describe.skipIf(!hasDb)("rate limiting & idempotency (DB)", () => {
  const testKey = `test:rl:${Date.now()}`;
  const createdUserIds: string[] = [];

  afterAll(async () => {
    await db.delete(rateLimitBuckets).where(eq(rateLimitBuckets.key, testKey));
    for (const id of createdUserIds) {
      await db.delete(users).where(eq(users.id, id));
    }
    await closeDbPool();
  });

  it("enforces atomic Postgres rate limit buckets", async () => {
    const r1 = await checkRateLimit(testKey, 2, 60_000);
    const r2 = await checkRateLimit(testKey, 2, 60_000);
    const r3 = await checkRateLimit(testKey, 2, 60_000);
    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(false);
    expect(r3.remaining).toBe(0);
    expect(r3.retryAfterSec).toBeGreaterThan(0);
  });

  it("replays cached response for identical Idempotency-Key", async () => {
    const { userId } = await createEvalUserAndToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    createdUserIds.push(userId);

    let executions = 0;
    const key = `idem-test-${Date.now()}`;

    const first = await withIdempotency(
      userId,
      key,
      "POST:/api/orders",
      async () => {
        executions += 1;
        return { status: 201, body: { id: "ord_123", executions } };
      },
    );
    const second = await withIdempotency(
      userId,
      key,
      "POST:/api/orders",
      async () => {
        executions += 1;
        return { status: 201, body: { id: "ord_456", executions } };
      },
    );

    expect(executions).toBe(1);
    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(second.body).toEqual(first.body);
  });
});
