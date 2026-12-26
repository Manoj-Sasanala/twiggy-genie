export type City =
  | 'Bengaluru'
  | 'Mumbai'
  | 'Delhi'
  | 'Hyderabad'
  | 'Pune'
  | 'Chennai';

export interface CityCentroid {
  lat: number;
  lng: number;
  defaultAddress: string;
}

/**
 * Exact arithmetic mean of (lat, lng) across the 20 restaurants per city
 * in data/twiggy_genie_v1/restaurants.json.
 */
export const CITY_CENTROIDS: Record<City, CityCentroid> = {
  Bengaluru: {
    lat: 12.968013,
    lng: 77.587095,
    defaultAddress: 'MG Road, Indiranagar, Bengaluru 560001',
  },
  Mumbai: {
    lat: 19.058968,
    lng: 72.878222,
    defaultAddress: 'Bandra Kurla Complex, Mumbai 400051',
  },
  Delhi: {
    lat: 28.622484,
    lng: 77.214566,
    defaultAddress: 'Connaught Place, New Delhi 110001',
  },
  Hyderabad: {
    lat: 17.389228,
    lng: 78.48036,
    defaultAddress: 'Banjara Hills, Hyderabad 500034',
  },
  Pune: {
    lat: 18.51159,
    lng: 73.874473,
    defaultAddress: 'Shivajinagar, Pune 411005',
  },
  Chennai: {
    lat: 13.06893,
    lng: 80.274672,
    defaultAddress: 'T. Nagar, Chennai 600017',
  },
};

const EARTH_RADIUS_KM = 6371;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Great-circle distance between two WGS-84 coordinates in kilometres.
 */
export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/**
 * Deterministic delivery travel-time estimate in minutes:
 * max(5, round(distanceKm * 2.0) + 4).
 */
export function calculateTravelMinutes(distanceKm: number): number {
  const safeDistance = Math.max(0, Number.isFinite(distanceKm) ? distanceKm : 0);
  return Math.max(5, Math.round(safeDistance * 2.0) + 4);
}

/**
 * Total ETA in minutes = dish preparation time + travel time.
 */
export function calculateEtaMinutes(prepMinutes: number, distanceKm: number): number {
  const safePrep = Math.max(0, Number.isFinite(prepMinutes) ? Math.round(prepMinutes) : 0);
  return safePrep + calculateTravelMinutes(distanceKm);
}
