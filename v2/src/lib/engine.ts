import { haversineKm, roadRoute } from './distance';
import { defaultFetchJson, geocode, type FetchJson } from './geocode';
import { addrKey } from './sheet';
import { norm } from './text';
import type { GeoResult, Place, RouteResult, Row } from './types';

export interface Cache {
  geo: Record<string, GeoResult>;
  route: Record<string, RouteResult>;
}

/** Small politeness throttle for the free public APIs. */
function throttle(fetchJson: FetchJson, gapMs: number): FetchJson {
  let last = 0;
  let chain = Promise.resolve();
  return (url) => {
    const run = chain.then(async () => {
      const wait = last + gapMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      last = Date.now();
    });
    chain = run;
    return run.then(() => fetchJson(url));
  };
}

export function createEngine(opts: { cache: Cache; pins: Record<string, GeoResult>; fetchJson?: FetchJson; gapMs?: number }) {
  const fetchJson = throttle(opts.fetchJson ?? defaultFetchJson, opts.gapMs ?? 150);
  const inflight = new Map<string, Promise<GeoResult>>();
  let calls = 0;
  let hits = 0;

  async function geo(q: string): Promise<GeoResult> {
    const k = norm(q);
    const pin = opts.pins[k];
    if (pin) return { ...pin, query: q };
    const cached = opts.cache.geo[k];
    if (cached) {
      hits++;
      return { ...cached, query: q };
    }
    let p = inflight.get(k);
    if (!p) {
      calls++;
      p = geocode(q, fetchJson).then((g) => {
        if (g.confidence !== 'none' || g.note !== undefined) opts.cache.geo[k] = g;
        return g;
      });
      inflight.set(k, p);
      p.finally(() => inflight.delete(k)).catch(() => {});
    } else hits++;
    return p;
  }

  async function route(a: Place, b: Place): Promise<RouteResult> {
    const k = `${a.lat.toFixed(5)},${a.lon.toFixed(5)};${b.lat.toFixed(5)},${b.lon.toFixed(5)}`;
    const cached = opts.cache.route[k];
    if (cached) {
      hits++;
      return cached;
    }
    calls++;
    const r = await roadRoute(a, b, fetchJson);
    opts.cache.route[k] = r;
    return r;
  }

  /** Compute F (road) and G (air) for one row. Never throws. */
  async function compute(row: Row): Promise<Row> {
    const out: Row = { ...row, error: undefined, roadNote: undefined };
    try {
      const [a, b] = await Promise.all([geo(row.from), geo(row.to)]);
      out.fromGeo = a;
      out.toGeo = b;
      out.computedFor = addrKey(row);
      if (a.confidence === 'none' || b.confidence === 'none') {
        out.roadKm = undefined;
        out.airKm = undefined;
        out.status = 'error';
        out.error = a.confidence === 'none' ? 'Départ introuvable' : 'Arrivée introuvable';
        return out;
      }
      out.airKm = haversineKm(a, b);
      const r = await route(a, b);
      out.roadKm = r.km;
      out.roadNote = r.note;
      out.status = a.confidence === 'low' || b.confidence === 'low' ? 'warn' : 'ok';
    } catch (e) {
      out.computedFor = addrKey(row);
      out.status = 'error';
      out.error = `Service indisponible (${(e as Error).message}). Réessayez dans un instant.`;
    }
    return out;
  }

  /** Pin a chosen place for an address text (applies to every row using that text). */
  function pin(query: string, place: Place, previous?: GeoResult) {
    const alts = previous ? [{ label: previous.label, lat: previous.lat, lon: previous.lon, kind: previous.kind, source: previous.source, country: previous.country }, ...previous.alternatives] : [];
    opts.pins[norm(query)] = {
      ...place,
      query,
      confidence: 'high',
      note: 'Choisi manuellement',
      alternatives: alts.filter((p) => p.label !== place.label && Number.isFinite(p.lat)),
    };
  }

  function unpin(query: string) {
    delete opts.pins[norm(query)];
  }

  return { compute, pin, unpin, stats: () => ({ calls, hits }) };
}
