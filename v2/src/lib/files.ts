import writeXlsxFile from 'write-excel-file/browser';
import { derived, effectiveChoice, isEmpty } from './sheet';
import { kmCell } from './text';
import type { AppState, Row } from './types';

const HEAD = [
  'Evènement',
  'Nombre de personnes',
  'Nuité hotel',
  'Départ',
  'Arrivée',
  'Distance routière aller par personne',
  'Distance aérienne aller par personne',
  'Distance aller/retour par personne',
  'Distance aller/retour total',
  'Mode de transport principal',
  'Km retenus pour H/I',
  'Départ trouvé',
  'Arrivée trouvée',
  'À vérifier',
];

const r1 = (n: number | null | undefined) => (n == null ? null : Math.round(n * 10) / 10);

function warnings(r: Row): string {
  return [r.error, r.fromGeo?.confidence === 'low' ? `Départ : ${r.fromGeo.note ?? 'correspondance approximative'}` : '', r.toGeo?.confidence === 'low' ? `Arrivée : ${r.toGeo.note ?? 'correspondance approximative'}` : '', r.roadNote]
    .filter(Boolean)
    .join(' · ');
}

function table(rows: Row[]) {
  return rows
    .filter((r) => !isEmpty(r))
    .map((r) => {
      const d = derived(r);
      return {
        r,
        cells: [r.event, r.people, r.hotel, r.from, r.to, r1(r.roadKm), r1(r.airKm), r1(d.H), r1(d.I), r.mode, effectiveChoice(r) === 'road' ? 'route' : 'aérien', r.fromGeo?.label ?? '', r.toGeo?.label ?? '', warnings(r)] as const,
      };
    });
}

const stamp = () => new Date().toISOString().slice(0, 10);

export function download(name: string, content: BlobPart, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

const csvCell = (s: string) => (/[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export function toCsv(rows: Row[]): string {
  const lines = [HEAD.join(';')];
  for (const { cells } of table(rows)) lines.push(cells.map((c) => csvCell(typeof c === 'number' ? kmCell(c) : c == null ? '' : String(c))).join(';'));
  return '﻿' + lines.join('\r\n');
}

export const exportCsv = (rows: Row[]) => download(`distances-${stamp()}.csv`, toCsv(rows), 'text/csv;charset=utf-8');

export async function exportXlsx(rows: Row[]) {
  const header = HEAD.map((h) => ({ value: h, fontWeight: 'bold' as const, wrap: true }));
  const body = table(rows).map(({ cells }) =>
    cells.map((c, i) => {
      if (typeof c === 'number') return { value: c, type: Number, format: '0.0' };
      if (c == null) return null;
      if (i === 1 && /^\d+$/.test(c)) return { value: Number(c), type: Number };
      return { value: c };
    }),
  );
  await writeXlsxFile([header, ...body] as never, {
    columns: [28, 10, 10, 34, 34, 14, 14, 14, 14, 18, 12, 38, 38, 50].map((width) => ({ width })),
    stickyRowsCount: 1,
  }).toFile(`distances-${stamp()}.xlsx`);
}

/* ---------- persistence ---------- */

const KEY = 'distances:v2:state';
const CACHE_KEY = 'distances:v2:cache';

export function loadState(): AppState | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as AppState;
    return s.v === 2 && Array.isArray(s.rows) ? s : null;
  } catch {
    return null;
  }
}

export function saveState(s: AppState) {
  const clean: AppState = { ...s, rows: s.rows.map((r) => (r.status === 'running' ? { ...r, status: 'idle' } : r)) };
  localStorage.setItem(KEY, JSON.stringify(clean));
}

export function loadCache<T>(fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as T) ?? fallback;
  } catch {
    return fallback;
  }
}
export const saveCache = (c: unknown) => localStorage.setItem(CACHE_KEY, JSON.stringify(c));

export const exportJson = (s: AppState) => download(`distances-sauvegarde-${stamp()}.json`, JSON.stringify(s, null, 2), 'application/json');

export async function importJson(file: File): Promise<AppState> {
  const s = JSON.parse(await file.text()) as AppState;
  if (s.v !== 2 || !Array.isArray(s.rows)) throw new Error('Ce fichier n’est pas une sauvegarde de cet outil.');
  return { v: 2, rows: s.rows, pins: s.pins ?? {} };
}

export function pickFile(accept: string): Promise<File | null> {
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = accept;
    i.onchange = () => res(i.files?.[0] ?? null);
    i.click();
  });
}
