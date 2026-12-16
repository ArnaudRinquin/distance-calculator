import { kmCell, norm } from './text';
import type { KmChoice, Row } from './types';

/** Sheet columns A..J, in the user's order. */
export const COLUMNS = [
  { key: 'event', letter: 'A', label: 'Évènement' },
  { key: 'people', letter: 'B', label: 'Nb pers.' },
  { key: 'hotel', letter: 'C', label: 'Nuités hôtel' },
  { key: 'from', letter: 'D', label: 'Départ' },
  { key: 'to', letter: 'E', label: 'Arrivée' },
  { key: 'F', letter: 'F', label: 'Route aller / pers.' },
  { key: 'G', letter: 'G', label: 'Aérien aller / pers.' },
  { key: 'H', letter: 'H', label: 'A/R / pers.' },
  { key: 'I', letter: 'I', label: 'A/R total' },
  { key: 'mode', letter: 'J', label: 'Mode de transport' },
] as const;

export type EditableKey = 'event' | 'people' | 'hotel' | 'from' | 'to' | 'mode';
export const EDITABLE: EditableKey[] = ['event', 'people', 'hotel', 'from', 'to', 'mode'];
/** column index (0 = A) → editable field, or null for computed F..I */
export const COL_FIELD: (EditableKey | null)[] = ['event', 'people', 'hotel', 'from', 'to', null, null, null, null, 'mode'];

export const uid = () => Math.random().toString(36).slice(2, 10);

export const emptyRow = (): Row => ({ id: uid(), event: '', people: '', hotel: '', from: '', to: '', mode: '', choice: null, status: 'idle' });

export const isEmpty = (r: Row) => !r.event && !r.people && !r.hotel && !r.from && !r.to && !r.mode;

export const isPlane = (mode: string) => /\b(avion|aerien|vol|plane|flight)\b/.test(norm(mode));

/** Which km feeds H: the user's choice, else air for planes (or when there is no road), else road. */
export function effectiveChoice(r: Row): KmChoice {
  if (r.choice) return r.choice;
  if (isPlane(r.mode)) return 'air';
  if (r.roadKm === null && r.airKm != null) return 'air';
  return 'road';
}

export function parsePeople(s: string): number | null {
  const n = Number(String(s).replace(',', '.').replace(/[^\d.]/g, ''));
  return Number.isFinite(n) && n > 0 && /\d/.test(s) ? n : null;
}

/** H = 2 × chosen one-way km; I = H × B. */
export function derived(r: Row): { H: number | null; I: number | null } {
  const c = effectiveChoice(r);
  const oneWay = c === 'road' ? r.roadKm : r.airKm;
  if (oneWay == null) return { H: null, I: null };
  const H = 2 * oneWay;
  const n = parsePeople(r.people);
  return { H, I: n == null ? null : H * n };
}

/** Key telling whether F/G are up to date for the current addresses. */
export const addrKey = (r: Row) => `${norm(r.from)}|${norm(r.to)}`;
export const isStale = (r: Row) => !!(r.from.trim() && r.to.trim()) && r.computedFor !== addrKey(r);

/* ---------- clipboard ---------- */

/** Excel puts TSV on the clipboard. Cells may be quoted when they contain tabs/newlines. */
export function parseTsv(text: string): string[][] {
  const t = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (q) {
      if (ch === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === '\t') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows;
}

const HEADER_HINTS = ['evenement', 'evenements', 'depart', 'arrivee', 'nombre de personnes', 'mode de transport principal', 'nuite hotel', 'distance routiere aller par personne'];
export const isHeaderRow = (cells: string[]) => cells.some((c) => HEADER_HINTS.includes(norm(c)));

/**
 * Decide in which column (0 = A) a pasted block starts.
 * - 2 columns pasted on A/B/C (or anywhere but D/E) → it's Départ + Arrivée → D
 * - otherwise start where the cursor is.
 */
export function pasteStartColumn(cells: string[][], focusCol: number | null): number {
  const width = Math.max(...cells.map((r) => r.length));
  if (focusCol == null) return width >= 6 ? 0 : width <= 2 ? 3 : 0;
  if (width === 2 && focusCol !== 3) return 3;
  return focusCol;
}

/**
 * Write a pasted block into rows starting at (rowIndex, startCol). Computed columns F..I
 * in the block are skipped (they will be recomputed). Returns touched row ids.
 */
export function applyPaste(rows: Row[], block: string[][], rowIndex: number, startCol: number): string[] {
  const body = block.length && isHeaderRow(block[0]!) ? block.slice(1) : block;
  const touched: string[] = [];
  body.forEach((cells, i) => {
    while (rows.length <= rowIndex + i) rows.push(emptyRow());
    const r = rows[rowIndex + i]!;
    cells.forEach((v, j) => {
      const field = COL_FIELD[startCol + j];
      if (field) r[field] = v;
    });
    if (isStale(r)) r.status = 'idle';
    touched.push(r.id);
  });
  return touched;
}

/** TSV of F..I for rows [first non-empty .. last non-empty], one line per row, French decimals. */
export function copyBlock(rows: Row[], cols: ('F' | 'G' | 'H' | 'I')[] = ['F', 'G', 'H', 'I']): { text: string; lines: number; firstRow: number } {
  const idx = rows.map((r, i) => (isEmpty(r) ? -1 : i)).filter((i) => i >= 0);
  if (!idx.length) return { text: '', lines: 0, firstRow: 0 };
  const first = idx[0]!;
  const last = idx[idx.length - 1]!;
  const lines = rows.slice(first, last + 1).map((r) => {
    const d = derived(r);
    const val = { F: r.roadKm ?? null, G: r.airKm ?? null, H: d.H, I: d.I };
    return cols.map((c) => kmCell(val[c])).join('\t');
  });
  return { text: lines.join('\r\n'), lines: lines.length, firstRow: first };
}
