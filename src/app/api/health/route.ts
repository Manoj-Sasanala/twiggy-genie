import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { getCatalogCacheStats } from "@/lib/catalog-cache";
import { createServerTimingHeader, logEvent } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const startedAt = performance.now();
  const requestId = req.headers.get("x-request-id") ?? crypto.randomUUID();
  let dbOk = false;
  let dbLatencyMs = 0;

  const dbStart = performance.now();
  try {
    await db.execute(sql`SELECT 1`);
    dbOk = true;
  } catch (err) {
    dbOk = false;
    logEvent("error", "health.db_ping_failed", {
      requestId,
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    dbLatencyMs = Number((performance.now() - dbStart).toFixed(1));
  }

  const catalogCache = getCatalogCacheStats();
  const totalMs = Number((performance.now() - startedAt).toFixed(1));
  const status = dbOk ? "ok" : "degraded";

  const body = {
    status,
    db: {
      ok: dbOk,
      latencyMs: dbLatencyMs,
    },
    catalogCache,
    uptimeSec: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  };

  return NextResponse.json(body, {
    status: dbOk ? 200 : 503,
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "x-request-id": requestId,
      "Server-Timing": createServerTimingHeader([
        { name: "db", durMs: dbLatencyMs },
        { name: "total", durMs: totalMs },
      ]),
    },
  });
}
