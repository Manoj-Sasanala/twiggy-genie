"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ReceiptText,
  Loader2,
  Store,
  Clock,
  ArrowRight,
  MessageSquareText,
} from "lucide-react";
import {
  LiveOrderTracker,
  type TrackedOrder,
} from "@/components/LiveOrderTracker";

interface OrderRecord extends TrackedOrder {
  subtotal?: number;
  delivery_fee?: number;
  deliveryFee?: number;
  gst?: number;
}

const STATUS_BADGE: Record<string, string> = {
  PLACED: "bg-[#FFF1EB] text-[#E8531E] border-[#FFD5C4]",
  ACCEPTED: "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]",
  PREPARING: "bg-[#FFFBEB] text-[#B45309] border-[#FCD34D]",
  OUT_FOR_DELIVERY: "bg-[#FFF1EB] text-[#E8531E] border-[#FDBA74]",
  DELIVERED: "bg-[#ECFDF5] text-[#15803D] border-[#BBF7D0]",
  CANCELLED: "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]",
};

export default function OrdersPage() {
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);

  useEffect(() => {
    fetch("/api/orders", { credentials: "include" })
      .then(async (res) => {
        if (res.status === 401) {
          setUnauthorized(true);
          setLoading(false);
          return;
        }
        const data = await res.json();
        const raw = (data?.orders ?? []) as OrderRecord[];
        setOrders(
          raw.map((o) => ({
            ...o,
            id: o.id ?? o.order_id ?? "",
          }))
        );
        setLoading(false);
      })
      .catch(() => {
        setLoading(false);
      });
  }, []);

  if (loading) {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-4xl items-center justify-center px-4">
        <Loader2 className="h-6 w-6 animate-spin text-[#E8531E]" />
      </div>
    );
  }

  if (unauthorized) {
    return (
      <div className="mx-auto max-w-lg px-4 py-20 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFF1EB] text-[#E8531E]">
          <ReceiptText className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-2xl font-extrabold text-[#1C1917]">
          Sign in to view your orders
        </h1>
        <p className="mt-2 text-sm text-[#6B635B]">
          Track live kitchen updates and revisit your past meals.
        </p>
        <Link
          href="/auth"
          className="mt-6 inline-flex items-center rounded-xl bg-[#E8531E] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#CF4617]"
        >
          Go to Sign In
        </Link>
      </div>
    );
  }

  const activeOrders = orders.filter(
    (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED"
  );
  const pastOrders = orders.filter(
    (o) => o.status === "DELIVERED" || o.status === "CANCELLED"
  );

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#1C1917]">
            Your Orders
          </h1>
          <p className="mt-1 text-sm text-[#6B635B]">
            Real-time SSE tracking for active orders plus your complete history.
          </p>
        </div>
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1917] px-4 py-2 text-xs font-bold text-white hover:bg-[#E8531E] transition-colors"
        >
          <MessageSquareText className="h-3.5 w-3.5" />
          Order with Genie
        </Link>
      </div>

      {orders.length === 0 ? (
        <div className="rounded-2xl border border-[#E8E2D9] bg-white p-12 text-center shadow-[0_2px_10px_rgba(28,25,23,0.04)]">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FAF8F5] border border-[#E8E2D9] text-[#6B635B]">
            <ReceiptText className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-lg font-bold text-[#1C1917]">
            No orders yet
          </h2>
          <p className="mt-1 text-sm text-[#6B635B]">
            Start a chat with Genie to discover safe dishes near you.
          </p>
          <Link
            href="/"
            className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-[#E8531E] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#CF4617]"
          >
            Start Ordering
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      ) : (
        <>
          {activeOrders.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-[0.1em] text-[#E8531E]">
                Active Orders ({activeOrders.length})
              </h2>
              <div className="space-y-4">
                {activeOrders.map((order) => (
                  <LiveOrderTracker
                    key={order.id}
                    orderId={order.id}
                    initialOrder={order}
                    onStatusChange={(next) => {
                      setOrders((prev) =>
                        prev.map((o) =>
                          o.id === order.id ? { ...o, ...next } : o
                        )
                      );
                    }}
                  />
                ))}
              </div>
            </section>
          )}

          {pastOrders.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-[0.1em] text-[#6B635B]">
                Past Orders ({pastOrders.length})
              </h2>
              <div className="space-y-3">
                {pastOrders.map((order) => {
                  const restName =
                    order.restaurant?.name ??
                    order.restaurant_name ??
                    order.restaurantName ??
                    "Twiggy Order";
                  const badge =
                    STATUS_BADGE[order.status] ??
                    "bg-[#FAF8F5] text-[#6B635B] border-[#E8E2D9]";
                  const placedAt = order.placed_at ?? order.placedAt;

                  return (
                    <div
                      key={order.id}
                      className="rounded-2xl border border-[#E8E2D9] bg-white p-4 shadow-[0_1px_4px_rgba(28,25,23,0.03)]"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <Store className="h-4 w-4 text-[#E8531E]" />
                            <span className="text-sm font-bold text-[#1C1917]">
                              {restName}
                            </span>
                            <span
                              className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${badge}`}
                            >
                              {order.status.replace(/_/g, " ")}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-[#6B635B]">
                            <span className="font-mono tabular-nums">
                              {order.id}
                            </span>
                            {placedAt && (
                              <span className="flex items-center gap-1">
                                <Clock className="h-3 w-3" />
                                {new Date(placedAt).toLocaleString("en-IN", {
                                  dateStyle: "medium",
                                  timeStyle: "short",
                                })}
                              </span>
                            )}
                          </div>
                        </div>

                        {order.total !== undefined && (
                          <span className="font-mono text-base font-bold text-[#1C1917] tabular-nums">
                            ₹{order.total}
                          </span>
                        )}
                      </div>

                      {order.items && order.items.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-[#F2EDE5] pt-3">
                          {order.items.map((item, idx) => (
                            <span
                              key={idx}
                              className="rounded-lg border border-[#E8E2D9] bg-[#FAF8F5] px-2 py-1 text-xs text-[#1C1917]"
                            >
                              <strong className="font-mono tabular-nums">
                                {item.quantity}×
                              </strong>{" "}
                              {item.dish_name ?? item.dishName ?? item.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
