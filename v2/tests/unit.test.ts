import { describe, expect, it } from 'vitest';
import { roadRoute } from '../src/lib/distance';
import { geocode, parseQuery, scoreFeature, type PhotonFeature } from '../src/lib/geocode';
import { applyPaste, copyBlock, derived, effectiveChoice, emptyRow, parseTsv, pasteStartColumn } from '../src/lib/sheet';
import { SAMPLE_TSV } from '../src/lib/sample';
import { cityMatches, kmCell, similarity } from '../src/lib/text';
import type { Row } from '../src/lib/types';

const feat = (name: string, lon: number, lat: number, p: Partial<PhotonFeature['properties']> = {}): PhotonFeature => ({
  geometry: { coordinates: [lon, lat] },
  properties: { name, osm_key: 'place', osm_value: 'city', country: 'France', ...p },
});

describe('text', () => {
  it('tolerates typos', () => {
    expect(similarity('ruan nouranda', 'Rouyn-Noranda')).toBeGreaterThan(0.4);
    expect(similarity('Joué les Tours', 'Joué-lès-Tours')).toBe(1);
  });
  it('matches cities loosely', () => {
    expect(cityMatches('Saint-Ouen', 'Saint-Ouen-sur-Seine')).toBe(true);
    expect(cityMatches('Nantes', 'Le Loroux-Bottereau')).toBe(false);
  });
  it('formats km for Excel FR without thousands separator', () => {
    expect(kmCell(1234.56)).toBe('1234,6');
    expect(kmCell(null)).toBe('');
  });
});

describe('parseQuery', () => {
  it('splits venue and city', () => {
    expect(parseQuery('Palais des Congrès, Nantes')).toMatchObject({ poi: 'Palais des Congrès', city: 'Nantes' });
  });
  it('detects a trailing country without comma', () => {
    expect(parseQuery('Ruan nouranda canada')).toMatchObject({ poi: null, country: 'canada', target: 'ruan nouranda' });
  });
});

describe('scoreFeature', () => {
  it('prefers the town over the airport for a town query', () => {
    const p = parseQuery('Ruan nouranda canada');
    const airport = scoreFeature(feat('Rouyn-Noranda Airport', -78.8, 48.2, { osm_key: 'aeroway', osm_value: 'aerodrome', country: 'Canada' }), p);
    const town = scoreFeature(feat('Rouyn-Noranda', -79, 48.24, { country: 'Canada' }), p);
    expect(town.score).toBeGreaterThan(airport.score);
  });
  it('penalises a venue in another city', () => {
    const p = parseQuery('Palais des Congrès, Nantes');
    const s = scoreFeature(feat('Palais des congrès', -1.34, 47.23, { osm_key: 'amenity', osm_value: 'community_centre', city: 'Le Loroux-Bottereau' }), p);
    expect(s.cityOk).toBe(false);
  });
});

describe('geocode (fake APIs)', () => {
  const fakeFetch = (routes: Record<string, unknown>) => async (url: string) => {
    for (const [k, v] of Object.entries(routes)) if (url.includes(k)) return v;
    return { features: [] };
  };
  it('falls back to the city centre, flagged, when the venue is not in that city', async () => {
    const f = fakeFetch({
      'q=Palais': { features: [feat('Palais des congrès', -1.34, 47.23, { osm_key: 'amenity', osm_value: 'community_centre', city: 'Le Loroux-Bottereau' })] },
      'q=Nantes': { features: [feat('Nantes', -1.55, 47.21)] },
    });
    const g = await geocode('Palais des Congrès, Nantes', f);
    expect(g.label).toMatch(/Nantes — centre/);
    expect(g.confidence).toBe('low');
    expect(g.alternatives[0]?.label).toMatch(/Loroux/);
  });
  it('uses IGN for French street addresses', async () => {
    const f = fakeFetch({ 'data.geopf.fr': { features: [{ geometry: { coordinates: [0.687, 47.386] }, properties: { label: '49 Boulevard Preuilly 37000 Tours', score: 0.97, type: 'housenumber' } }] } });
    const g = await geocode('49 boulevard preuilly 37000 Tours', f);
    expect(g).toMatchObject({ source: 'IGN', confidence: 'high', kind: 'adresse' });
  });
  it('reports not found', async () => {
    const g = await geocode('zzzz qqqq', fakeFetch({}));
    expect(g.confidence).toBe('none');
  });
});

describe('roadRoute', () => {
  const tours = { lat: 47.386, lon: 0.687 };
  it('returns n/a when OSRM snaps a point far away (ocean)', async () => {
    const r = await roadRoute(tours, { lat: 48.24, lon: -79.02 }, async () => ({ code: 'Ok', routes: [{ distance: 1_521_990, duration: 60000 }], waypoints: [{ distance: 4 }, { distance: 4_915_987 }] }));
    expect(r.km).toBeNull();
    expect(r.note).toMatch(/Pas de trajet routier/);
  });
  it('returns km otherwise', async () => {
    const r = await roadRoute(tours, { lat: 45.76, lon: 4.83 }, async () => ({ code: 'Ok', routes: [{ distance: 490_100, duration: 16000 }], waypoints: [{ distance: 4 }, { distance: 75 }] }));
    expect(r.km).toBeCloseTo(490.1);
  });
});

describe('sheet', () => {
  it('pastes whole A–J rows, skipping header and computed F–I', () => {
    const rows: Row[] = [];
    applyPaste(rows, parseTsv(SAMPLE_TSV), 0, 0);
    expect(rows).toHaveLength(7);
    expect(rows[6]).toMatchObject({ to: 'Ruan nouranda canada', mode: 'Avion', people: '2' });
  });
  it('maps a 2-column paste to Départ/Arrivée', () => {
    expect(pasteStartColumn([['a', 'b']], 0)).toBe(3);
    expect(pasteStartColumn([['a', 'b']], null)).toBe(3);
    expect(pasteStartColumn(parseTsv(SAMPLE_TSV), null)).toBe(0);
  });
  it('keeps quoted multi-line cells together', () => {
    expect(parseTsv('"a\nb"\tc\nd\te')).toEqual([['a\nb', 'c'], ['d', 'e']]);
  });
  it('derives H and I from the chosen km', () => {
    const r: Row = { ...emptyRow(), people: '3', mode: 'Train', roadKm: 100, airKm: 80 };
    expect(effectiveChoice(r)).toBe('road');
    expect(derived(r)).toEqual({ H: 200, I: 600 });
    expect(effectiveChoice({ ...r, mode: 'Avion' })).toBe('air');
    expect(effectiveChoice({ ...r, roadKm: null })).toBe('air');
    expect(derived({ ...r, choice: 'air' })).toEqual({ H: 160, I: 480 });
  });
  it('copies F..I aligned row for row', () => {
    const rows: Row[] = [
      { ...emptyRow(), from: 'a', to: 'b', people: '2', roadKm: 10.04, airKm: 8 },
      { ...emptyRow(), from: 'a', to: 'c', roadKm: null, airKm: 5000, mode: 'avion' },
      emptyRow(),
    ];
    const c = copyBlock(rows);
    expect(c.lines).toBe(2);
    expect(c.text).toBe('10,0\t8,0\t20,1\t40,2\r\n\t5000,0\t10000,0\t');
  });
});
