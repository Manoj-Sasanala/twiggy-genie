import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getCatalog,
  getCatalogCacheStats,
  invalidateCatalogCache,
  type DishRow,
  type RestaurantRow,
} from "@/lib/catalog-cache";
import { createServerTimingHeader, logEvent } from "@/lib/logger";

const sampleRestaurants: RestaurantRow[] = [
  {
    id: "R001",
    name: "Chaat Hub 1",
    city: "Bengaluru",
    cuisine: "South Indian",
    rawDescription: "South Indian favourites in Bengaluru.",
    lat: 13.04221,
    lng: 77.61355,
    rating: 4.7,
    openHours: "10:00-23:00",
    isOpen: true,
    priceBand: 2,
  },
];

const sampleDishes: DishRow[] = [
  {
    id: "D0001",
    restaurantId: "R001",
    name: "Masala Dosa",
    vegType: "veg",
    jainFriendly: false,
    spiceLevel: 2,
    allergens: ["gluten"],
    price: 180,
    prepMinutes: 15,
    rating: 4.5,
  },
];

describe("catalog-cache", () => {
  afterEach(() => {
    invalidateCatalogCache({ resetStats: true });
    vi.restoreAllMocks();
  });

  it("caches catalog snapshot with indexed maps and serves hits within TTL", async () => {
    const loader = vi.fn(async () => ({
      restaurants: sampleRestaurants,
      dishes: sampleDishes,
    }));

    const t0 = 1_000_000;
    const snap1 = await getCatalog({ now: t0, ttlMs: 300_000, loader });
    const snap2 = await getCatalog({ now: t0 + 10_000, ttlMs: 300_000, loader });

    expect(loader).toHaveBeenCalledTimes(1);
    expect(snap1).toBe(snap2);
    expect(snap1.restaurantById.get("R001")?.name).toBe("Chaat Hub 1");
    expect(snap1.restaurantsByCity.get("Bengaluru")).toHaveLength(1);
    expect(snap1.dishesByRestaurantId.get("R001")).toHaveLength(1);
    expect(snap1.dishById.get("D0001")?.name).toBe("Masala Dosa");

    const stats = getCatalogCacheStats(t0 + 10_000);
    expect(stats.warm).toBe(true);
    expect(stats.hits).toBe(1);
    expect(stats.misses).toBe(1);
    expect(stats.hitRate).toBe(0.5);
    expect(stats.ageMs).toBe(10_000);
    expect(stats.restaurantCount).toBe(1);
    expect(stats.dishCount).toBe(1);
  });

  it("expires cleanly after TTL and reloads fresh data", async () => {
    let calls = 0;
    const loader = vi.fn(async () => {
      calls += 1;
      return {
        restaurants: sampleRestaurants.map((r) => ({ ...r, name: `Run ${calls}` })),
        dishes: sampleDishes,
      };
    });

    const t0 = 2_000_000;
    const s1 = await getCatalog({ now: t0, ttlMs: 5_000, loader });
    expect(s1.restaurantById.get("R001")?.name).toBe("Run 1");

    const s2 = await getCatalog({ now: t0 + 4_999, ttlMs: 5_000, loader });
    expect(s2.restaurantById.get("R001")?.name).toBe("Run 1");
    expect(loader).toHaveBeenCalledTimes(1);

    const s3 = await getCatalog({ now: t0 + 5_000, ttlMs: 5_000, loader });
    expect(s3.restaurantById.get("R001")?.name).toBe("Run 2");
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("coalesces concurrent cold requests via single-flight promise", async () => {
    let resolveLoader!: (value: {
      restaurants: RestaurantRow[];
      dishes: DishRow[];
    }) => void;
    const loader = vi.fn(
      () =>
        new Promise<{ restaurants: RestaurantRow[]; dishes: DishRow[] }>((resolve) => {
          resolveLoader = resolve;
        }),
    );

    const p1 = getCatalog({ now: 3_000_000, ttlMs: 300_000, loader });
    const p2 = getCatalog({ now: 3_000_000, ttlMs: 300_000, loader });
    const p3 = getCatalog({ now: 3_000_000, ttlMs: 300_000, loader });

    expect(loader).toHaveBeenCalledTimes(1);
    expect(getCatalogCacheStats(3_000_000).inFlight).toBe(true);

    resolveLoader({ restaurants: sampleRestaurants, dishes: sampleDishes });
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);

    expect(r1).toBe(r2);
    expect(r2).toBe(r3);
    expect(getCatalogCacheStats(3_000_000).inFlight).toBe(false);
    expect(getCatalogCacheStats(3_000_000).misses).toBe(1);
    expect(getCatalogCacheStats(3_000_000).hits).toBe(2);
  });

  it("clears snapshot when invalidateCatalogCache is called", async () => {
    const loader = vi.fn(async () => ({
      restaurants: sampleRestaurants,
      dishes: sampleDishes,
    }));

    await getCatalog({ now: 4_000_000, ttlMs: 300_000, loader });
    expect(getCatalogCacheStats(4_000_000).warm).toBe(true);

    invalidateCatalogCache();
    expect(getCatalogCacheStats(4_000_000).warm).toBe(false);
    expect(getCatalogCacheStats(4_000_000).restaurantCount).toBe(0);

    await getCatalog({ now: 4_001_000, ttlMs: 300_000, loader });
    expect(loader).toHaveBeenCalledTimes(2);
  });
});

describe("logger & Server-Timing helpers", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("redacts sensitive keys in single-line JSON logs", () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    logEvent("info", "auth.test", {
      requestId: "req-1",
      authorization: "Bearer supersecret",
      cookie: "twiggy_session=abc",
      password: "pw",
      token: "tok",
      apiKey: "key",
      secret: "shh",
      email: "a@b.com",
      nested: {
        userToken: "nested-tok",
        safeField: "ok",
      },
    });

    expect(spy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(String(spy.mock.calls[0][0])) as Record<string, unknown>;
    expect(parsed.event).toBe("auth.test");
    expect(parsed.requestId).toBe("req-1");
    expect(parsed.authorization).toBe("[REDACTED]");
    expect(parsed.cookie).toBe("[REDACTED]");
    expect(parsed.password).toBe("[REDACTED]");
    expect(parsed.token).toBe("[REDACTED]");
    expect(parsed.apiKey).toBe("[REDACTED]");
    expect(parsed.secret).toBe("[REDACTED]");
    expect(parsed.email).toBe("[REDACTED]");
    expect((parsed.nested as Record<string, unknown>).userToken).toBe("[REDACTED]");
    expect((parsed.nested as Record<string, unknown>).safeField).toBe("ok");
  });

  it("formats Server-Timing header cleanly", () => {
    expect(
      createServerTimingHeader([
        { name: "auth", durMs: 3.456 },
        { name: "db", durMs: 12.1, desc: "ping" },
      ]),
    ).toBe('auth;dur=3.5, db;dur=12.1;desc="ping"');
  });
});
