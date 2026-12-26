import { describe, expect, it } from 'vitest';
import {
  CITY_CENTROIDS,
  calculateEtaMinutes,
  calculateTravelMinutes,
  haversineKm,
} from '@/lib/eta';
import {
  CANCELLABLE_STATUSES,
  ORDER_STATUSES,
  canCancelOrder,
  computeOrderStatus,
} from '@/lib/order-lifecycle';

describe('ETA calculations', () => {
  it('defines centroids for all 6 dataset cities', () => {
    expect(Object.keys(CITY_CENTROIDS).sort()).toEqual([
      'Bengaluru',
      'Chennai',
      'Delhi',
      'Hyderabad',
      'Mumbai',
      'Pune',
    ]);
    for (const city of Object.values(CITY_CENTROIDS)) {
      expect(city.lat).toBeGreaterThan(8);
      expect(city.lat).toBeLessThan(35);
      expect(city.lng).toBeGreaterThan(68);
      expect(city.lng).toBeLessThan(90);
      expect(city.defaultAddress.length).toBeGreaterThan(5);
    }
  });

  it('computes haversine distance accurately (0 for identical coords)', () => {
    const blr = CITY_CENTROIDS.Bengaluru;
    expect(haversineKm(blr.lat, blr.lng, blr.lat, blr.lng)).toBeCloseTo(0, 6);
    const blrToMum = haversineKm(
      blr.lat,
      blr.lng,
      CITY_CENTROIDS.Mumbai.lat,
      CITY_CENTROIDS.Mumbai.lng,
    );
    expect(blrToMum).toBeGreaterThan(800);
    expect(blrToMum).toBeLessThan(900);
  });

  it('computes travel time as max(5, round(distanceKm * 2.0) + 4)', () => {
    expect(calculateTravelMinutes(0)).toBe(5);
    expect(calculateTravelMinutes(0.2)).toBe(5);
    expect(calculateTravelMinutes(1)).toBe(6);
    expect(calculateTravelMinutes(3.9)).toBe(12);
    expect(calculateTravelMinutes(10)).toBe(24);
    expect(calculateTravelMinutes(-5)).toBe(5);
  });

  it('verifies Bengaluru centroid -> R025 / D0618 (15m prep) yields ETA <= 30', () => {
    const blr = CITY_CENTROIDS.Bengaluru;
    const distance = haversineKm(blr.lat, blr.lng, 12.95144, 77.6187);
    const eta = calculateEtaMinutes(15, distance);
    expect(eta).toBeLessThanOrEqual(30);
    expect(eta).toBe(27);
  });
});

describe('Order lifecycle simulator', () => {
  const baseTime = new Date('2026-12-26T12:00:00Z');
  const atSeconds = (s: number) => new Date(baseTime.getTime() + s * 1000);

  it('exposes canonical ORDER_STATUSES and CANCELLABLE_STATUSES', () => {
    expect(ORDER_STATUSES).toEqual([
      'PLACED',
      'ACCEPTED',
      'PREPARING',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
      'CANCELLED',
    ]);
    expect(Array.from(CANCELLABLE_STATUSES).sort()).toEqual(['ACCEPTED', 'PLACED']);
  });

  it('advances deterministically at 0/20/45/90/150s offsets', () => {
    expect(computeOrderStatus(baseTime, 'PLACED', 0, atSeconds(0))).toBe('PLACED');
    expect(computeOrderStatus(baseTime, 'PLACED', 0, atSeconds(19))).toBe('PLACED');
    expect(computeOrderStatus(baseTime, 'PLACED', 0, atSeconds(20))).toBe('ACCEPTED');
    expect(computeOrderStatus(baseTime, 'PLACED', 0, atSeconds(44))).toBe('ACCEPTED');
    expect(computeOrderStatus(baseTime, 'PLACED', 0, atSeconds(45))).toBe('PREPARING');
    expect(computeOrderStatus(baseTime, 'PLACED', 0, atSeconds(89))).toBe('PREPARING');
    expect(computeOrderStatus(baseTime, 'PLACED', 0, atSeconds(90))).toBe('OUT_FOR_DELIVERY');
    expect(computeOrderStatus(baseTime, 'PLACED', 0, atSeconds(149))).toBe('OUT_FOR_DELIVERY');
    expect(computeOrderStatus(baseTime, 'PLACED', 0, atSeconds(150))).toBe('DELIVERED');
    expect(computeOrderStatus(baseTime, 'PLACED', 0, atSeconds(999))).toBe('DELIVERED');
  });

  it('supports demo statusBoostSteps and clamps at DELIVERED', () => {
    expect(computeOrderStatus(baseTime, 'PLACED', 1, atSeconds(0))).toBe('ACCEPTED');
    expect(computeOrderStatus(baseTime, 'PLACED', 2, atSeconds(0))).toBe('PREPARING');
    expect(computeOrderStatus(baseTime, 'PLACED', 3, atSeconds(0))).toBe('OUT_FOR_DELIVERY');
    expect(computeOrderStatus(baseTime, 'PLACED', 4, atSeconds(0))).toBe('DELIVERED');
    expect(computeOrderStatus(baseTime, 'PLACED', 99, atSeconds(0))).toBe('DELIVERED');
  });

  it('keeps CANCELLED and DELIVERED terminal and never regresses status', () => {
    expect(computeOrderStatus(baseTime, 'CANCELLED', 5, atSeconds(500))).toBe('CANCELLED');
    expect(computeOrderStatus(baseTime, 'DELIVERED', 0, atSeconds(0))).toBe('DELIVERED');
    expect(computeOrderStatus(baseTime, 'PREPARING', 0, atSeconds(0))).toBe('PREPARING');
  });

  it('allows cancellation only for PLACED and ACCEPTED', () => {
    expect(canCancelOrder('PLACED')).toBe(true);
    expect(canCancelOrder('ACCEPTED')).toBe(true);
    expect(canCancelOrder('PREPARING')).toBe(false);
    expect(canCancelOrder('OUT_FOR_DELIVERY')).toBe(false);
    expect(canCancelOrder('DELIVERED')).toBe(false);
    expect(canCancelOrder('CANCELLED')).toBe(false);
  });
});
