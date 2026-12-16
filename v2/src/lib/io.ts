import writeXlsxFile from 'write-excel-file/browser';
import { uid, type Pair, type Provider } from './core';

/* ---------- parsing (paste from Excel / CSV file) ---------- */

export function detectSep(text: string): string {
  const line = text.split(/\r?\n/).find((l) => l.trim()) ?? '';
  if (line.includes('\t')) return '\t';
  // Excel paste = tabs; French CSV = ";"; else ","
  return line.includes(';') ? ';' : ',';
}

export function parseTable(text: string): string[][] {
  const sep = detectSep(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  const t = text.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (q) {
      if (ch === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c)) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some((c) => c)) rows.push(row);
  return rows;
}

const HEADER_WORDS = new Set(
  ['depart', 'origine', 'from', 'start', 'domicile', 'adresse domicile', 'adresse', 'arrivee', 'destination', 'to', 'end', 'site', 'site de travail', 'lieu de travail', 'travail', 'nom', 'name', 'prenom', 'collaborateur', 'salarie', 'agent', 'personne', 'adresse depart', 'adresse arrivee'],
);
const normCell = (c: string) => c.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Header only if a whole cell is a known column name (so "Tours" or "Tom B." never count). */
export function looksLikeHeader(row: string[]) {
  return row.some((c) => HEADER_WORDS.has(normCell(c))) && !row.some((c) => /\d{5}/.test(c));
}

/** Excel paste: tabs + newlines only (addresses contain commas). */
export function parseTsv(text: string): string[][] {
  return text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.split('\t').map((c) => c.trim()))
    .filter((r) => r.some((c) => c));
}

/** Rows → pairs. 2 cols: from,to · 3+ cols: name,from,to. */
export function rowsToPairs(rows: string[][], map?: { name?: number; from: number; to: number }): Pair[] {
  const body = rows.length && looksLikeHeader(rows[0]!) ? rows.slice(1) : rows;
  return body
    .map((r) => {
      const m = map ?? (r.length >= 3 ? { name: 0, from: 1, to: 2 } : { from: 0, to: 1 });
      return {
        id: uid(),
        name: m.name != null ? (r[m.name] ?? '') : '',
        from: r[m.from] ?? '',
        to: r[m.to] ?? '',
        status: 'idle' as const,
        createdAt: Date.now(),
      };
    })
    .filter((p) => p.from || p.to);
}

/* ---------- export ---------- */

const n1 = (v: number | undefined) => (v == null ? '' : v.toFixed(1).replace('.', ','));
const csvCell = (s: string) => (/[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

const HEAD = ['Nom', 'Départ', 'Arrivée', 'Distance route (km)', 'Durée route (min)', 'Vol d’oiseau (km)', 'Départ trouvé', 'Précision départ', 'Arrivée trouvée', 'Précision arrivée', 'Statut'];

const statusFr = (p: Pair) => ({ ok: 'OK', warn: 'À vérifier', error: 'Erreur', idle: 'Non calculé', running: 'En cours' })[p.status];

export function toCsv(pairs: Pair[]): string {
  const lines = [HEAD.join(';')];
  for (const p of pairs) {
    lines.push(
      [p.name, p.from, p.to, n1(p.roadKm), p.roadMin == null ? '' : String(Math.round(p.roadMin)), n1(p.airKm), p.fromGeo?.label ?? '', p.fromGeo?.precision ?? '', p.toGeo?.label ?? '', p.toGeo?.precision ?? '', statusFr(p)]
        .map((c) => csvCell(String(c)))
        .join(';'),
    );
  }
  return '﻿' + lines.join('\r\n');
}

export function download(name: string, content: BlobPart, type: string) {
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const stamp = () => new Date().toISOString().slice(0, 10);

export function exportCsv(pairs: Pair[], base = 'distances') {
  download(`${base}-${stamp()}.csv`, toCsv(pairs), 'text/csv;charset=utf-8');
}

export async function exportXlsx(pairs: Pair[], base = 'distances') {
  const bold = { fontWeight: 'bold' as const };
  const header = HEAD.map((h) => ({ value: h, ...bold }));
  const rows = pairs.map((p) => [
    { value: p.name },
    { value: p.from },
    { value: p.to },
    p.roadKm == null ? null : { value: Math.round(p.roadKm * 10) / 10, type: Number, format: '0.0' },
    p.roadMin == null ? null : { value: Math.round(p.roadMin), type: Number },
    p.airKm == null ? null : { value: Math.round(p.airKm * 10) / 10, type: Number, format: '0.0' },
    { value: p.fromGeo?.label ?? '' },
    { value: p.fromGeo?.precision ?? '' },
    { value: p.toGeo?.label ?? '' },
    { value: p.toGeo?.precision ?? '' },
    { value: statusFr(p) },
  ]);
  const done = pairs.filter((p) => p.roadKm != null);
  const sum = (f: (p: Pair) => number | undefined) => Math.round(done.reduce((s, p) => s + (f(p) ?? 0), 0) * 10) / 10;
  const total = [{ value: 'TOTAL', ...bold }, null, null, { value: sum((p) => p.roadKm), type: Number, format: '0.0', ...bold }, null, { value: sum((p) => p.airKm), type: Number, format: '0.0', ...bold }, null, null, null, null, null];
  await writeXlsxFile([header, ...rows, total] as never, {
    columns: [{ width: 18 }, { width: 38 }, { width: 38 }, { width: 12 }, { width: 10 }, { width: 12 }, { width: 38 }, { width: 12 }, { width: 38 }, { width: 12 }, { width: 12 }],
    stickyRowsCount: 1,
  }).toFile(`${base}-${stamp()}.xlsx`);
}

/* ---------- persistence ---------- */

export interface Saved<T = unknown> {
  v: 1;
  pairs: Pair[];
  provider: Provider;
  extra?: T;
  savedAt: number;
}

export function createStore<T = unknown>(key: string) {
  const k = `distance-v2:${key}`;
  return {
    load(): Saved<T> | null {
      try {
        const raw = localStorage.getItem(k);
        return raw ? (JSON.parse(raw) as Saved<T>) : null;
      } catch {
        return null;
      }
    },
    save(pairs: Pair[], provider: Provider, extra?: T) {
      const data: Saved<T> = { v: 1, pairs: pairs.map((p) => ({ ...p, status: p.status === 'running' ? 'idle' : p.status })), provider, savedAt: Date.now(), ...(extra !== undefined ? { extra } : {}) };
      localStorage.setItem(k, JSON.stringify(data));
      return data.savedAt;
    },
    clear() {
      localStorage.removeItem(k);
    },
    exportJson(pairs: Pair[], provider: Provider, extra?: T) {
      download(`distances-sauvegarde-${stamp()}.json`, JSON.stringify({ v: 1, pairs, provider, extra, savedAt: Date.now() }, null, 2), 'application/json');
    },
    async importJson(file: File): Promise<Saved<T>> {
      const data = JSON.parse(await file.text()) as Saved<T>;
      if (data.v !== 1 || !Array.isArray(data.pairs)) throw new Error('Fichier de sauvegarde invalide');
      return data;
    },
  };
}

export const savedAgo = (t: number) => {
  const s = Math.round((Date.now() - t) / 1000);
  return s < 5 ? 'à l’instant' : s < 60 ? `il y a ${s} s` : `il y a ${Math.round(s / 60)} min`;
};

export function pickFile(accept: string): Promise<File | null> {
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = accept;
    i.onchange = () => res(i.files?.[0] ?? null);
    i.click();
  });
}
