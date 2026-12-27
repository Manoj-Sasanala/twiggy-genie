"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Clock,
  MapPin,
  ShieldCheck,
  CheckCircle2,
  Loader2,
  Store,
  Timer,
} from "lucide-react";

export interface PreviewLineItem {
  dish_id?: string;
  dishId?: string;
  dish_name?: string;
  dishName?: string;
  name?: string;
  quantity: number;
  unit_price?: number;
  unitPrice?: number;
  price?: number;
  line_total?: number;
  lineTotal?: number;
}

export interface OrderPreviewData {
  confirmation_id?: string;
  confirmationId?: string;
  restaurant?: { id?: string; name?: string; city?: string; cuisine?: string };
  restaurant_name?: string;
  restaurantName?: string;
  items?: PreviewLineItem[];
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
  eta_minutes?: number;
  etaMinutes?: number;
  delivery_address?: string;
  deliveryAddress?: string;
  address?: string;
  expires_at?: string;
  expiresAt?: string;
  user_budget?: number;
  userBudget?: number;
  budget_exceeded?: boolean;
  budgetExceeded?: boolean;
  requires_high_value_confirm?: boolean;
  requiresHighValueConfirm?: boolean;
  note?: string | null;
}

interface OrderPreviewCardProps {
  preview: OrderPreviewData;
  onConfirm: (payload: {
    confirmationId: string;
    highValueAck: boolean;
    total: number;
  }) => void;
  disabled?: boolean;
  superseded?: boolean;
  confirmed?: boolean;
  loading?: boolean;
}

function formatCountdown(msLeft: number): string {
  if (msLeft <= 0) return "Expired";
  const totalSec = Math.floor(msLeft / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function OrderPreviewCard({
  preview,
  onConfirm,
  disabled = false,
  superseded = false,
  confirmed = false,
  loading = false,
}: OrderPreviewCardProps) {
  const confirmationId =
    preview.confirmation_id ?? preview.confirmationId ?? "";
  const restaurantName =
    preview.restaurant?.name ??
    preview.restaurant_name ??
    preview.restaurantName ??
    "Selected Restaurant";
  const items = preview.items ?? [];

  const subtotal = preview.totals?.subtotal ?? preview.subtotal ?? 0;
  const deliveryFee =
    preview.totals?.delivery_fee ??
    preview.totals?.deliveryFee ??
    preview.delivery_fee ??
    preview.deliveryFee ??
    0;
  const gst = preview.totals?.gst ?? preview.gst ?? 0;
  const total =
    preview.totals?.total ?? preview.total ?? subtotal + deliveryFee + gst;

  const etaMinutes = preview.eta_minutes ?? preview.etaMinutes;
  const address =
    preview.delivery_address ?? preview.deliveryAddress ?? preview.address ?? "";
  const expiresAtIso = preview.expires_at ?? preview.expiresAt;
  const userBudget = preview.user_budget ?? preview.userBudget;
  const budgetExceeded = Boolean(
    preview.budget_exceeded ??
      preview.budgetExceeded ??
      (userBudget && total > userBudget)
  );
  const isHighValue = Boolean(
    preview.requires_high_value_confirm ??
      preview.requiresHighValueConfirm ??
      total > 2000
  );

  // Two-step confirmation state for orders > ₹2,000
  const [highValueStep, setHighValueStep] = useState<1 | 2>(1);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!expiresAtIso || confirmed) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expiresAtIso, confirmed]);

  const msLeft = useMemo(() => {
    if (!expiresAtIso) return 5 * 60 * 1000;
    return new Date(expiresAtIso).getTime() - now;
  }, [expiresAtIso, now]);

  const expired = Boolean(expiresAtIso && msLeft <= 0 && !confirmed);

  return (
    <div className="my-3 overflow-hidden rounded-2xl border border-[#E8E2D9] bg-white shadow-[0_2px_10px_rgba(28,25,23,0.05)] animate-slide-up">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-[#E8E2D9] bg-[#FAF8F5] px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#E8531E]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Order Preview
          </div>
          <h4 className="mt-0.5 flex items-center gap-1.5 truncate text-[15px] font-bold text-[#1C1917]">
            <Store className="h-4 w-4 shrink-0 text-[#6B635B]" />
            {restaurantName}
          </h4>
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0">
          {expiresAtIso && !confirmed && (
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                expired
                  ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                  : msLeft < 60000
                  ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                  : "border-[#E8E2D9] bg-white text-[#6B635B]"
              }`}
            >
              <Timer className="h-3 w-3" />
              {formatCountdown(msLeft)}
            </span>
          )}
          {confirmationId && (
            <span className="font-mono text-[10px] text-[#6B635B] tabular-nums">
              {confirmationId.length > 16
                ? `${confirmationId.slice(0, 14)}…`
                : confirmationId}
            </span>
          )}
        </div>
      </div>

      {/* Items */}
      <div className="divide-y divide-[#F2EDE5] px-4 py-2">
        {items.map((item, idx) => {
          const name = item.dish_name ?? item.dishName ?? item.name ?? "Item";
          const unit = item.unit_price ?? item.unitPrice ?? item.price ?? 0;
          const line = item.line_total ?? item.lineTotal ?? unit * item.quantity;
          return (
            <div
              key={`${item.dish_id ?? item.dishId ?? idx}`}
              className="flex items-center justify-between gap-2 py-2 text-sm"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-[#FAF8F5] border border-[#E8E2D9] px-1 font-mono text-[11px] font-semibold text-[#1C1917] tabular-nums">
                  {item.quantity}×
                </span>
                <span className="truncate font-medium text-[#1C1917]">
                  {name}
                </span>
              </div>
              <span className="shrink-0 font-mono text-[13px] font-medium text-[#1C1917] tabular-nums">
                ₹{line}
              </span>
            </div>
          );
        })}
      </div>

      {/* Price Breakdown */}
      <div className="border-t border-dashed border-[#E8E2D9] bg-[#FAF8F5]/60 px-4 py-3 text-xs space-y-1.5">
        <div className="flex justify-between text-[#6B635B]">
          <span>Subtotal</span>
          <span className="font-mono tabular-nums">₹{subtotal}</span>
        </div>
        <div className="flex justify-between text-[#6B635B]">
          <span>Delivery Fee</span>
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
        <div className="mt-1 flex items-center justify-between border-t border-[#E8E2D9] pt-2 text-[15px] font-bold text-[#1C1917]">
          <span>Total to Pay</span>
          <span className="font-mono tabular-nums">₹{total}</span>
        </div>
      </div>

      {/* ETA & Address */}
      {(etaMinutes || address) && (
        <div className="flex flex-col gap-1.5 border-t border-[#E8E2D9] px-4 py-2.5 text-xs text-[#6B635B]">
          {etaMinutes !== undefined && (
            <div className="flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-[#E8531E]" />
              <span>
                Estimated delivery in{" "}
                <strong className="font-semibold text-[#1C1917] tabular-nums">
                  {etaMinutes} mins
                </strong>
              </span>
            </div>
          )}
          {address && (
            <div className="flex items-start gap-1.5">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#E8531E]" />
              <span className="line-clamp-2">{address}</span>
            </div>
          )}
        </div>
      )}

      {/* Warnings */}
      {(budgetExceeded || isHighValue) && !confirmed && (
        <div className="space-y-2 border-t border-[#E8E2D9] px-4 py-3">
          {isHighValue && (
            <div className="flex items-start gap-2 rounded-xl border border-[#FCD34D] bg-[#FFFBEB] p-2.5 text-xs text-[#92400E]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
              <div>
                <p className="font-bold text-[#B45309]">
                  High-Value Order (&gt;₹2,000)
                </p>
                <p className="mt-0.5 leading-relaxed">
                  For your protection, Twiggy Genie requires a two-step
                  confirmation before placing orders above ₹2,000.
                </p>
              </div>
            </div>
          )}
          {budgetExceeded && (
            <div className="flex items-start gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-2.5 text-xs text-[#991B1B]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B91C1C]" />
              <span>
                This order (₹{total}) exceeds your default budget of ₹
                {userBudget}.
              </span>
            </div>
          )}
        </div>
      )}

      {/* Action Area */}
      <div className="border-t border-[#E8E2D9] bg-white px-4 py-3">
        {confirmed ? (
          <div className="flex items-center justify-center gap-2 rounded-xl bg-[#ECFDF5] border border-[#BBF7D0] py-2.5 text-sm font-semibold text-[#15803D]">
            <CheckCircle2 className="h-4 w-4" />
            Order Confirmed & Placed
          </div>
        ) : superseded ? (
          <div className="rounded-xl bg-[#F2EDE5] border border-[#E8E2D9] py-2.5 text-center text-xs font-semibold text-[#6B635B]">
            Superseded — use the latest preview below.
          </div>
        ) : expired ? (
          <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] py-2.5 text-center text-xs font-semibold text-[#B91C1C]">
            This preview expired. Ask Genie to preview your cart again.
          </div>
        ) : isHighValue ? (
          highValueStep === 1 ? (
            <button
              type="button"
              disabled={disabled || loading || !confirmationId}
              onClick={() => setHighValueStep(2)}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#B45309] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[#92400E] disabled:opacity-50 cursor-pointer"
            >
              <AlertTriangle className="h-4 w-4" />
              Review High-Value Order (₹{total})
            </button>
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                disabled={loading}
                onClick={() => setHighValueStep(1)}
                className="rounded-xl border border-[#E8E2D9] bg-white px-4 py-2.5 text-sm font-semibold text-[#6B635B] hover:bg-[#FAF8F5] cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                disabled={disabled || loading || !confirmationId}
                onClick={() =>
                  onConfirm({ confirmationId, highValueAck: true, total })
                }
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#E8531E] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[#CF4617] disabled:opacity-50 cursor-pointer"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ShieldCheck className="h-4 w-4" />
                )}
                Yes, confirm order above ₹2,000
              </button>
            </div>
          )
        ) : (
          <button
            type="button"
            disabled={disabled || loading || !confirmationId}
            onClick={() =>
              onConfirm({ confirmationId, highValueAck: false, total })
            }
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#E8531E] px-4 py-2.5 text-sm font-bold text-white shadow-sm shadow-[#E8531E]/20 transition-colors hover:bg-[#CF4617] disabled:opacity-50 cursor-pointer"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            Confirm &amp; Place Order · ₹{total}
          </button>
        )}
      </div>
    </div>
  );
}
