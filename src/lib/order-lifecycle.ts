export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ACTIVE_PROGRESSION_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
] as const;

export const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'PLACED',
  'ACCEPTED',
]);

/**
 * Elapsed seconds from placedAt at which an order automatically advances:
 * 0s PLACED -> 20s ACCEPTED -> 45s PREPARING -> 90s OUT_FOR_DELIVERY -> 150s DELIVERED.
 */
export const STATUS_OFFSET_SECONDS: readonly number[] = [0, 20, 45, 90, 150];

/**
 * Lazy deterministic order status simulator.
 * CANCELLED and DELIVERED are terminal and never change.
 * statusBoostSteps lets demo walkthroughs advance status without waiting 150s.
 */
export function computeOrderStatus(
  placedAt: Date,
  currentStatus: OrderStatus,
  statusBoostSteps = 0,
  now: Date = new Date(),
): OrderStatus {
  if (currentStatus === 'CANCELLED' || currentStatus === 'DELIVERED') {
    return currentStatus;
  }

  const elapsedSeconds = Math.max(0, (now.getTime() - placedAt.getTime()) / 1000);
  let timeIndex = 0;
  for (let i = 0; i < STATUS_OFFSET_SECONDS.length; i++) {
    if (elapsedSeconds >= STATUS_OFFSET_SECONDS[i]) {
      timeIndex = i;
    }
  }

  const currentIndex = Math.max(
    0,
    ACTIVE_PROGRESSION_STATUSES.indexOf(
      currentStatus as (typeof ACTIVE_PROGRESSION_STATUSES)[number],
    ),
  );
  const boost = Math.max(0, Math.floor(Number.isFinite(statusBoostSteps) ? statusBoostSteps : 0));
  const nextIndex = Math.min(
    ACTIVE_PROGRESSION_STATUSES.length - 1,
    Math.max(currentIndex, timeIndex + boost),
  );

  return ACTIVE_PROGRESSION_STATUSES[nextIndex];
}

/**
 * Orders may only be cancelled before preparation begins (PLACED or ACCEPTED).
 */
export function canCancelOrder(status: OrderStatus): boolean {
  return CANCELLABLE_STATUSES.has(status);
}
