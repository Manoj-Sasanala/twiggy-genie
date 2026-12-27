"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  Database,
  ShieldAlert,
  RefreshCw,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Zap,
  MessageSquareText,
  ReceiptText,
  Users,
  ArrowLeft,
} from "lucide-react";

interface HealthResponse {
  status?: "ok" | "degraded" | string;
  db?: { ok?: boolean; latencyMs?: number };
  catalogCache?: {
    warm?: boolean;
    hits?: number;
    misses?: number;
    hitRate?: number;
    ageMs?: number | null;
    restaurantCount?: number;
    dishCount?: number;
    ttlMs?: number;
  };
  uptimeSec?: number;
  timestamp?: string;
}

interface MetricsResponse {
  guardrailBlocks24h?:
    | { total?: number; byCode?: Record<string, number> }
    | Record<string, number>
    | Array<{ code: string; count: number }>;
  guardrails?: { total24h?: number; byCode?: Record<string, number> };
  catalogCache?: HealthResponse["catalogCache"];
  activeEvalUsers?: number;
  totalOrders?: number;
  totalChats?: number;
  totals?: {
    orders?: number;
    chats?: number;
    chatThreads?: number;
    evalUsers?: number;
    activeEvalUsers?: number;
    guardrailBlocks24h?: number;
  };
  timestamp?: string;
}

function formatUptime(sec?: number): string {
  if (sec === undefined || Number.isNaN(sec)) return "—";
  if (sec < 60) return `${Math.round(sec)}s`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins}m ${Math.round(sec % 60)}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

function normalizeBlocks(
  metrics: MetricsResponse | null
): Array<{ code: string; count: number }> {
  if (!metrics) return [];
  if (Array.isArray(metrics.guardrailBlocks24h)) {
    return [...metrics.guardrailBlocks24h].sort((a, b) => b.count - a.count);
  }
  const raw = metrics.guardrailBlocks24h;
  const map =
    raw && typeof raw === "object" && "byCode" in raw && raw.byCode && typeof raw.byCode === "object"
      ? (raw.byCode as Record<string, number>)
      : raw && typeof raw === "object"
        ? (raw as Record<string, number>)
        : metrics.guardrails?.byCode ?? null;
  if (!map || typeof map !== "object") return [];
  return Object.entries(map)
    .filter(([, count]) => typeof count === "number" || !Number.isNaN(Number(count)))
    .map(([code, count]) => ({ code, count: Number(count) || 0 }))
    .sort((a, b) => b.count - a.count);
}

export default function StatusPage() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchAll = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    setError(null);
    try {
      const [hRes, mRes] = await Promise.all([
        fetch("/api/health", { cache: "no-store" }),
        fetch("/api/metrics", { cache: "no-store" }),
      ]);
      const hJson = (await hRes.json().catch(() => null)) as HealthResponse | null;
      const mJson = (await mRes.json().catch(() => null)) as MetricsResponse | null;
      if (hJson) setHealth(hJson);
      if (mJson) setMetrics(mJson);
      if (!hRes.ok && !hJson) {
        setError("Health endpoint returned an unexpected response.");
      }
    } catch {
      setError("Could not reach /api/health or /api/metrics.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchAll(false);
  }, [fetchAll]);

  const isHealthy = health?.status === "ok" && health?.db?.ok !== false;
  const cache = health?.catalogCache ?? metrics?.catalogCache;
  const hits = cache?.hits ?? 0;
  const misses = cache?.misses ?? 0;
  const totalLookups = hits + misses;
  const hitRatePct =
    cache?.hitRate !== undefined
      ? Math.round(cache.hitRate <= 1 ? cache.hitRate * 100 : cache.hitRate)
      : totalLookups > 0
      ? Math.round((hits / totalLookups) * 100)
      : 0;

  const blocks = normalizeBlocks(metrics);
  const totalBlocks24h =
    metrics?.guardrails?.total24h ??
    metrics?.totals?.guardrailBlocks24h ??
    blocks.reduce((sum, b) => sum + b.count, 0);
  const maxBlockCount = Math.max(1, ...blocks.map((b) => b.count));

  const totalOrders = metrics?.totalOrders ?? metrics?.totals?.orders ?? 0;
  const totalChats =
    metrics?.totalChats ??
    metrics?.totals?.chats ??
    metrics?.totals?.chatThreads ??
    0;
  const activeEvalUsers =
    metrics?.activeEvalUsers ??
    metrics?.totals?.activeEvalUsers ??
    metrics?.totals?.evalUsers ??
    0;

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link
            href="/"
            className="mb-2 inline-flex items-center gap-1 text-xs font-semibold text-[#6B635B] hover:text-[#E8531E]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Genie
          </Link>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-extrabold tracking-tight text-[#1C1917]">
              System Health &amp; Guardrails
            </h1>
            {!loading && health && (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold ${
                  isHealthy
                    ? "border-[#BBF7D0] bg-[#ECFDF5] text-[#15803D]"
                    : "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]"
                }`}
              >
                {isHealthy ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5" />
                )}
                {isHealthy ? "Operational" : "Degraded"}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-[#6B635B]">
            Live telemetry from <code className="font-mono text-[#1C1917]">/api/health</code> and{" "}
            <code className="font-mono text-[#1C1917]">/api/metrics</code> (non-PII aggregates).
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={() => void fetchAll(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E2D9] bg-white px-4 py-2 text-xs font-bold text-[#1C1917] shadow-xs hover:border-[#E8531E]/50 hover:text-[#E8531E] disabled:opacity-50 transition-colors cursor-pointer"
        >
          {refreshing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs font-medium text-[#B91C1C]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex min-h-[300px] items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-[#E8531E]" />
        </div>
      ) : (
        <>
          {/* KPI Grid */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {/* DB Ping */}
            <div className="rounded-2xl border border-[#E8E2D9] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.03)]">
              <div className="flex items-center justify-between text-xs font-semibold text-[#6B635B]">
                <span>Database Ping</span>
                <Database className="h-4 w-4 text-[#15803D]" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold text-[#1C1917] tabular-nums">
                {health?.db?.latencyMs !== undefined
                  ? `${Math.round(health.db.latencyMs)}ms`
                  : "—"}
              </p>
              <p className="mt-1 text-[11px] text-[#6B635B]">
                {health?.db?.ok ? "Postgres connected" : "Unavailable"} · Uptime{" "}
                <span className="font-mono tabular-nums">
                  {formatUptime(health?.uptimeSec)}
                </span>
              </p>
            </div>

            {/* Catalog Cache */}
            <div className="rounded-2xl border border-[#E8E2D9] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.03)]">
              <div className="flex items-center justify-between text-xs font-semibold text-[#6B635B]">
                <span>Catalog Cache</span>
                <Zap className="h-4 w-4 text-[#E8531E]" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold text-[#1C1917] tabular-nums">
                {hitRatePct}%
              </p>
              <p className="mt-1 text-[11px] text-[#6B635B] font-mono tabular-nums">
                {cache?.warm ? "WARM" : "COLD"} · {hits} hit / {misses} miss
                {cache?.ageMs !== null && cache?.ageMs !== undefined
                  ? ` · ${Math.round(cache.ageMs / 1000)}s old`
                  : ""}
              </p>
              <p className="mt-0.5 text-[10px] text-[#9A9086]">
                Per-instance lazy cache (5m TTL)
              </p>
            </div>

            {/* Guardrail Blocks 24h */}
            <div className="rounded-2xl border border-[#E8E2D9] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.03)]">
              <div className="flex items-center justify-between text-xs font-semibold text-[#6B635B]">
                <span>Guardrail Blocks (24h)</span>
                <ShieldAlert className="h-4 w-4 text-[#B91C1C]" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold text-[#1C1917] tabular-nums">
                {totalBlocks24h}
              </p>
              <p className="mt-1 text-[11px] text-[#6B635B]">
                Code-enforced diet, allergen &amp; safety traps
              </p>
            </div>

            {/* Active Eval Users */}
            <div className="rounded-2xl border border-[#E8E2D9] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.03)]">
              <div className="flex items-center justify-between text-xs font-semibold text-[#6B635B]">
                <span>Active Eval Users</span>
                <Users className="h-4 w-4 text-[#B45309]" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold text-[#1C1917] tabular-nums">
                {activeEvalUsers}
              </p>
              <p className="mt-1 text-[11px] text-[#6B635B]">
                Isolated sandbox accounts
              </p>
            </div>
          </div>

          {/* Secondary Row */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Guardrails Breakdown */}
            <section className="rounded-2xl border border-[#E8E2D9] bg-white p-5 shadow-[0_2px_10px_rgba(28,25,23,0.03)] lg:col-span-7">
              <div className="flex items-center gap-2 border-b border-[#F2EDE5] pb-3">
                <ShieldAlert className="h-4.5 w-4.5 text-[#E8531E]" />
                <h2 className="text-sm font-bold text-[#1C1917]">
                  Guardrail Blocks by Code (Last 24h)
                </h2>
              </div>

              {blocks.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#6B635B]">
                  No guardrail blocks recorded in the last 24 hours.
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {blocks.map(({ code, count }) => {
                    const pct = Math.max(4, Math.round((count / maxBlockCount) * 100));
                    return (
                      <div key={code} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <code className="font-mono font-semibold text-[#1C1917]">
                            {code}
                          </code>
                          <span className="font-mono font-bold text-[#B91C1C] tabular-nums">
                            {count}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[#FAF8F5]">
                          <div
                            className="h-full rounded-full bg-[#E8531E] transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Platform Activity */}
            <section className="rounded-2xl border border-[#E8E2D9] bg-white p-5 shadow-[0_2px_10px_rgba(28,25,23,0.03)] space-y-4 lg:col-span-5">
              <div className="flex items-center gap-2 border-b border-[#F2EDE5] pb-3">
                <Activity className="h-4.5 w-4.5 text-[#15803D]" />
                <h2 className="text-sm font-bold text-[#1C1917]">
                  Platform Totals
                </h2>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] px-4 py-3">
                <span className="flex items-center gap-2 text-xs font-semibold text-[#1C1917]">
                  <ReceiptText className="h-4 w-4 text-[#E8531E]" />
                  Total Orders Placed
                </span>
                <span className="font-mono text-lg font-bold text-[#1C1917] tabular-nums">
                  {totalOrders}
                </span>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] px-4 py-3">
                <span className="flex items-center gap-2 text-xs font-semibold text-[#1C1917]">
                  <MessageSquareText className="h-4 w-4 text-[#15803D]" />
                  Total Chat Threads
                </span>
                <span className="font-mono text-lg font-bold text-[#1C1917] tabular-nums">
                  {totalChats}
                </span>
              </div>

              <div className="rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] px-4 py-3 text-[11px] text-[#6B635B] space-y-1">
                <p className="font-semibold text-[#1C1917]">Catalog Footprint</p>
                <p className="font-mono tabular-nums">
                  {cache?.restaurantCount ?? 120} restaurants ·{" "}
                  {cache?.dishCount ?? 3000} dishes indexed in RAM
                </p>
                {health?.timestamp && (
                  <p className="text-[10px] text-[#9A9086]">
                    Last checked:{" "}
                    {new Date(health.timestamp).toLocaleTimeString("en-IN")}
                  </p>
                )}
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
