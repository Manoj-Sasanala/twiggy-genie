import crypto from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { idempotencyKeys } from "@/db/schema";

const DEFAULT_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export interface IdempotentResult<T> {
  status: number;
  body: T;
  replayed: boolean;
}

export function extractIdempotencyKey(req: Request): string | null {
  const raw = req.headers.get("idempotency-key")?.trim();
  if (!raw || raw.length > 160) return null;
  return raw;
}

/**
 * Executes `fn` once per (userId, key, route) tuple and caches the JSON response
 * in Postgres for 24 hours. Subsequent retries with the same key return the exact
 * stored response with `replayed: true`.
 */
export async function withIdempotency<T>(
  userId: string,
  key: string | null,
  route: string,
  fn: () => Promise<{ status: number; body: T }>,
  ttlMs = DEFAULT_IDEMPOTENCY_TTL_MS,
): Promise<IdempotentResult<T>> {
  if (!key) {
    const result = await fn();
    return { ...result, replayed: false };
  }

  const now = new Date();
  const existing = await db
    .select({
      status: idempotencyKeys.status,
      body: idempotencyKeys.body,
    })
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.userId, userId),
        eq(idempotencyKeys.key, key),
        eq(idempotencyKeys.route, route),
        gt(idempotencyKeys.expiresAt, now),
      ),
    )
    .limit(1);

  if (existing.length > 0) {
    return {
      status: existing[0].status,
      body: existing[0].body as T,
      replayed: true,
    };
  }

  const result = await fn();

  // Only persist deterministic 2xx/4xx outcomes; never cache 5xx transient failures.
  if (result.status < 500) {
    const expiresAt = new Date(Date.now() + ttlMs);
    await db
      .insert(idempotencyKeys)
      .values({
        id: `idem_${crypto.randomUUID()}`,
        userId,
        key,
        route,
        status: result.status,
        body: result.body,
        expiresAt,
      })
      .onConflictDoUpdate({
        target: [
          idempotencyKeys.userId,
          idempotencyKeys.key,
          idempotencyKeys.route,
        ],
        set: {
          status: result.status,
          body: result.body,
          expiresAt,
          createdAt: new Date(),
        },
      });
  }

  return { ...result, replayed: false };
}
