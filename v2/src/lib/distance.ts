import type { RouteResult } from './types';

type LatLon = { lat: number; lon: number };

/** Great-circle ("à vol d'oiseau") distance in km. */
export function haversineKm(a: LatLon, b: LatLon): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/** OSRM snaps each point to the nearest road. Further than this = the point is off the road network. */
export const MAX_SNAP_M = 3000;

export const NO_ROAD_NOTE = 'Pas de trajet routier possible (traversée maritime ou point hors réseau routier).';

interface OsrmResponse {
  code: string;
  routes?: { distance: number; duration: number }[];
  waypoints?: { distance: number }[];
}

/**
 * Road distance with the public OSRM demo server (car profile, worldwide).
 * Never returns a fake number: if a point had to be snapped far away (e.g. Canada snapped onto a
 * European road), the result is n/a.
 */
export async function roadRoute(a: LatLon, b: LatLon, fetchJson: (u: string) => Promise<unknown>): Promise<RouteResult> {
  const url = `https://router.project-osrm.org/route/v1/driving/${a.lon.toFixed(6)},${a.lat.toFixed(6)};${b.lon.toFixed(6)},${b.lat.toFixed(6)}?overview=false`;
  let j: OsrmResponse;
  try {
    j = (await fetchJson(url)) as OsrmResponse;
  } catch (e) {
    // OSRM answers 400 with code NoRoute for impossible routes
    const msg = (e as Error).message;
    if (/HTTP 400/.test(msg)) return { km: null, minutes: null, note: NO_ROAD_NOTE };
    throw e;
  }
  const route = j.routes?.[0];
  if (j.code !== 'Ok' || !route) return { km: null, minutes: null, note: NO_ROAD_NOTE };
  if ((j.waypoints ?? []).some((w) => w.distance > MAX_SNAP_M)) return { km: null, minutes: null, note: NO_ROAD_NOTE };
  const km = route.distance / 1000;
  // a road shorter than the straight line means bad data, not a shortcut
  if (km + 0.5 < haversineKm(a, b)) return { km: null, minutes: null, note: 'Itinéraire incohérent renvoyé par le service routier.' };
  return { km, minutes: route.duration / 60 };
}
