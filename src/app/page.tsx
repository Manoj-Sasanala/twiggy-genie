"use client";

import { useCallback, useEffect, useState } from "react";
import { ShoppingBag, X } from "lucide-react";
import { ChatPane } from "@/components/ChatPane";
import { CartPanel, type CartData } from "@/components/CartPanel";
import {
  LiveOrderTracker,
  type TrackedOrder,
} from "@/components/LiveOrderTracker";
import type { OrderPreviewData } from "@/components/OrderPreviewCard";

interface ProfileSummary {
  city?: string;
  diet?: string;
  allergens?: string[];
  defaultBudget?: number;
}

export default function GenieWorkspacePage() {
  const [profile, setProfile] = useState<ProfileSummary | null>(null);
  const [cart, setCart] = useState<CartData | null>(null);
  const [cartLoading, setCartLoading] = useState(true);
  const [previewing, setPreviewing] = useState(false);
  const [activeOrder, setActiveOrder] = useState<TrackedOrder | null>(null);
  const [usualOrder, setUsualOrder] = useState<{
    restaurantName?: string;
    topDishName?: string;
  } | null>(null);

  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [externalPrompt, setExternalPrompt] = useState<{
    text: string;
    nonce: number;
  } | null>(null);
  const [externalPreview, setExternalPreview] = useState<{
    data: OrderPreviewData;
    nonce: number;
  } | null>(null);
  const [cartClearedNonce, setCartClearedNonce] = useState(0);

  const handleOrderStatusChange = useCallback((next: TrackedOrder) => {
    setActiveOrder(next);
  }, []);

  const handleCartCleared = useCallback(() => {
    setCartClearedNonce((n) => n + 1);
  }, []);

  const fetchCart = useCallback(async () => {
    try {
      const res = await fetch("/api/cart", { credentials: "include" });
      if (!res.ok) {
        setCart(null);
        return;
      }
      const data = await res.json();
      setCart((data?.cart ?? data) as CartData);
    } catch {
      // ignore
    } finally {
      setCartLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchCart();

    fetch("/api/profile", { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = await res.json();
        return (data?.profile ?? data?.user ?? data) as ProfileSummary;
      })
      .then((p) => {
        if (p) setProfile(p);
      })
      .catch(() => {});

    fetch("/api/orders", { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) return null;
        return res.json();
      })
      .then((data) => {
        if (!data) return;
        const orders = (data?.orders ?? []) as TrackedOrder[];
        const active = orders.find(
          (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED"
        );
        if (active) {
          setActiveOrder({
            ...active,
            id: active.id ?? active.order_id ?? "",
          });
        }
        const prefs = data?.preferences as
          | {
              top_restaurant?: { name?: string };
              top_dishes?: Array<{ name?: string; dish_name?: string }>;
            }
          | undefined;
        if (prefs?.top_dishes?.[0] || orders[0]?.items?.[0]) {
          setUsualOrder({
            restaurantName:
              prefs?.top_restaurant?.name ??
              orders[0]?.restaurant_name ??
              orders[0]?.restaurantName,
            topDishName:
              prefs?.top_dishes?.[0]?.name ??
              prefs?.top_dishes?.[0]?.dish_name ??
              orders[0]?.items?.[0]?.dish_name ??
              orders[0]?.items?.[0]?.dishName ??
              orders[0]?.items?.[0]?.name,
          });
        }
      })
      .catch(() => {});
  }, [fetchCart]);

  async function handlePreviewOrder() {
    setPreviewing(true);
    try {
      const res = await fetch("/api/orders/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({}),
      });
      if (res.ok) {
        const data = (await res.json()) as OrderPreviewData & {
          preview?: OrderPreviewData;
        };
        const preview = data.preview ?? data;
        setExternalPreview({ data: preview, nonce: Date.now() });
        setMobileCartOpen(false);
      }
    } finally {
      setPreviewing(false);
    }
  }

  const cartItemCount =
    cart?.items?.reduce((acc, item) => acc + item.quantity, 0) ?? 0;

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-4 sm:px-6">
      {/* Desktop 60/40 Split Pane */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Chat Pane (~60%) */}
        <div className="lg:col-span-7">
          <ChatPane
            userCity={profile?.city}
            userDiet={profile?.diet}
            usualOrder={usualOrder}
            onCartDirty={fetchCart}
            onOrderPlaced={(order) => setActiveOrder(order)}
            externalPrompt={externalPrompt}
            externalPreview={externalPreview}
            cartClearedNonce={cartClearedNonce}
          />
        </div>

        {/* Right: Live Cart & Active Order Tracker (~40%) */}
        <aside className="hidden lg:flex lg:col-span-5 flex-col gap-4 max-h-[calc(100vh-5.5rem)] overflow-y-auto twiggy-scroll pr-1">
          {activeOrder && activeOrder.id && (
            <LiveOrderTracker
              key={activeOrder.id}
              orderId={activeOrder.id}
              initialOrder={activeOrder}
              compact
              onStatusChange={handleOrderStatusChange}
            />
          )}
          <CartPanel
            cart={cart}
            loading={cartLoading}
            onRefresh={fetchCart}
            onCartCleared={handleCartCleared}
            onPreviewOrder={handlePreviewOrder}
            previewing={previewing}
            onQuickPrompt={
              profile
                ? (text) => setExternalPrompt({ text, nonce: Date.now() })
                : undefined
            }
          />
        </aside>
      </div>

      {/* Mobile Floating Cart Button */}
      <button
        type="button"
        onClick={() => setMobileCartOpen(true)}
        className="fixed bottom-24 right-5 z-30 flex lg:hidden items-center gap-2 rounded-full bg-[#E8531E] px-4 py-3 text-sm font-bold text-white shadow-lg shadow-[#E8531E]/30 active:scale-95 transition-transform"
      >
        <ShoppingBag className="h-4.5 w-4.5" />
        <span>Cart</span>
        {cartItemCount > 0 && (
          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-white px-1 font-mono text-[11px] font-bold text-[#E8531E] tabular-nums">
            {cartItemCount}
          </span>
        )}
      </button>

      {/* Mobile Slide-over Cart Drawer */}
      {mobileCartOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="flex-1 bg-[#1C1917]/40 backdrop-blur-xs"
            onClick={() => setMobileCartOpen(false)}
          />
          <div className="w-[88vw] max-w-sm bg-[#FAF8F5] shadow-2xl flex flex-col">
            <div className="flex items-center justify-between border-b border-[#E8E2D9] bg-white px-4 py-3">
              <h3 className="text-sm font-bold text-[#1C1917]">
                Cart &amp; Active Order
              </h3>
              <button
                type="button"
                onClick={() => setMobileCartOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#E8E2D9] text-[#6B635B]"
                aria-label="Close cart drawer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="twiggy-scroll flex-1 overflow-y-auto p-4 space-y-4">
              {activeOrder && activeOrder.id && (
                <LiveOrderTracker
                  key={activeOrder.id}
                  orderId={activeOrder.id}
                  initialOrder={activeOrder}
                  compact
                  onStatusChange={handleOrderStatusChange}
                />
              )}
              <CartPanel
                cart={cart}
                loading={cartLoading}
                onRefresh={fetchCart}
                onCartCleared={handleCartCleared}
                onPreviewOrder={handlePreviewOrder}
                previewing={previewing}
                onQuickPrompt={
                  profile
                    ? (text) => {
                        setExternalPrompt({ text, nonce: Date.now() });
                        setMobileCartOpen(false);
                      }
                    : undefined
                }
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
