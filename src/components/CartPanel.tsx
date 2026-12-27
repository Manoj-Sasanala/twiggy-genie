"use client";

import { useState } from "react";
import {
  ShoppingBag,
  Plus,
  Minus,
  Trash2,
  Store,
  Clock,
  AlertTriangle,
  Sparkles,
  Loader2,
} from "lucide-react";

export interface CartItemData {
  dish_id?: string;
  dishId?: string;
  name?: string;
  dish_name?: string;
  dishName?: string;
  veg_type?: string;
  vegType?: string;
  jain_friendly?: boolean;
  jainFriendly?: boolean;
  price?: number;
  unit_price?: number;
  unitPrice?: number;
  quantity: number;
  line_total?: number;
  lineTotal?: number;
  allergens?: string[];
}

export interface CartData {
  restaurant?: {
    id?: string;
    name?: string;
    city?: string;
    cuisine?: string;
    is_open?: boolean;
    isOpen?: boolean;
  } | null;
  restaurant_id?: string | null;
  restaurantId?: string | null;
  restaurant_name?: string | null;
  items?: CartItemData[];
  subtotal?: number;
  delivery_fee?: number;
  deliveryFee?: number;
  gst?: number;
  total?: number;
  totals?: {
    subtotal?: number;
    delivery_fee?: number;
    deliveryFee?: number;
    gst?: number;
    total?: number;
  };
  eta_minutes?: number | null;
  etaMinutes?: number | null;
  user_budget?: number;
  userBudget?: number;
  budget_exceeded?: boolean;
  budgetExceeded?: boolean;
  requires_high_value_confirm?: boolean;
  requiresHighValueConfirm?: boolean;
}

interface CartPanelProps {
  cart: CartData | null;
  loading?: boolean;
  onRefresh: () => Promise<void>;
  onCartCleared?: () => void;
  onPreviewOrder: () => Promise<void>;
  previewing?: boolean;
  onQuickPrompt?: (prompt: string) => void;
}

function VegDot({ vegType }: { vegType?: string }) {
  const color =
    vegType === "nonveg"
      ? "border-[#B91C1C] bg-[#B91C1C]"
      : vegType === "egg"
      ? "border-[#B45309] bg-[#B45309]"
      : "border-[#15803D] bg-[#15803D]";
  const border =
    vegType === "nonveg"
      ? "border-[#B91C1C]"
      : vegType === "egg"
      ? "border-[#B45309]"
      : "border-[#15803D]";
  return (
    <span
      className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border ${border}`}
      title={vegType ?? "veg"}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${color}`} />
    </span>
  );
}

export function CartPanel({
  cart,
  loading = false,
  onRefresh,
  onCartCleared,
  onPreviewOrder,
  previewing = false,
  onQuickPrompt,
}: CartPanelProps) {
  const [busyDishId, setBusyDishId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [optimisticQty, setOptimisticQty] = useState<Record<string, number>>({});

  const rawItems = cart?.items ?? [];
  const items = rawItems
    .map((item) => {
      const id = item.dish_id ?? item.dishId ?? "";
      const override = optimisticQty[id];
      const nextQty = override !== undefined ? override : item.quantity;
      const unit = item.unit_price ?? item.unitPrice ?? item.price ?? 0;
      return {
        ...item,
        quantity: nextQty,
        line_total: unit * nextQty,
        lineTotal: unit * nextQty,
      };
    })
    .filter((item) => item.quantity > 0);

  const hasOptimistic = Object.keys(optimisticQty).length > 0;
  const computedSubtotal = items.reduce((sum, item) => {
    const unit = item.unit_price ?? item.unitPrice ?? item.price ?? 0;
    return sum + unit * item.quantity;
  }, 0);
  const subtotal = hasOptimistic
    ? computedSubtotal
    : cart?.totals?.subtotal ?? cart?.subtotal ?? computedSubtotal;
  const deliveryFee = hasOptimistic
    ? subtotal === 0
      ? 0
      : subtotal >= 250
      ? 0
      : 20
    : cart?.totals?.delivery_fee ??
      cart?.totals?.deliveryFee ??
      cart?.delivery_fee ??
      cart?.deliveryFee ??
      0;
  const gst = hasOptimistic
    ? Math.round(subtotal * 0.05)
    : cart?.totals?.gst ?? cart?.gst ?? Math.round(subtotal * 0.05);
  const total = hasOptimistic
    ? subtotal + deliveryFee + gst
    : cart?.totals?.total ?? cart?.total ?? subtotal + deliveryFee + gst;
  const budget = cart?.user_budget ?? cart?.userBudget ?? 500;
  const budgetPct = budget > 0 ? Math.min(100, Math.round((total / budget) * 100)) : 0;
  const budgetExceeded = total > budget && total > 0;
  const isHighValue = total > 2000;
  const restaurantName =
    cart?.restaurant?.name ?? cart?.restaurant_name ?? null;
  const eta = cart?.eta_minutes ?? cart?.etaMinutes ?? null;

  async function updateQty(dishId: string, newQty: number) {
    setError(null);
    setOptimisticQty((prev) => ({ ...prev, [dishId]: Math.max(0, newQty) }));
    setBusyDishId(dishId);
    try {
      const res = await fetch(
        `/api/cart/items/${encodeURIComponent(dishId)}`,
        {
          method: newQty <= 0 ? "DELETE" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: newQty <= 0 ? undefined : JSON.stringify({ quantity: newQty }),
        }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        // Rollback optimistic update cleanly on error / guardrail block
        setOptimisticQty((prev) => {
          const next = { ...prev };
          delete next[dishId];
          return next;
        });
        setError(data?.error?.message ?? "Could not update cart item.");
      } else {
        const willBeEmpty = items.length === 1 && newQty <= 0;
        await onRefresh();
        if (willBeEmpty) onCartCleared?.();
        setOptimisticQty((prev) => {
          const next = { ...prev };
          delete next[dishId];
          return next;
        });
      }
    } catch {
      setOptimisticQty((prev) => {
        const next = { ...prev };
        delete next[dishId];
        return next;
      });
      setError("Network error while updating cart. Reverted item quantity.");
    } finally {
      setBusyDishId(null);
    }
  }

  async function clearWholeCart() {
    setError(null);
    setBusyDishId("__all__");
    try {
      const res = await fetch("/api/cart", { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.error?.message ?? "Could not clear cart.");
      } else {
        setOptimisticQty({});
        await onRefresh();
        onCartCleared?.();
      }
    } catch {
      setError("Network error while clearing cart.");
    } finally {
      setBusyDishId(null);
    }
  }

  return (
    <section className="flex flex-col rounded-2xl border border-[#E8E2D9] bg-white shadow-[0_2px_10px_rgba(28,25,23,0.04)] overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[#E8E2D9] bg-[#FAF8F5] px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#FFF1EB] text-[#E8531E]">
            <ShoppingBag className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-[#1C1917] leading-tight">
              Live Cart
            </h3>
            <p className="text-[11px] text-[#6B635B] tabular-nums">
              {items.reduce((acc, i) => acc + i.quantity, 0)} item
              {items.reduce((acc, i) => acc + i.quantity, 0) === 1 ? "" : "s"}
            </p>
          </div>
        </div>
        {total > 0 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busyDishId === "__all__"}
              onClick={() => void clearWholeCart()}
              title="Clear cart"
              className="inline-flex items-center gap-1 rounded-lg border border-[#E8E2D9] bg-white px-2 py-1 text-[11px] font-semibold text-[#6B635B] hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#B91C1C] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Trash2 className="h-3 w-3" />
              Clear
            </button>
            <span className="font-mono text-sm font-bold text-[#1C1917] tabular-nums">
              ₹{total}
            </span>
          </div>
        )}
      </div>

      {/* Restaurant Banner */}
      {restaurantName && items.length > 0 && (
        <div className="flex items-center justify-between gap-2 border-b border-[#F2EDE5] px-4 py-2 text-xs">
          <span className="flex items-center gap-1.5 font-semibold text-[#1C1917] truncate">
            <Store className="h-3.5 w-3.5 text-[#E8531E] shrink-0" />
            <span className="truncate">{restaurantName}</span>
          </span>
          {eta !== null && eta !== undefined && (
            <span className="flex items-center gap-1 shrink-0 font-mono text-[11px] text-[#6B635B] tabular-nums">
              <Clock className="h-3 w-3" />
              {eta}m
            </span>
          )}
        </div>
      )}

      {error && (
        <div className="mx-3 mt-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">
          {error}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 px-4 py-3">
        {loading && !cart ? (
          <div className="space-y-3 py-4">
            <div className="h-10 animate-pulse rounded-xl bg-[#F2EDE5]" />
            <div className="h-10 animate-pulse rounded-xl bg-[#F2EDE5]" />
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FAF8F5] border border-[#E8E2D9] text-[#6B635B]">
              <ShoppingBag className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-semibold text-[#1C1917]">
              Your cart is empty
            </p>
            <p className="mt-1 max-w-[220px] text-xs text-[#6B635B] leading-relaxed">
              Ask Genie for spicy paneer, a Jain thali, or your usual reorder to fill it safely.
            </p>
            {onQuickPrompt && (
              <button
                type="button"
                onClick={() =>
                  onQuickPrompt(
                    "Find a veg spicy dish under ₹300 that arrives in 30 mins"
                  )
                }
                className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-[#E8E2D9] bg-[#FAF8F5] px-3 py-1.5 text-xs font-semibold text-[#E8531E] hover:bg-[#FFF1EB] transition-colors cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Try a smart search
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-[#F2EDE5]">
            {items.map((item) => {
              const dishId = item.dish_id ?? item.dishId ?? "";
              const name = item.name ?? item.dish_name ?? item.dishName ?? dishId;
              const unit = item.unit_price ?? item.unitPrice ?? item.price ?? 0;
              const line = item.line_total ?? item.lineTotal ?? unit * item.quantity;
              const vegType = item.veg_type ?? item.vegType;
              const isJain = Boolean(item.jain_friendly ?? item.jainFriendly);
              const isBusy = busyDishId === dishId;

              return (
                <div
                  key={dishId}
                  className="flex items-start justify-between gap-3 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <VegDot vegType={vegType} />
                      <span className="truncate text-sm font-semibold text-[#1C1917]">
                        {name}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs text-[#6B635B] tabular-nums">
                        ₹{unit} each
                      </span>
                      {isJain && (
                        <span className="rounded bg-[#FFFBEB] border border-[#FDE68A] px-1.5 py-0.5 text-[10px] font-semibold text-[#B45309]">
                          Jain
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <div className="flex items-center gap-1 rounded-lg border border-[#E8E2D9] bg-[#FAF8F5] p-0.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => updateQty(dishId, item.quantity - 1)}
                        className="flex h-6 w-6 items-center justify-center rounded-md text-[#1C1917] hover:bg-white disabled:opacity-40 cursor-pointer"
                        aria-label={`Decrease quantity of ${name}`}
                      >
                        {item.quantity === 1 ? (
                          <Trash2 className="h-3 w-3 text-[#B91C1C]" />
                        ) : (
                          <Minus className="h-3 w-3" />
                        )}
                      </button>
                      <span className="min-w-5 text-center font-mono text-xs font-bold text-[#1C1917] tabular-nums">
                        {isBusy ? (
                          <Loader2 className="mx-auto h-3 w-3 animate-spin" />
                        ) : (
                          item.quantity
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => updateQty(dishId, item.quantity + 1)}
                        className="flex h-6 w-6 items-center justify-center rounded-md text-[#1C1917] hover:bg-white disabled:opacity-40 cursor-pointer"
                        aria-label={`Increase quantity of ${name}`}
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                    <span className="font-mono text-xs font-semibold text-[#1C1917] tabular-nums">
                      ₹{line}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer: Budget Bar + Totals + Preview Button */}
      {items.length > 0 && (
        <div className="border-t border-[#E8E2D9] bg-[#FAF8F5]/75 px-4 py-3 space-y-3">
          {/* Budget Bar */}
          <div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-[#6B635B]">
                Budget tracker
              </span>
              <span
                className={`font-mono font-semibold tabular-nums ${
                  budgetExceeded ? "text-[#B91C1C]" : "text-[#15803D]"
                }`}
              >
                ₹{total} / ₹{budget}
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E8E2D9]">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  budgetExceeded ? "bg-[#B91C1C]" : "bg-[#15803D]"
                }`}
                style={{ width: `${budgetPct}%` }}
              />
            </div>
          </div>

          {isHighValue && (
            <div className="flex items-center gap-1.5 rounded-lg border border-[#FCD34D] bg-[#FFFBEB] px-2.5 py-1.5 text-[11px] font-medium text-[#B45309]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              Orders above ₹2,000 require two-step confirmation.
            </div>
          )}

          {/* Totals */}
          <div className="space-y-1 text-xs">
            <div className="flex justify-between text-[#6B635B]">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">₹{subtotal}</span>
            </div>
            <div className="flex justify-between text-[#6B635B]">
              <span>Delivery</span>
              <span className="font-mono tabular-nums">
                {deliveryFee === 0 ? (
                  <span className="font-semibold text-[#15803D]">FREE</span>
                ) : (
                  `₹${deliveryFee}`
                )}
              </span>
            </div>
            <div className="flex justify-between text-[#6B635B]">
              <span>GST (5%)</span>
              <span className="font-mono tabular-nums">₹{gst}</span>
            </div>
            <div className="flex justify-between border-t border-[#E8E2D9] pt-1.5 text-sm font-bold text-[#1C1917]">
              <span>Total</span>
              <span className="font-mono tabular-nums">₹{total}</span>
            </div>
          </div>

          <button
            type="button"
            disabled={previewing}
            onClick={onPreviewOrder}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#1C1917] px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#E8531E] disabled:opacity-50 cursor-pointer"
          >
            {previewing && <Loader2 className="h-4 w-4 animate-spin" />}
            Preview Order
          </button>
        </div>
      )}
    </section>
  );
}
