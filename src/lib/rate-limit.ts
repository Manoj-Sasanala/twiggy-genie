import { sql } from "drizzle-orm";
import { db } from "@/db";
import { rateLimitBuckets } from "@/db/schema";

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: Date;
  retryAfterSec: number;
}

export interface RateLimitStore {
  hit(key: string, limit: number, windowMs: number): Promise<RateLimitResult>;
}

const LOCAL_CACHE_MAX = 2000;

class BoundedMemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, { count: number; resetAtMs: number }>();

  async hit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    const now = Date.now();
    const existing = this.buckets.get(key);

    let count: number;
    let resetAtMs: number;

    if (!existing || existing.resetAtMs <= now) {
      count = 1;
      resetAtMs = now + windowMs;
    } else {
      count = existing.count + 1;
      resetAtMs = existing.resetAtMs;
      // Refresh LRU insertion order
      this.buckets.delete(key);
    }

    this.buckets.set(key, { count, resetAtMs });
    while (this.buckets.size > LOCAL_CACHE_MAX) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey === undefined) break;
      this.buckets.delete(oldestKey);
    }

    const allowed = count <= limit;
    const remaining = Math.max(0, limit - count);
    const retryAfterSec = allowed
      ? 0
      : Math.max(1, Math.ceil((resetAtMs - now) / 1000));

    return {
      allowed,
      limit,
      remaining,
      resetAt: new Date(resetAtMs),
      retryAfterSec,
    };
  }
}

const memoryFallbackStore = new BoundedMemoryRateLimitStore();

class PostgresRateLimitStore implements RateLimitStore {
  async hit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    const now = new Date();
    const nextResetAt = new Date(now.getTime() + windowMs);

    const rows = await db
      .insert(rateLimitBuckets)
      .values({
        key,
        count: 1,
        resetAt: nextResetAt,
      })
      .onConflictDoUpdate({
        target: rateLimitBuckets.key,
        set: {
          count: sql`CASE WHEN ${rateLimitBuckets.resetAt} <= ${now} THEN 1 ELSE ${rateLimitBuckets.count} + 1 END`,
          resetAt: sql`CASE WHEN ${rateLimitBuckets.resetAt} <= ${now} THEN ${nextResetAt} ELSE ${rateLimitBuckets.resetAt} END`,
        },
      })
      .returning({
        count: rateLimitBuckets.count,
        resetAt: rateLimitBuckets.resetAt,
      });

    const row = rows[0];
    const count = row?.count ?? 1;
    const resetAt = row?.resetAt ?? nextResetAt;
    const allowed = count <= limit;
    const remaining = Math.max(0, limit - count);
    const retryAfterSec = allowed
      ? 0
      : Math.max(1, Math.ceil((resetAt.getTime() - now.getTime()) / 1000));

    return {
      allowed,
      limit,
      remaining,
      resetAt,
      retryAfterSec,
    };
  }
}

const postgresStore = new PostgresRateLimitStore();
let activeStore: RateLimitStore | null = null;

export function setRateLimitStore(store: RateLimitStore | null): void {
  activeStore = store;
}

export async function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitResult> {
  if (!Number.isFinite(limit) || limit <= 0) {
    return {
      allowed: true,
      limit: 0,
      remaining: 0,
      resetAt: new Date(Date.now() + windowMs),
      retryAfterSec: 0,
    };
  }

  if (activeStore) {
    return activeStore.hit(key, limit, windowMs);
  }

  if (!process.env.DATABASE_URL) {
    return memoryFallbackStore.hit(key, limit, windowMs);
  }

  try {
    return await postgresStore.hit(key, limit, windowMs);
  } catch {
    // Degrade gracefully to bounded in-memory limiter if DB momentarily fails.
    return memoryFallbackStore.hit(key, limit, windowMs);
  }
}

export function applyRateLimitHeaders(
  headers: Headers,
  result: RateLimitResult,
): void {
  headers.set("X-RateLimit-Limit", String(result.limit));
  headers.set("X-RateLimit-Remaining", String(result.remaining));
  headers.set("X-RateLimit-Reset", String(Math.ceil(result.resetAt.getTime() / 1000)));
  if (!result.allowed && result.retryAfterSec > 0) {
    headers.set("Retry-After", String(result.retryAfterSec));
  }
}

export function getClientIp(req: Request): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "local"
  );
}
