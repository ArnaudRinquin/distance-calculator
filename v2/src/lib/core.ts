import { PLACES, type Place } from './gazetteer';

export type Precision = 'adresse' | 'rue' | 'code postal' | 'commune' | 'aucune';
export type GeoStatus = 'ok' | 'ambiguous' | 'notfound';

export interface GeoResult {
  query: string;
  label: string;
  lat: number;
  lon: number;
  precision: Precision;
  score: number; // 0..1
  status: GeoStatus;
  note?: string;
  alternatives: { label: string; lat: number; lon: number }[];
}

export type PairStatus = 'idle' | 'running' | 'ok' | 'warn' | 'error';

export interface Pair {
  id: string;
  name: string; // person / row label
  from: string;
  to: string;
  fromGeo?: GeoResult | undefined;
  toGeo?: GeoResult | undefined;
  roadKm?: number | undefined;
  roadMin?: number | undefined;
  airKm?: number | undefined;
  status: PairStatus;
  createdAt: number;
}

export type Provider = 'mock' | 'live';

/* ---------- utils ---------- */

export const uid = () => Math.random().toString(36).slice(2, 10);

export const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’']/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

export function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

const fmt1 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmt0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
export const km = (n: number | undefined) => (n == null ? '—' : fmt1.format(n));
export const kmRound = (n: number | undefined) => (n == null ? '—' : fmt0.format(n));
export const minutes = (n: number | undefined) => {
  if (n == null) return '—';
  const h = Math.floor(n / 60);
  const m = Math.round(n % 60);
  return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ---------- MOCK provider ---------- */

const placeLabel = (p: Place) => `${p.name} ${p.cp}`;

async function mockGeocode(query: string): Promise<GeoResult> {
  await sleep(60 + hash(query) * 220);
  const raw = query.trim();
  const base: Omit<GeoResult, 'label' | 'lat' | 'lon' | 'precision' | 'score' | 'status'> = { query: raw, alternatives: [] };
  const cedex = /\bcedex\b/i.test(raw);
  const cleaned = raw.replace(/\bcedex\b\s*\d*/gi, '').replace(/\b(bp|cs)\s*\d+/gi, '');
  const cpMatch = cleaned.match(/\b(\d{5})\b/);
  const n = norm(cleaned);
  const hasStreet = /\d+\s*(bis|ter)?\s*,?\s*(rue|avenue|av|bd|boulevard|chemin|allee|place|impasse|route|quai|za|zi|zone|parc|lieu)/i.test(norm(raw)) ||
    /^(rue|avenue|boulevard|chemin|allee|place|impasse|route|quai|za|zi|zone|parc)\b/.test(n);

  let candidates: Place[] = [];
  // city name match (longest name first)
  const byName = [...PLACES]
    .sort((a, b) => b.name.length - a.name.length)
    .filter((p) => (' ' + n + ' ').includes(' ' + norm(p.name) + ' '));
  if (cpMatch) {
    const cp = cpMatch[1];
    const byCp = PLACES.filter((p) => p.cp === cp);
    const both = byCp.filter((p) => byName.includes(p));
    candidates = both.length ? both : byCp.length ? byCp : byName;
  } else {
    candidates = byName;
    // "saint cyr" alone → ambiguous across homonyms
    if (!candidates.length) {
      const words = n.split(' ').filter((w) => w.length > 2);
      candidates = PLACES.filter((p) => words.length && words.every((w) => norm(p.name).includes(w)));
    }
  }
  // keep only distinct names (prefer longest-name exact match when names contain each other)
  if (byName.length > 1 && candidates.length > 1) {
    const longest = byName[0]!;
    if (candidates.includes(longest)) candidates = [longest, ...candidates.filter((c) => c !== longest && norm(c.name) !== norm(longest.name))];
  }

  if (!candidates.length) {
    return { ...base, label: 'Aucun résultat', lat: 0, lon: 0, precision: 'aucune', score: 0, status: 'notfound', note: 'Adresse introuvable' };
  }
  const best = candidates[0]!;
  let lat = best.lat;
  let lon = best.lon;
  let precision: Precision = cpMatch && !byName.length ? 'code postal' : 'commune';
  let label = placeLabel(best);
  let score = precision === 'code postal' ? 0.62 : 0.78;
  if (hasStreet) {
    // deterministic offset (≤ ~2 km) so street addresses land somewhere plausible
    lat += (hash(raw + 'a') - 0.5) * 0.03;
    lon += (hash(raw + 'b') - 0.5) * 0.04;
    precision = 'adresse';
    score = 0.91 + hash(raw) * 0.08;
    const street = cleaned.split(',')[0]?.trim() ?? '';
    label = `${street.replace(/\s+/g, ' ')}, ${best.cp} ${best.name}`;
  }
  const ambiguous = candidates.length > 1;
  const notes: string[] = [];
  if (cedex) notes.push('CEDEX retiré : adresse postale, pas géographique');
  if (ambiguous) notes.push(`${candidates.length} communes possibles`);
  if (precision === 'code postal') notes.push('Centre de la commune principale du code postal');
  return {
    ...base,
    label,
    lat,
    lon,
    precision,
    score: ambiguous ? Math.min(score, 0.55) : cedex ? Math.min(score, 0.7) : score,
    status: ambiguous ? 'ambiguous' : 'ok',
    ...(notes.length ? { note: notes.join(' · ') } : {}),
    alternatives: candidates.slice(1).map((p) => ({ label: placeLabel(p), lat: p.lat, lon: p.lon })),
  };
}

async function mockRoute(a: GeoResult, b: GeoResult): Promise<{ km: number; min: number }> {
  await sleep(40 + hash(a.label + b.label) * 160);
  const air = haversineKm(a, b);
  if (air < 0.05) return { km: 0, min: 0 };
  const detour = 1.18 + hash(a.label + '|' + b.label) * 0.22; // typical road/air ratio 1.2–1.4
  const roadKm = air * detour + 0.8;
  const speed = roadKm < 15 ? 38 : roadKm < 60 ? 62 : 92; // km/h
  return { km: roadKm, min: (roadKm / speed) * 60 + 4 };
}

/* ---------- LIVE provider (free APIs, no key) ---------- */
// Géoplateforme (IGN) geocoder = successor of api-adresse.data.gouv.fr, same BAN data/format.
// OSRM public demo server: fine for a demo, NOT for production (fair-use, no SLA).

async function liveGeocode(query: string): Promise<GeoResult> {
  const cleaned = query.replace(/\bcedex\b\s*\d*/gi, '').replace(/\b(bp|cs)\s*\d+/gi, '').replace(/^[\s,;]+|[\s,;]+$/g, '');
  const url = `https://data.geopf.fr/geocodage/search?limit=3&q=${encodeURIComponent(cleaned)}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error('Géocodeur indisponible');
  const j = (await r.json()) as { features: { geometry: { coordinates: [number, number] }; properties: { label: string; score: number; type: string; city: string } }[] };
  const f = j.features[0];
  if (!f) return { query, label: 'Aucun résultat', lat: 0, lon: 0, precision: 'aucune', score: 0, status: 'notfound', alternatives: [] };
  const t = f.properties.type;
  const precision: Precision = t === 'housenumber' ? 'adresse' : t === 'street' ? 'rue' : 'commune';
  // homonyms: other towns scoring almost as well (e.g. "Saint-Cyr")
  const alts = j.features.slice(1).filter((x) => x.properties.city !== f.properties.city && x.properties.score > f.properties.score - 0.05);
  return {
    query,
    label: f.properties.label,
    lon: f.geometry.coordinates[0],
    lat: f.geometry.coordinates[1],
    precision,
    score: f.properties.score,
    status: f.properties.score < 0.6 || alts.length ? 'ambiguous' : 'ok',
    ...(/\bcedex\b/i.test(query) ? { note: 'CEDEX retiré : adresse postale, pas géographique' } : f.properties.score < 0.6 ? { note: 'Correspondance faible' } : {}),
    alternatives: alts.map((x) => ({ label: x.properties.label, lon: x.geometry.coordinates[0], lat: x.geometry.coordinates[1] })),
  };
}

async function liveRoute(a: GeoResult, b: GeoResult): Promise<{ km: number; min: number }> {
  const url = `https://router.project-osrm.org/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=false`;
  const r = await fetch(url);
  if (!r.ok) throw new Error('Routeur indisponible');
  const j = (await r.json()) as { routes: { distance: number; duration: number }[] };
  const route = j.routes[0];
  if (!route) throw new Error('Pas d’itinéraire');
  return { km: route.distance / 1000, min: route.duration / 60 };
}

/* ---------- engine with dedupe cache ---------- */

export interface EngineStats {
  geocodeCalls: number;
  routeCalls: number;
  cacheHits: number;
}

export function createEngine(getProvider: () => Provider = () => 'mock') {
  const geoCache = new Map<string, Promise<GeoResult>>();
  const routeCache = new Map<string, Promise<{ km: number; min: number }>>();
  const stats: EngineStats = { geocodeCalls: 0, routeCalls: 0, cacheHits: 0 };

  function geocode(q: string) {
    const key = getProvider() + ':' + norm(q);
    const hit = geoCache.get(key);
    if (hit) {
      stats.cacheHits++;
      return hit;
    }
    stats.geocodeCalls++;
    const p = (getProvider() === 'live' ? liveGeocode(q) : mockGeocode(q)).catch((e: Error) => {
      geoCache.delete(key);
      throw e;
    });
    geoCache.set(key, p);
    return p;
  }

  function route(a: GeoResult, b: GeoResult) {
    const key = `${getProvider()}:${a.lat.toFixed(5)},${a.lon.toFixed(5)};${b.lat.toFixed(5)},${b.lon.toFixed(5)}`;
    const hit = routeCache.get(key);
    if (hit) {
      stats.cacheHits++;
      return hit;
    }
    stats.routeCalls++;
    const p = (getProvider() === 'live' ? liveRoute(a, b) : mockRoute(a, b)).catch((e: Error) => {
      routeCache.delete(key);
      throw e;
    });
    routeCache.set(key, p);
    return p;
  }

  async function compute(pair: Pair): Promise<Pair> {
    const out: Pair = { ...pair };
    if (!pair.from.trim() || !pair.to.trim()) return { ...out, status: 'idle' };
    try {
      const [fromGeo, toGeo] = await Promise.all([pair.fromGeo?.query === pair.from ? pair.fromGeo : geocode(pair.from), pair.toGeo?.query === pair.to ? pair.toGeo : geocode(pair.to)]);
      out.fromGeo = fromGeo;
      out.toGeo = toGeo;
      if (fromGeo.status === 'notfound' || toGeo.status === 'notfound') {
        return { ...out, roadKm: undefined, roadMin: undefined, airKm: undefined, status: 'error' };
      }
      out.airKm = haversineKm(fromGeo, toGeo);
      const r = await route(fromGeo, toGeo);
      out.roadKm = r.km;
      out.roadMin = r.min;
      out.status = fromGeo.status === 'ambiguous' || toGeo.status === 'ambiguous' || fromGeo.note || toGeo.note ? 'warn' : 'ok';
    } catch {
      out.status = 'error';
      out.roadKm = out.roadMin = out.airKm = undefined;
    }
    return out;
  }

  /** Re-pick an alternative match for one side, then recompute distances. */
  async function pick(pair: Pair, side: 'from' | 'to', alt: { label: string; lat: number; lon: number }): Promise<Pair> {
    const g = side === 'from' ? pair.fromGeo : pair.toGeo;
    if (!g) return pair;
    const prev = { label: g.label, lat: g.lat, lon: g.lon };
    const chosen: GeoResult = {
      ...g,
      ...alt,
      status: 'ok',
      score: 1,
      note: 'Choisi manuellement',
      alternatives: [prev, ...g.alternatives.filter((a) => a.label !== alt.label)],
    };
    return compute({ ...pair, [side === 'from' ? 'fromGeo' : 'toGeo']: chosen });
  }

  async function computeAll(pairs: Pair[], onEach: (p: Pair, i: number) => void, concurrency = 4) {
    let i = 0;
    const worker = async () => {
      while (i < pairs.length) {
        const idx = i++;
        const p = await compute(pairs[idx]!);
        onEach(p, idx);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, pairs.length) }, worker));
  }

  return { geocode, route, compute, computeAll, pick, stats };
}

/* ---------- totals ---------- */

export function totals(pairs: Pair[]) {
  const done = pairs.filter((p) => p.roadKm != null);
  const road = done.reduce((s, p) => s + (p.roadKm ?? 0), 0);
  const air = done.reduce((s, p) => s + (p.airKm ?? 0), 0);
  return {
    count: pairs.length,
    done: done.length,
    road,
    air,
    roadAvg: done.length ? road / done.length : 0,
    airAvg: done.length ? air / done.length : 0,
    warn: pairs.filter((p) => p.status === 'warn').length,
    error: pairs.filter((p) => p.status === 'error').length,
  };
}

export const confidence = (g?: GeoResult) => (!g ? '' : g.status === 'notfound' ? 'introuvable' : g.status === 'ambiguous' ? 'à vérifier' : g.note ? 'à vérifier' : 'ok');
