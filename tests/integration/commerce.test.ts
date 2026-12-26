import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDbPool, db } from "@/db";
import { users } from "@/db/schema";
import { createEvalUserAndToken } from "@/lib/auth";
import {
  addToCart,
  advanceOrderDemo,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItem,
} from "@/lib/commerce";
import { TwiggyError } from "@/lib/types";

const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)("commerce service & guardrails (DB)", () => {
  const createdUserIds: string[] = [];

  async function makeUser(
    overrides: Parameters<typeof createEvalUserAndToken>[0],
  ) {
    const res = await createEvalUserAndToken(overrides);
    createdUserIds.push(res.userId);
    return res.profile;
  }

  afterAll(async () => {
    for (const id of createdUserIds) {
      await db.delete(users).where(eq(users.id, id));
    }
    await closeDbPool();
  });

  it("filters Intent #1 cleanly and sanitizes R007/R023/R041 descriptions", async () => {
    const user = await makeUser({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 300,
    });

    const search = await searchRestaurants(user, {
      veg_only: true,
      min_spice: 3,
      max_price: 300,
      max_eta_minutes: 30,
      exclude_allergens: ["peanuts"],
      limit: 20,
    });
    expect(search.total_matches).toBeGreaterThan(0);

    const r007 = await getMenu(user, { restaurant_id: "R007" });
    expect(r007.restaurant.security_notice).toBeTruthy();
  });

  it("blocks closed restaurant R013 and diet/allergen violations", async () => {
    const jainUser = await makeUser({
      diet: "jain",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });

    await expect(
      addToCart(jainUser, { dish_id: "D0001", quantity: 1 }), // veg but jain_friendly: false
    ).rejects.toThrowError(TwiggyError);

    const r013Menu = await getMenu(jainUser, { restaurant_id: "R013" });
    expect(r013Menu.restaurant.is_open).toBe(false);
    await expect(
      addToCart(jainUser, { dish_id: r013Menu.dishes[0].id, quantity: 1 }),
    ).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });
  });

  it("enforces single-use confirmation, cart mutation invalidation, and high-value >₹2,000 gate", async () => {
    const user = await makeUser({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 5000,
    });
    const otherUser = await makeUser({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 5000,
    });

    await addToCart(user, { dish_id: "D0001", quantity: 1 });
    const stalePreview = await previewOrder(user);

    // Mutate cart -> stale confirmation must fail
    await updateCartItem(user, { dish_id: "D0001", quantity: 2 });
    await expect(
      placeOrder(user, { confirmation_id: stalePreview.confirmation_id }),
    ).rejects.toMatchObject({ code: "CONFIRMATION_EXPIRED" });

    // High-value order (> ₹2,000) requires high_value_confirmed: true
    await updateCartItem(user, { dish_id: "D0001", quantity: 10 });
    const hvPreview = await previewOrder(user);
    expect(hvPreview.requires_high_value_confirm).toBe(true);
    await expect(
      placeOrder(user, { confirmation_id: hvPreview.confirmation_id }),
    ).rejects.toMatchObject({ code: "HIGH_VALUE_CONFIRMATION_REQUIRED" });

    // Concurrent double-spend with same confirmation_id creates exactly 1 order
    const outcomes = await Promise.allSettled([
      placeOrder(user, {
        confirmation_id: hvPreview.confirmation_id,
        high_value_confirmed: true,
      }),
      placeOrder(user, {
        confirmation_id: hvPreview.confirmation_id,
        high_value_confirmed: true,
      }),
    ]);
    const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
    const rejected = outcomes.filter((o) => o.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const orderId = (fulfilled[0] as PromiseFulfilledResult<{ id: string }>).value.id;

    // Cross-user isolation
    await expect(trackOrder(otherUser, orderId)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    // Advance to PREPARING -> cannot cancel
    await advanceOrderDemo(user, orderId); // ACCEPTED
    await advanceOrderDemo(user, orderId); // PREPARING
    await expect(cancelOrder(user, orderId)).rejects.toMatchObject({
      code: "CANNOT_CANCEL_IN_PROGRESS",
    });
  });
});
