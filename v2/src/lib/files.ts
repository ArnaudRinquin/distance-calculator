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

/**
 * Full file: sheet 1 = her columns A..J, original order and headers, F..I filled (numbers, km).
 * Sheet 2 = how each place was matched, for checking.
 */
export async function exportXlsx(rows: Row[]) {
  const bold = (h: string) => ({ value: h, fontWeight: 'bold' as const, wrap: true });
  const t = table(rows);
  const num = (c: string | number | null, decimals: boolean) => {
    if (typeof c === 'number') return { value: c, type: Number, ...(decimals ? { format: '0.0' } : {}) };
    if (c == null || c === '') return null;
    if (!decimals && /^\d+([.,]\d+)?$/.test(c)) return { value: Number(c.replace(',', '.')), type: Number };
    return { value: c };
  };
  const main = t.map(({ cells }) =>
    cells.slice(0, 10).map((c, i) => (i >= 5 && i <= 8 ? num(c as number | null, true) : i === 1 || i === 2 ? num(c as string, false) : c ? { value: String(c) } : null)),
  );
  const check = t.map(({ cells }) => [cells[0], cells[4], cells[10], cells[11], cells[12], cells[13]].map((c) => (c ? { value: String(c) } : null)));
  await writeXlsxFile(
    [
      { sheet: 'Déplacements', data: [HEAD.slice(0, 10).map(bold), ...main], columns: [28, 12, 10, 34, 34, 16, 16, 16, 16, 20].map((width) => ({ width })), stickyRowsCount: 1 },
      { sheet: 'Vérification des lieux', data: [['Evènement', 'Arrivée saisie', 'Km retenus pour l’aller-retour', 'Départ trouvé', 'Arrivée trouvée', 'À vérifier'].map(bold), ...check], columns: [28, 34, 14, 40, 40, 60].map((width) => ({ width })), stickyRowsCount: 1 },
    ] as never,
  ).toFile(`deplacements-avec-distances-${stamp()}.xlsx`);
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
