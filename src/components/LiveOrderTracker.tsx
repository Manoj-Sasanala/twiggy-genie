"use client";

import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  ChefHat,
  Bike,
  PackageCheck,
  ReceiptText,
  XCircle,
  FastForward,
  Loader2,
  Radio,
} from "lucide-react";

export interface TrackedOrder {
  id: string;
  order_id?: string;
  restaurant_name?: string;
  restaurantName?: string;
  restaurant?: { id?: string; name?: string };
  status: string;
  total?: number;
  eta_minutes?: number;
  etaMinutes?: number;
  delivery_address?: string;
  deliveryAddress?: string;
  placed_at?: string;
  placedAt?: string;
  items?: Array<{
    dish_name?: string;
    dishName?: string;
    name?: string;
    quantity: number;
    unit_price?: number;
    unitPrice?: number;
  }>;
}

const STAGES = [
  { key: "PLACED", label: "Placed", icon: ReceiptText },
  { key: "ACCEPTED", label: "Accepted", icon: CheckCircle2 },
  { key: "PREPARING", label: "Preparing", icon: ChefHat },
  { key: "OUT_FOR_DELIVERY", label: "On the way", icon: Bike },
  { key: "DELIVERED", label: "Delivered", icon: PackageCheck },
] as const;

interface LiveOrderTrackerProps {
  orderId: string;
  initialOrder?: TrackedOrder;
  compact?: boolean;
  onStatusChange?: (order: TrackedOrder) => void;
}

export function LiveOrderTracker({
  orderId,
  initialOrder,
  compact = false,
  onStatusChange,
}: LiveOrderTrackerProps) {
  const [order, setOrder] = useState<TrackedOrder | null>(initialOrder ?? null);
  const [connState, setConnState] = useState<
    "connecting" | "live" | "reconnecting" | "closed"
  >("connecting");
  const [actionBusy, setActionBusy] = useState<"cancel" | "advance" | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  const onStatusChangeRef = useRef(onStatusChange);
  const initialOrderRef = useRef(initialOrder);
  onStatusChangeRef.current = onStatusChange;
  initialOrderRef.current = initialOrder;

  useEffect(() => {
    if (!orderId) return;

    const matchingInitial =
      initialOrderRef.current &&
      (initialOrderRef.current.id === orderId ||
        initialOrderRef.current.order_id === orderId)
        ? initialOrderRef.current
        : null;
    setOrder(matchingInitial);
    setError(null);

    let closedByTerminal = false;
    setConnState("connecting");
    const es = new EventSource(
      `/api/orders/${encodeURIComponent(orderId)}/stream`
    );

    const handlePayload = (rawData: string) => {
      try {
        const parsed = JSON.parse(rawData) as TrackedOrder & {
          order?: TrackedOrder;
        };
        const nextOrder = parsed.order ?? parsed;
        if (nextOrder && nextOrder.status) {
          setOrder(nextOrder);
          onStatusChangeRef.current?.(nextOrder);
          if (
            nextOrder.status === "DELIVERED" ||
            nextOrder.status === "CANCELLED"
          ) {
            closedByTerminal = true;
            setConnState("closed");
            es.close();
          } else {
            setConnState("live");
          }
        }
      } catch {
        // ignore malformed heartbeat
      }
    };

    es.onopen = () => {
      if (!closedByTerminal) setConnState("live");
    };

    // Named SSE event (`event: order`) from hardened stream
    es.addEventListener("order", (event) => {
      handlePayload((event as MessageEvent).data);
    });

    // Legacy unnamed SSE message fallback
    es.onmessage = (event) => {
      handlePayload(event.data);
    };

    es.onerror = () => {
      if (!closedByTerminal) {
        setConnState("reconnecting");
      }
    };

    return () => {
      es.close();
    };
  }, [orderId]);

  const status = order?.status ?? "PLACED";
  const isCancelled = status === "CANCELLED";
  const isDelivered = status === "DELIVERED";
  const canCancel = status === "PLACED" || status === "ACCEPTED";
  const stageIndex = STAGES.findIndex((s) => s.key === status);

  const restaurantName =
    order?.restaurant?.name ??
    order?.restaurant_name ??
    order?.restaurantName ??
    "Twiggy Order";
  const etaMinutes = order?.eta_minutes ?? order?.etaMinutes;

  async function handleCancel() {
    setError(null);
    setActionBusy("cancel");
    try {
      const res = await fetch(
        `/api/orders/${encodeURIComponent(orderId)}/cancel`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: "Cancelled by user via tracker" }),
        }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error?.message ?? "Could not cancel order.");
      } else {
        const next = (data?.order ?? data) as TrackedOrder;
        if (next?.status) {
          setOrder(next);
          onStatusChange?.(next);
        }
      }
    } catch {
      setError("Network error while cancelling.");
    } finally {
      setActionBusy(null);
    }
  }

  async function handleAdvance() {
    setError(null);
    setActionBusy("advance");
    try {
      const res = await fetch(
        `/api/orders/${encodeURIComponent(orderId)}/advance`,
        { method: "POST" }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error?.message ?? "Could not advance order status.");
      } else {
        const next = (data?.order ?? data) as TrackedOrder;
        if (next?.status) {
          setOrder(next);
          onStatusChange?.(next);
        }
      }
    } catch {
      setError("Network error while advancing status.");
    } finally {
      setActionBusy(null);
    }
  }

  return (
    <div
      className={`overflow-hidden rounded-2xl border border-[#E8E2D9] bg-white shadow-[0_2px_10px_rgba(28,25,23,0.04)] animate-slide-up ${
        compact ? "" : "my-2"
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[#E8E2D9] bg-[#FAF8F5] px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            {!isCancelled && !isDelivered ? (
              connState === "live" ? (
                <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-[#15803D]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#15803D] animate-pulse" />
                  <Radio className="h-3 w-3" />
                  Live
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-[#B45309]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#B45309] animate-pulse" />
                  {connState === "reconnecting" ? "Reconnecting" : "Connecting"}
                </span>
              )
            ) : (
              <span
                className={`text-[10px] font-bold uppercase tracking-[0.08em] ${
                  isCancelled
                    ? "text-[#B91C1C]"
                    : isDelivered
                    ? "text-[#15803D]"
                    : "text-[#6B635B]"
                }`}
              >
                {status.replace(/_/g, " ")}
              </span>
            )}
          </div>
          <h4 className="mt-0.5 truncate text-sm font-bold text-[#1C1917]">
            {restaurantName}
          </h4>
        </div>

        <div className="flex flex-col items-end shrink-0">
          <span className="font-mono text-[11px] font-semibold text-[#6B635B] tabular-nums">
            {orderId.length > 14 ? `${orderId.slice(0, 12)}…` : orderId}
          </span>
          {order?.total !== undefined && (
            <span className="font-mono text-xs font-bold text-[#1C1917] tabular-nums">
              ₹{order.total}
            </span>
          )}
        </div>
      </div>

      {/* Stepper */}
      <div className="px-4 py-4">
        {isCancelled ? (
          <div className="flex items-center gap-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3 py-3 text-sm font-semibold text-[#B91C1C]">
            <XCircle className="h-5 w-5 shrink-0" />
            <div>
              <p>Order Cancelled</p>
              <p className="text-xs font-normal text-[#991B1B]">
                This order has been cancelled and will not be prepared.
              </p>
            </div>
          </div>
        ) : (
          <div className="relative flex items-start justify-between gap-1">
            {/* Connector background line */}
            <div className="absolute left-4 right-4 top-4 h-[2px] bg-[#E8E2D9]" />
            {/* Active connector line */}
            <div
              className="absolute left-4 top-4 h-[2px] bg-[#E8531E] transition-all duration-500"
              style={{
                width:
                  stageIndex <= 0
                    ? "0%"
                    : `calc(${(stageIndex / (STAGES.length - 1)) * 100}% - 16px)`,
              }}
            />

            {STAGES.map((stage, idx) => {
              const Icon = stage.icon;
              const completed = stageIndex > idx || isDelivered;
              const active = stageIndex === idx && !isDelivered;

              return (
                <div
                  key={stage.key}
                  className="relative z-10 flex flex-1 flex-col items-center text-center"
                >
                  <div className="relative">
                    {active && (
                      <span className="animate-pulse-ring absolute inset-0 rounded-full bg-[#E8531E]/40" />
                    )}
                    <div
                      className={`relative flex h-8 w-8 items-center justify-center rounded-full border-2 transition-colors ${
                        completed
                          ? "border-[#15803D] bg-[#15803D] text-white"
                          : active
                          ? "border-[#E8531E] bg-[#E8531E] text-white shadow-sm"
                          : "border-[#E8E2D9] bg-white text-[#9A9086]"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </div>
                  </div>
                  <span
                    className={`mt-1.5 text-[10px] leading-tight font-semibold ${
                      completed
                        ? "text-[#15803D]"
                        : active
                        ? "text-[#E8531E]"
                        : "text-[#6B635B]"
                    }`}
                  >
                    {stage.label}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {etaMinutes !== undefined && !isCancelled && !isDelivered && (
          <p className="mt-3 text-center text-xs text-[#6B635B]">
            Estimated arrival in{" "}
            <strong className="font-mono font-semibold text-[#1C1917] tabular-nums">
              {etaMinutes} mins
            </strong>
          </p>
        )}

        {error && (
          <p className="mt-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1.5 text-xs font-medium text-[#B91C1C]">
            {error}
          </p>
        )}
      </div>

      {/* Actions */}
      {!isCancelled && !isDelivered && (
        <div className="flex items-center justify-between gap-2 border-t border-[#E8E2D9] bg-[#FAF8F5]/60 px-4 py-2.5">
          {canCancel ? (
            <button
              type="button"
              disabled={actionBusy !== null}
              onClick={handleCancel}
              className="inline-flex items-center gap-1 rounded-lg border border-[#FECACA] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50 cursor-pointer"
            >
              {actionBusy === "cancel" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <XCircle className="h-3.5 w-3.5" />
              )}
              Cancel Order
            </button>
          ) : (
            <span className="text-[11px] text-[#6B635B]">
              In kitchen — cancellation locked
            </span>
          )}

          <button
            type="button"
            disabled={actionBusy !== null}
            onClick={handleAdvance}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E8E2D9] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#6B635B] hover:border-[#E8531E]/40 hover:text-[#E8531E] disabled:opacity-50 cursor-pointer"
            title="Skip ahead one stage for live walkthroughs"
          >
            {actionBusy === "advance" ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <FastForward className="h-3 w-3" />
            )}
            Advance Status (Demo)
          </button>
        </div>
      )}
    </div>
  );
}
