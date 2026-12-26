"use client";

import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Wrench,
  ShieldAlert,
  CheckCircle2,
  Loader2,
  Code2,
  Clock,
} from "lucide-react";

export interface ToolTraceItem {
  id: string;
  tool: string;
  status: "running" | "ok" | "blocked" | "error";
  latencyMs?: number;
  summary?: string;
  args?: unknown;
  result?: unknown;
  errorCode?: string;
}

const GUARDRAIL_CODES = new Set([
  "RESTAURANT_CLOSED",
  "DIET_VIOLATION",
  "ALLERGEN_CONFLICT",
  "CONFIRMATION_REQUIRED",
  "CONFIRMATION_INVALID",
  "CONFIRMATION_EXPIRED",
  "CONFIRMATION_ALREADY_USED",
  "CART_MODIFIED_AFTER_PREVIEW",
  "HIGH_VALUE_CONFIRMATION_REQUIRED",
  "CANNOT_CANCEL_IN_PROGRESS",
  "TURN_GATE_BLOCKED",
]);

export function isGuardrailBlock(errorCode?: string, result?: unknown): boolean {
  if (errorCode && GUARDRAIL_CODES.has(errorCode)) return true;
  if (result && typeof result === "object") {
    const r = result as Record<string, unknown>;
    if (typeof r.code === "string" && GUARDRAIL_CODES.has(r.code)) return true;
    if (
      r.error &&
      typeof r.error === "object" &&
      typeof (r.error as Record<string, unknown>).code === "string" &&
      GUARDRAIL_CODES.has((r.error as Record<string, unknown>).code as string)
    ) {
      return true;
    }
    if (r.isError === true && typeof r.text === "string") {
      for (const code of GUARDRAIL_CODES) {
        if (r.text.includes(code)) return true;
      }
    }
  }
  return false;
}

function summarizeTrace(item: ToolTraceItem): string {
  if (item.summary) return item.summary;
  if (item.status === "running") return "Calling MCP tool…";
  const r = item.result as Record<string, unknown> | undefined;
  if (!r || typeof r !== "object") return item.status === "ok" ? "Completed" : "Failed";

  if (typeof r.message === "string") return r.message;
  if (
    r.error &&
    typeof r.error === "object" &&
    typeof (r.error as Record<string, unknown>).message === "string"
  ) {
    return (r.error as Record<string, unknown>).message as string;
  }

  switch (item.tool) {
    case "search_restaurants": {
      const list = Array.isArray(r.restaurants) ? r.restaurants : [];
      return `Found ${list.length} restaurant${list.length === 1 ? "" : "s"}`;
    }
    case "get_menu": {
      const dishes = Array.isArray(r.dishes) ? r.dishes : [];
      const rest = r.restaurant as Record<string, unknown> | undefined;
      return `${rest?.name ?? "Menu"} · ${dishes.length} dishes`;
    }
    case "add_to_cart":
      return `Cart updated · ₹${(r.totals as Record<string, unknown> | undefined)?.total ?? ""}`.trim();
    case "preview_order":
      return `Preview ready · ₹${(r.totals as Record<string, unknown> | undefined)?.total ?? r.total ?? ""}`;
    case "place_order":
      return `Order ${r.order_id ?? r.id ?? "placed"}`;
    case "track_order":
      return `Status: ${r.status ?? "updated"}`;
    case "cancel_order":
      return `Order cancelled`;
    default:
      return item.status === "ok" ? "Completed" : "Guardrail triggered";
  }
}

export function ToolTraceCard({ traces }: { traces: ToolTraceItem[] }) {
  const [expanded, setExpanded] = useState(false);
  const [openRawId, setOpenRawId] = useState<string | null>(null);

  if (!traces || traces.length === 0) return null;

  const blockedCount = traces.filter(
    (t) => t.status === "blocked" || isGuardrailBlock(t.errorCode, t.result)
  ).length;
  const totalLatency = traces.reduce((acc, t) => acc + (t.latencyMs ?? 0), 0);
  const runningCount = traces.filter((t) => t.status === "running").length;

  return (
    <div className="mb-2.5 overflow-hidden rounded-xl border border-[#E8E2D9] bg-[#FAF8F5]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-[#F2EDE5]/70 cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#6B635B]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#6B635B]" />
          )}
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-white border border-[#E8E2D9] text-[#E8531E]">
            {runningCount > 0 ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Wrench className="h-3 w-3" />
            )}
          </span>
          <span className="truncate font-mono text-[11px] font-medium text-[#1C1917]">
            {traces.length} MCP tool call{traces.length === 1 ? "" : "s"}
          </span>
          {blockedCount > 0 && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#FEF2F2] border border-[#FECACA] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#B91C1C]">
              <ShieldAlert className="h-2.5 w-2.5" />
              {blockedCount} blocked
            </span>
          )}
          {blockedCount === 0 && runningCount === 0 && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#ECFDF5] border border-[#BBF7D0] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#15803D]">
              <CheckCircle2 className="h-2.5 w-2.5" />
              OK
            </span>
          )}
        </div>
        {totalLatency > 0 && (
          <span className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-[#6B635B] tabular-nums">
            <Clock className="h-2.5 w-2.5" />
            {totalLatency}ms
          </span>
        )}
      </button>

      {expanded && (
        <div className="divide-y divide-[#E8E2D9] border-t border-[#E8E2D9] bg-white">
          {traces.map((trace) => {
            const blocked =
              trace.status === "blocked" ||
              isGuardrailBlock(trace.errorCode, trace.result);
            const isRawOpen = openRawId === trace.id;

            return (
              <div key={trace.id} className="px-3 py-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <code className="rounded bg-[#FAF8F5] border border-[#E8E2D9] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#1C1917]">
                        {trace.tool}
                      </code>
                      {trace.status === "running" && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF1EB] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#E8531E]">
                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          running
                        </span>
                      )}
                      {blocked && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF2F2] border border-[#FECACA] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#B91C1C]">
                          <ShieldAlert className="h-2.5 w-2.5" />
                          Guardrail Blocked
                          {trace.errorCode ? ` · ${trace.errorCode}` : ""}
                        </span>
                      )}
                      {!blocked && trace.status === "ok" && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] border border-[#BBF7D0] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#15803D]">
                          OK
                        </span>
                      )}
                      {!blocked && trace.status === "error" && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF2F2] border border-[#FECACA] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#B91C1C]">
                          Error
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-[#6B635B]">
                      {summarizeTrace(trace)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {trace.latencyMs !== undefined && (
                      <span className="font-mono text-[10px] text-[#6B635B] tabular-nums">
                        {trace.latencyMs}ms
                      </span>
                    )}
                    {(trace.args !== undefined || trace.result !== undefined) && (
                      <button
                        type="button"
                        onClick={() =>
                          setOpenRawId(isRawOpen ? null : trace.id)
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-[#E8E2D9] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#6B635B] hover:border-[#E8531E]/50 hover:text-[#E8531E] cursor-pointer"
                        title="Toggle raw JSON"
                      >
                        <Code2 className="h-2.5 w-2.5" />
                        JSON
                      </button>
                    )}
                  </div>
                </div>

                {isRawOpen && (
                  <pre className="twiggy-scroll mt-2 max-h-48 overflow-auto rounded-lg bg-[#1C1917] p-2.5 font-mono text-[10px] leading-relaxed text-[#FAF8F5]">
                    {JSON.stringify(
                      {
                        args: trace.args ?? null,
                        result: trace.result ?? null,
                      },
                      null,
                      2
                    )}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
