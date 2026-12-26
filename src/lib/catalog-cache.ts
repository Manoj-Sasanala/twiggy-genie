import { db } from "@/db";
import { dishes, restaurants } from "@/db/schema";
import type { City } from "@/lib/types";

export type RestaurantRow = typeof restaurants.$inferSelect;
export type DishRow = typeof dishes.$inferSelect;

export interface CatalogSnapshot {
  restaurants: RestaurantRow[];
  dishes: DishRow[];
  restaurantById: Map<string, RestaurantRow>;
  restaurantsByCity: Map<City, RestaurantRow[]>;
  dishesByRestaurantId: Map<string, DishRow[]>;
  dishById: Map<string, DishRow>;
  loadedAt: number;
}

export interface CatalogCacheStats {
  warm: boolean;
  hits: number;
  misses: number;
  hitRate: number;
  ageMs: number | null;
  ttlMs: number;
  restaurantCount: number;
  dishCount: number;
  inFlight: boolean;
}

export type CatalogLoader = () => Promise<{
  restaurants: RestaurantRow[];
  dishes: DishRow[];
}>;

export const DEFAULT_CATALOG_TTL_MS = 5 * 60 * 1000; // 5 minutes

interface CacheState {
  snapshot: CatalogSnapshot | null;
  inFlight: Promise<CatalogSnapshot> | null;
  hits: number;
  misses: number;
  ttlMs: number;
}

const globalForCache = globalThis as unknown as {
  __twiggyCatalogCache?: CacheState;
};

function getState(): CacheState {
  if (!globalForCache.__twiggyCatalogCache) {
    globalForCache.__twiggyCatalogCache = {
      snapshot: null,
      inFlight: null,
      hits: 0,
      misses: 0,
      ttlMs: DEFAULT_CATALOG_TTL_MS,
    };
  }
  return globalForCache.__twiggyCatalogCache;
}

function buildSnapshot(
  restRows: RestaurantRow[],
  dishRows: DishRow[],
  loadedAt: number,
): CatalogSnapshot {
  const restaurantById = new Map<string, RestaurantRow>();
  const restaurantsByCity = new Map<City, RestaurantRow[]>();
  const dishesByRestaurantId = new Map<string, DishRow[]>();
  const dishById = new Map<string, DishRow>();

  for (const r of restRows) {
    restaurantById.set(r.id, r);
    const list = restaurantsByCity.get(r.city);
    if (list) {
      list.push(r);
    } else {
      restaurantsByCity.set(r.city, [r]);
    }
  }

  for (const d of dishRows) {
    dishById.set(d.id, d);
    const list = dishesByRestaurantId.get(d.restaurantId);
    if (list) {
      list.push(d);
    } else {
      dishesByRestaurantId.set(d.restaurantId, [d]);
    }
  }

  return {
    restaurants: restRows,
    dishes: dishRows,
    restaurantById,
    restaurantsByCity,
    dishesByRestaurantId,
    dishById,
    loadedAt,
  };
}

async function defaultLoader(): Promise<{
  restaurants: RestaurantRow[];
  dishes: DishRow[];
}> {
  const [restRows, dishRows] = await Promise.all([
    db.select().from(restaurants),
    db.select().from(dishes),
  ]);
  return { restaurants: restRows, dishes: dishRows };
}

/**
 * Returns the cached catalog snapshot (120 restaurants + 3,000 dishes, ~1.5 MB RAM).
 * Uses 5-minute TTL and single-flight promise coalescing so cold bursts trigger
 * exactly one DB load.
 */
export async function getCatalog(options?: {
  ttlMs?: number;
  now?: number;
  loader?: CatalogLoader;
  forceRefresh?: boolean;
}): Promise<CatalogSnapshot> {
  const state = getState();
  const ttlMs = options?.ttlMs ?? state.ttlMs;
  const now = options?.now ?? Date.now();
  const loader = options?.loader ?? defaultLoader;

  if (
    !options?.forceRefresh &&
    state.snapshot &&
    now - state.snapshot.loadedAt < ttlMs
  ) {
    state.hits += 1;
    return state.snapshot;
  }

  if (state.inFlight && !options?.forceRefresh) {
    state.hits += 1;
    return state.inFlight;
  }

  state.misses += 1;
  const promise = loader()
    .then(({ restaurants: restRows, dishes: dishRows }) => {
      const snapshot = buildSnapshot(restRows, dishRows, now);
      state.snapshot = snapshot;
      return snapshot;
    })
    .finally(() => {
      if (state.inFlight === promise) {
        state.inFlight = null;
      }
    });

  state.inFlight = promise;
  return promise;
}

export function getCatalogCacheStats(now: number = Date.now()): CatalogCacheStats {
  const state = getState();
  const total = state.hits + state.misses;
  const ageMs = state.snapshot ? Math.max(0, now - state.snapshot.loadedAt) : null;
  const warm = Boolean(state.snapshot && ageMs !== null && ageMs < state.ttlMs);

  return {
    warm,
    hits: state.hits,
    misses: state.misses,
    hitRate: total > 0 ? Number((state.hits / total).toFixed(4)) : 0,
    ageMs,
    ttlMs: state.ttlMs,
    restaurantCount: state.snapshot?.restaurants.length ?? 0,
    dishCount: state.snapshot?.dishes.length ?? 0,
    inFlight: Boolean(state.inFlight),
  };
}

export function invalidateCatalogCache(options?: { resetStats?: boolean }): void {
  const state = getState();
  state.snapshot = null;
  state.inFlight = null;
  if (options?.resetStats) {
    state.hits = 0;
    state.misses = 0;
  }
}
