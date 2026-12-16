import { COUNTRY_WORDS, cityMatches, norm, similarity, stripArticles } from './text';
import type { GeoResult, Place } from './types';
import { haversineKm } from './distance';

export type FetchJson = (url: string) => Promise<unknown>;

/** fetch + JSON, retrying twice on rate limit / server / network errors. 400 is returned as an error at once. */
export const defaultFetchJson: FetchJson = async (url) => {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 700 * attempt));
    try {
      const r = await fetch(url);
      if (r.ok) return r.json();
      last = new Error(`HTTP ${r.status}`);
      if (r.status < 500 && r.status !== 429) break;
    } catch (e) {
      last = e;
    }
  }
  throw last;
};

/* ---------- IGN Géoplateforme (BAN): precise French street addresses ---------- */

interface IgnFeature {
  geometry: { coordinates: [number, number] };
  properties: { label: string; score: number; type: string; city?: string };
}

const STREET_RE = /^\s*\d+\s*(bis|ter|b|t)?\s*,?\s*(rue|avenue|av\.?|bd|boulevard|bld|chemin|all[ée]e|place|impasse|route|quai|cours|square|rond-point|faubourg|esplanade|passage|voie)\b/i;

/** "49 boulevard preuilly 37000 Tours" or anything with a French postcode. */
export const looksLikeFrenchAddress = (q: string) => STREET_RE.test(q) || /\b\d{5}\b/.test(q);

const ignKind = (t: string) => (t === 'housenumber' ? 'adresse' : t === 'street' ? 'rue' : t === 'municipality' ? 'commune' : 'lieu');

async function ign(q: string, fetchJson: FetchJson): Promise<Place & { score: number } | null> {
  const clean = q.replace(/\bcedex\b\s*\d*/gi, '').replace(/\b(bp|cs)\s*\d+/gi, '').replace(/^[\s,;]+|[\s,;]+$/g, '');
  const j = (await fetchJson(`https://data.geopf.fr/geocodage/search?limit=1&q=${encodeURIComponent(clean)}`)) as { features: IgnFeature[] };
  const f = j.features[0];
  if (!f) return null;
  return { label: f.properties.label, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], kind: ignKind(f.properties.type), country: 'France', source: 'IGN', score: f.properties.score };
}

/* ---------- Photon (komoot, OpenStreetMap): venues, towns, abroad, typos ---------- */

export interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: {
    osm_id?: number;
    osm_key?: string;
    osm_value?: string;
    type?: string;
    name?: string;
    housenumber?: string;
    street?: string;
    postcode?: string;
    city?: string;
    district?: string;
    county?: string;
    state?: string;
    country?: string;
  };
}

const TOWN_VALUES = new Set(['city', 'town', 'village', 'hamlet', 'municipality', 'suburb', 'borough']);
const NOISE_VALUES = new Set(['bus_stop', 'defibrillator', 'bicycle_repair_station', 'vending_machine', 'bench', 'waste_basket', 'parking', 'parking_entrance', 'charging_station', 'post_box']);

function photonPlace(f: PhotonFeature): Place {
  const p = f.properties;
  const isTown = p.osm_key === 'place' && TOWN_VALUES.has(p.osm_value ?? '');
  const isHouse = p.type === 'house' && p.housenumber;
  const country = p.country && p.country !== 'France' ? `, ${p.country}` : '';
  let label: string;
  let kind: string;
  if (isHouse) {
    label = `${p.housenumber} ${p.street ?? p.name ?? ''}, ${p.postcode ?? ''} ${p.city ?? ''}`.replace(/\s+/g, ' ').trim();
    kind = 'adresse';
  } else if (isTown) {
    label = `${p.name ?? ''}${p.postcode ? ` (${p.postcode})` : ''}`;
    kind = 'commune';
  } else if (p.osm_key === 'highway' && p.osm_value !== 'bus_stop') {
    label = `${p.name ?? ''}, ${p.city ?? ''}`;
    kind = 'rue';
  } else {
    const where = p.city ?? p.county ?? p.state;
    label = [p.name, where && where !== p.name ? where : null].filter(Boolean).join(', ');
    kind = p.osm_key === 'boundary' || p.osm_value === 'county' ? 'territoire' : 'lieu';
  }
  return { label: label + country, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], kind, country: p.country, source: 'Photon' };
}

export interface Parsed {
  /** the venue / street part, without the trailing city */
  poi: string | null;
  city: string | null;
  /** country hint typed by the user ("canada") */
  country: string | null;
  /** what we compare names against */
  target: string;
}

export function parseQuery(q: string): Parsed {
  const parts = q.split(',').map((s) => s.trim()).filter(Boolean);
  const words = norm(q).split(' ');
  const country = words.find((w) => COUNTRY_WORDS.has(w) && w !== 'france') ?? null;
  const stripCountry = (s: string) =>
    norm(s)
      .split(' ')
      .filter((w) => !COUNTRY_WORDS.has(w))
      .join(' ');
  if (parts.length >= 2) {
    const last = parts[parts.length - 1]!;
    const lastIsCountry = norm(last).split(' ').every((w) => COUNTRY_WORDS.has(w));
    const cityPart = lastIsCountry ? (parts.length >= 3 ? parts[parts.length - 2]! : null) : last;
    const poiParts = parts.slice(0, lastIsCountry ? (cityPart ? -2 : -1) : -1);
    const poi = poiParts.join(' ') || null;
    return { poi, city: cityPart, country, target: stripCountry(poi ?? cityPart ?? q) };
  }
  return { poi: null, city: null, country, target: stripCountry(q) || norm(q) };
}

export interface Scored {
  f: PhotonFeature;
  sim: number;
  cityOk: boolean;
  countryOk: boolean;
  score: number;
}

export function scoreFeature(f: PhotonFeature, parsed: Parsed): Scored {
  const p = f.properties;
  const name = p.name ?? p.street ?? '';
  const sim = Math.max(similarity(parsed.target, name), parsed.poi ? similarity(stripArticles(parsed.target), name) : 0);
  const cityOk = parsed.city ? [p.city, p.name, p.district, p.county].some((x) => x && cityMatches(parsed.city!, x)) : true;
  const countryOk = parsed.country ? similarity(parsed.country, p.country ?? '') > 0.6 || norm(p.country ?? '').includes(parsed.country) : true;
  const isTown = p.osm_key === 'place' && TOWN_VALUES.has(p.osm_value ?? '');
  let adj = 0;
  if (!parsed.poi) adj += isTown ? 0.15 : p.osm_key === 'aeroway' || p.osm_key === 'railway' || p.osm_key === 'highway' ? -0.1 : 0;
  if (NOISE_VALUES.has(p.osm_value ?? '')) adj -= 0.15;
  const score = sim + (cityOk ? 0.5 : 0) + (countryOk ? 0 : -0.5) + adj;
  return { f, sim, cityOk, countryOk, score };
}

async function photonOnly(q: string, fetchJson: FetchJson): Promise<PhotonFeature[]> {
  const j = (await fetchJson(`https://photon.komoot.io/api/?limit=8&lang=fr&q=${encodeURIComponent(q)}`)) as { features: PhotonFeature[] };
  return j.features ?? [];
}

/* ---------- Nominatim: fallback when Photon is down or rate-limits us (no typo tolerance, 1 req/s) ---------- */

interface NominatimItem {
  osm_id?: number;
  lat: string;
  lon: string;
  category?: string;
  type?: string;
  addresstype?: string;
  name?: string;
  display_name: string;
  address?: Record<string, string>;
}

let nominatimChain: Promise<unknown> = Promise.resolve();
const nominatimGap = () => {
  const next = nominatimChain.then(() => new Promise((r) => setTimeout(r, 1100)));
  nominatimChain = next;
  return next;
};

export function nominatimToFeature(n: NominatimItem): PhotonFeature {
  const a = n.address ?? {};
  const city = a['city'] ?? a['town'] ?? a['village'] ?? a['municipality'] ?? a['hamlet'];
  const isHouse = !!a['house_number'];
  const townType = ['city', 'town', 'village', 'municipality', 'hamlet'].includes(n.addresstype ?? '') ? n.addresstype : undefined;
  return {
    geometry: { coordinates: [Number(n.lon), Number(n.lat)] },
    properties: {
      ...(n.osm_id !== undefined ? { osm_id: n.osm_id } : {}),
      ...(townType ? { osm_key: 'place', osm_value: townType } : { ...(n.category ? { osm_key: n.category } : {}), ...(n.type ? { osm_value: n.type } : {}) }),
      ...(isHouse ? { type: 'house', housenumber: a['house_number']! } : {}),
      name: n.name || n.display_name.split(',')[0]!,
      ...(a['road'] ? { street: a['road'] } : {}),
      ...(a['postcode'] ? { postcode: a['postcode'] } : {}),
      ...(city ? { city } : {}),
      ...(a['county'] ? { county: a['county'] } : {}),
      ...(a['state'] ? { state: a['state'] } : {}),
      ...(a['country'] ? { country: a['country'] } : {}),
    },
  };
}

async function nominatim(q: string, fetchJson: FetchJson): Promise<PhotonFeature[]> {
  await nominatimGap();
  const j = (await fetchJson(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&addressdetails=1&accept-language=fr&q=${encodeURIComponent(q)}`)) as NominatimItem[];
  return (Array.isArray(j) ? j : []).map(nominatimToFeature);
}

/** Photon first; if it fails (outage, rate limit), Nominatim for the rest of the session. */
let photonDown = false;
async function photon(q: string, fetchJson: FetchJson): Promise<PhotonFeature[]> {
  if (!photonDown) {
    try {
      return await photonOnly(q, fetchJson);
    } catch {
      photonDown = true;
    }
  }
  return nominatim(q, fetchJson);
}
export const resetProviders = () => {
  photonDown = false;
};

function dedupe(places: Place[], around: Place, max = 5): Place[] {
  const out: Place[] = [];
  for (const p of places) {
    if (haversineKm(p, around) < 0.5 || p.label === around.label) continue;
    if (out.some((o) => haversineKm(o, p) < 0.5 || o.label === p.label)) continue;
    out.push(p);
    if (out.length >= max) break;
  }
  return out;
}

const notFound = (query: string, note: string): GeoResult => ({
  query,
  label: 'Introuvable',
  lat: NaN,
  lon: NaN,
  kind: '—',
  source: 'Photon',
  confidence: 'none',
  note,
  alternatives: [],
});

/**
 * Geocode one free-text place as typed in the sheet.
 * Strategy: IGN for French street addresses (very precise), Photon for everything else
 * (venues, towns, abroad, typos), with a city check and a "city centre" fallback.
 */
export async function geocode(query: string, fetchJson: FetchJson = defaultFetchJson): Promise<GeoResult> {
  const q = query.trim();
  if (!q) return notFound(query, 'Adresse vide');

  if (looksLikeFrenchAddress(q)) {
    const r = await ign(q, fetchJson).catch(() => null);
    if (r && r.score >= 0.7) {
      const { score: _s, ...place } = r;
      return { ...place, query, confidence: 'high', alternatives: [] };
    }
  }

  const parsed = parseQuery(q);
  const queries = [q];
  if (parsed.poi && parsed.city) queries.push(`${stripArticles(parsed.poi)} ${parsed.city}`);
  const seen = new Set<string>();
  const scored: Scored[] = [];
  for (const qq of queries) {
    const feats = await photon(qq, fetchJson);
    for (const f of feats) {
      const key = `${f.properties.osm_id ?? ''}:${f.geometry.coordinates.join(',')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      scored.push(scoreFeature(f, parsed));
    }
    if (scored.some((s) => s.cityOk && s.countryOk && s.sim >= 0.75)) break;
  }
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];

  // Venue not found in the stated city → fall back to that city's centre, flagged.
  if (parsed.poi && parsed.city && (!best || !best.cityOk)) {
    const cityRes = await geocode(parsed.city, fetchJson);
    if (cityRes.confidence !== 'none') {
      return {
        ...cityRes,
        query,
        label: `${cityRes.label} — centre`,
        kind: 'ville (centre)',
        confidence: 'low',
        note: `« ${parsed.poi} » introuvable à ${parsed.city} : centre-ville utilisé. Choisissez le lieu exact si besoin.`,
        alternatives: dedupe(scored.map((s) => photonPlace(s.f)), cityRes),
      };
    }
  }

  if (!best) {
    // last resort: IGN for French towns Photon may miss
    const r = await ign(q, fetchJson).catch(() => null);
    if (r && r.score >= 0.5) {
      const { score, ...place } = r;
      return { ...place, query, confidence: score >= 0.7 ? 'high' : 'low', alternatives: [] };
    }
    return notFound(query, 'Aucun lieu trouvé : vérifiez l’orthographe ou ajoutez la ville.');
  }

  const place = photonPlace(best.f);
  const high = best.cityOk && best.countryOk && best.sim >= 0.75;
  let note: string | undefined;
  if (!high) {
    if (!best.countryOk) note = `Pays différent de « ${parsed.country} » : à vérifier.`;
    else if (best.sim < 0.75) note = `Orthographe proche : « ${best.f.properties.name ?? place.label} ». Vérifiez que c’est le bon lieu.`;
  }
  return {
    ...place,
    query,
    confidence: high ? 'high' : 'low',
    note,
    alternatives: dedupe(scored.slice(1).map((s) => photonPlace(s.f)), place, high ? 3 : 5),
  };
}

/** Free search for the "chercher autrement" box: raw candidates, no scoring. */
export async function search(q: string, fetchJson: FetchJson = defaultFetchJson): Promise<Place[]> {
  const out: Place[] = [];
  if (looksLikeFrenchAddress(q)) {
    const r = await ign(q, fetchJson).catch(() => null);
    if (r) {
      const { score: _s, ...p } = r;
      out.push(p);
    }
  }
  const feats = await photon(q, fetchJson).catch(() => []);
  return [...out, ...feats.map(photonPlace)].slice(0, 8);
}
