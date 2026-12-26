import { eq, gte, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { chatThreads, guardrailEvents, orders, users } from "@/db/schema";
import { getCatalogCacheStats } from "@/lib/catalog-cache";
import { createServerTimingHeader, logEvent } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const startedAt = performance.now();
  const requestId = req.headers.get("x-request-id") ?? crypto.randomUUID();
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

  try {
    const [guardrailRows, evalUserCountRows, orderCountRows, chatCountRows] =
      await Promise.all([
        db
          .select({
            code: guardrailEvents.code,
            count: sql<number>`count(*)::int`,
          })
          .from(guardrailEvents)
          .where(gte(guardrailEvents.createdAt, since24h))
          .groupBy(guardrailEvents.code),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(users)
          .where(eq(users.isEvalUser, true)),
        db.select({ count: sql<number>`count(*)::int` }).from(orders),
        db.select({ count: sql<number>`count(*)::int` }).from(chatThreads),
      ]);

    const guardrailBlocksByCode: Record<string, number> = {};
    let guardrailBlocks24hTotal = 0;
    for (const row of guardrailRows) {
      const c = Number(row.count ?? 0);
      guardrailBlocksByCode[row.code] = c;
      guardrailBlocks24hTotal += c;
    }

    const totalMs = Number((performance.now() - startedAt).toFixed(1));

    return NextResponse.json(
      {
        timestamp: new Date().toISOString(),
        window: "24h",
        catalogCache: getCatalogCacheStats(),
        guardrailBlocks24h: {
          total: guardrailBlocks24hTotal,
          byCode: guardrailBlocksByCode,
        },
        totals: {
          activeEvalUsers: Number(evalUserCountRows[0]?.count ?? 0),
          orders: Number(orderCountRows[0]?.count ?? 0),
          chats: Number(chatCountRows[0]?.count ?? 0),
        },
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
          "x-request-id": requestId,
          "Server-Timing": createServerTimingHeader([
            { name: "total", durMs: totalMs },
          ]),
        },
      },
    );
  } catch (err) {
    const totalMs = Number((performance.now() - startedAt).toFixed(1));
    logEvent("error", "metrics.query_failed", {
      requestId,
      error: err instanceof Error ? err.message : String(err),
    });

    return NextResponse.json(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Failed to collect system metrics.",
        },
      },
      {
        status: 500,
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
          "x-request-id": requestId,
          "Server-Timing": createServerTimingHeader([
            { name: "total", durMs: totalMs },
          ]),
        },
      },
    );
  }
}
