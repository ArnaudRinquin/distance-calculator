// Hits the real free APIs (Photon, IGN, OSRM). Run with: LIVE=1 pnpm test
import { describe, expect, it } from 'vitest';
import { createEngine } from '../src/lib/engine';
import { applyPaste, derived } from '../src/lib/sheet';
import { parseTsv } from '../src/lib/sheet';
import { SAMPLE_TSV } from '../src/lib/sample';
import type { Row } from '../src/lib/types';

describe.runIf(process.env.LIVE)('real APIs on the real sample rows', () => {
  it('computes F/G for every sample row', async () => {
    const rows: Row[] = [];
    applyPaste(rows, parseTsv(SAMPLE_TSV), 0, 0);
    const engine = createEngine({ cache: { geo: {}, route: {} }, pins: {}, gapMs: 300 });
    const out: Row[] = [];
    for (const r of rows) out.push(await engine.compute(r));
    const byTo = Object.fromEntries(out.map((r) => [r.to, r]));
    for (const r of out) console.log(r.to.padEnd(30), '→', r.toGeo?.label, '|', r.toGeo?.confidence, '| F', r.roadKm?.toFixed(1), '| G', r.airKm?.toFixed(1), '|', r.toGeo?.note ?? '', r.roadNote ?? '', r.error ?? '', '| H', derived(r).H?.toFixed(1));
    expect(byTo['Lyon']!.roadKm).toBeGreaterThan(400);
    expect(byTo['Lyon']!.airKm).toBeGreaterThan(330);
    expect(byTo['Joué les Tours']!.airKm).toBeLessThan(10);
    expect(byTo['FRAC, Orléans']!.toGeo!.label).toMatch(/Orl[ée]ans/);
    expect(byTo['Academie du Climat, Paris']!.toGeo!.label).toMatch(/Paris/);
    const canada = byTo['Ruan nouranda canada']!;
    expect(canada.toGeo!.label).toMatch(/Rouyn-Noranda/);
    expect(canada.roadKm).toBeNull();
    expect(canada.airKm).toBeGreaterThan(5000);
    expect(canada.toGeo!.confidence).toBe('low');
    expect(out[0]!.fromGeo!.source).toBe('IGN');
  }, 120_000);
});
