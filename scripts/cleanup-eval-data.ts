import { and, eq, isNotNull, lt, or, sql } from "drizzle-orm";
import { closeDbPool, db } from "@/db";
import {
  apiTokens,
  idempotencyKeys,
  orderConfirmations,
  rateLimitBuckets,
  users,
} from "@/db/schema";

const execute = process.argv.includes("--execute");
const now = new Date();
const evalCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);

async function run() {
  console.log(
    execute
      ? "Running cleanup in EXECUTE mode..."
      : "Running cleanup in DRY-RUN mode (pass --execute to delete)...",
  );

  const [{ expiredTokens }] = await db
    .select({ expiredTokens: sql<number>`count(*)::int` })
    .from(apiTokens)
    .where(or(lt(apiTokens.expiresAt, now), isNotNull(apiTokens.revokedAt)));

  const [{ expiredConfirmations }] = await db
    .select({ expiredConfirmations: sql<number>`count(*)::int` })
    .from(orderConfirmations)
    .where(
      or(
        lt(orderConfirmations.expiresAt, now),
        isNotNull(orderConfirmations.usedAt),
      ),
    );

  const [{ expiredIdempotency }] = await db
    .select({ expiredIdempotency: sql<number>`count(*)::int` })
    .from(idempotencyKeys)
    .where(lt(idempotencyKeys.expiresAt, now));

  const [{ expiredRateLimits }] = await db
    .select({ expiredRateLimits: sql<number>`count(*)::int` })
    .from(rateLimitBuckets)
    .where(lt(rateLimitBuckets.resetAt, now));

  const [{ staleEvalUsers }] = await db
    .select({ staleEvalUsers: sql<number>`count(*)::int` })
    .from(users)
    .where(and(eq(users.isEvalUser, true), lt(users.createdAt, evalCutoff)));

  console.log(
    JSON.stringify(
      {
        mode: execute ? "execute" : "dry-run",
        expiredTokens,
        expiredConfirmations,
        expiredIdempotency,
        expiredRateLimits,
        staleEvalUsersOlderThan24h: staleEvalUsers,
      },
      null,
      2,
    ),
  );

  if (!execute) {
    console.log("Dry run complete. No rows deleted.");
    return;
  }

  await db
    .delete(apiTokens)
    .where(or(lt(apiTokens.expiresAt, now), isNotNull(apiTokens.revokedAt)));
  await db
    .delete(orderConfirmations)
    .where(
      or(
        lt(orderConfirmations.expiresAt, now),
        isNotNull(orderConfirmations.usedAt),
      ),
    );
  await db.delete(idempotencyKeys).where(lt(idempotencyKeys.expiresAt, now));
  await db.delete(rateLimitBuckets).where(lt(rateLimitBuckets.resetAt, now));
  await db
    .delete(users)
    .where(and(eq(users.isEvalUser, true), lt(users.createdAt, evalCutoff)));

  console.log("Cleanup executed successfully.");
}

run()
  .catch((err) => {
    console.error("Cleanup failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDbPool();
  });
