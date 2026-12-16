import { createEngine, type Cache } from '../lib/engine';
import { exportCsv, exportJson, exportXlsx, importJson, loadCache, loadState, pickFile, saveCache, saveState } from '../lib/files';
import { search } from '../lib/geocode';
import { SAMPLE_TSV } from '../lib/sample';
import { applyPaste, copyBlock, derived, effectiveChoice, emptyRow, isEmpty, isPlane, isStale, parseTsv, pasteStartColumn, type EditableKey } from '../lib/sheet';
import { fmtKm, norm } from '../lib/text';
import type { AppState, GeoResult, Place, Row } from '../lib/types';

/* ---------- state ---------- */

const MIN_BLANK = 3;
let state: AppState = loadState() ?? { v: 2, rows: [], pins: {} };
const cache: Cache = loadCache<Cache>({ geo: {}, route: {} });
const engine = createEngine({ cache, pins: state.pins });
let selected: string | null = state.rows.find((r) => !isEmpty(r))?.id ?? null;
let savedAt = Date.now();
let running = false;

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function ensureBlank() {
  let trailing = 0;
  for (let i = state.rows.length - 1; i >= 0 && isEmpty(state.rows[i]!); i--) trailing++;
  for (; trailing < MIN_BLANK; trailing++) state.rows.push(emptyRow());
}

let persistTimer: ReturnType<typeof setTimeout> | undefined;
function flush() {
  clearTimeout(persistTimer);
  persistTimer = undefined;
  try {
    saveState({ ...state, rows: state.rows.filter((r) => !isEmpty(r)) });
    saveCache(cache);
    savedAt = Date.now();
    renderSaved();
  } catch {
    $('#saved').textContent = 'Impossible d’enregistrer dans ce navigateur (stockage plein ou privé)';
  }
}
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(flush, 250);
}
// never lose the last edit when the tab is closed or reloaded
window.addEventListener('pagehide', () => persistTimer !== undefined && flush());
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && persistTimer !== undefined && flush());
function renderSaved() {
  const s = Math.round((Date.now() - savedAt) / 1000);
  const n = state.rows.filter((r) => !isEmpty(r)).length;
  $('#saved').textContent = `${n ? `${n} ligne${n > 1 ? 's' : ''}` : 'Tableau vide'} · enregistré dans ce navigateur ${s < 5 ? 'à l’instant' : s < 60 ? `il y a ${s} s` : `il y a ${Math.round(s / 60)} min`}`;
}
setInterval(renderSaved, 15_000);

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(msg: string, ms = 2600) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), ms);
}

/* ---------- rendering ---------- */

const rowsEl = $('#rows');
const FIELDS: { key: EditableKey; col: number; cls: string; label: string }[] = [
  { key: 'event', col: 0, cls: '', label: 'Évènement' },
  { key: 'people', col: 1, cls: 'r', label: 'Nombre de personnes' },
  { key: 'hotel', col: 2, cls: 'r', label: 'Nuités hôtel' },
  { key: 'from', col: 3, cls: '', label: 'Départ' },
  { key: 'to', col: 4, cls: '', label: 'Arrivée' },
];

const tone = (g?: GeoResult) => (!g ? 'none' : g.confidence === 'none' ? 'bad' : g.confidence === 'low' ? 'warn' : 'good');

function statusCell(r: Row) {
  if (isEmpty(r)) return '';
  if (r.status === 'running') return `<span class="chip run"><span class="dot run"></span>recherche…</span>`;
  if (!r.from.trim() || !r.to.trim()) return `<span class="chip"><span class="dot"></span>adresse manquante</span>`;
  if (isStale(r)) return `<span class="chip"><span class="dot"></span>à calculer</span>`;
  if (r.status === 'error') return `<button class="chip bad" data-inspect type="button"><span class="dot bad"></span>${esc(r.error ?? 'erreur')}</button>`;
  const t = [tone(r.fromGeo), tone(r.toGeo)].includes('warn') ? 'warn' : 'good';
  const label = t === 'warn' ? 'à vérifier' : 'trouvés';
  return `<button class="chip ${t}" data-inspect type="button" title="${esc(`${r.fromGeo?.label} → ${r.toGeo?.label}`)}"><span class="dot ${t}"></span>${label}<span class="to">${esc(r.toGeo?.label ?? '')}</span></button>`;
}

function kmCells(r: Row) {
  const stale = isStale(r) || r.status === 'running';
  const d = derived(r);
  const ch = effectiveChoice(r);
  const auto = r.choice === null;
  const F = r.roadKm === null ? `<span class="na" title="${esc(r.roadNote ?? '')}">n/a</span>` : fmtKm(r.roadKm);
  const has = r.roadKm !== undefined || r.airKm !== undefined;
  const toggle = has
    ? `<span class="pick" role="group" aria-label="Kilomètres utilisés pour A/R">
        <button type="button" data-choice="road" aria-pressed="${ch === 'road'}" ${r.roadKm === null ? 'disabled' : ''} title="Utiliser la distance routière">R</button><button type="button" data-choice="air" aria-pressed="${ch === 'air'}" title="Utiliser la distance aérienne">A</button>
      </span>`
    : '';
  return `<td class="n road ${stale ? 'stale' : ''} ${ch === 'road' && has ? 'used' : ''}">${F}</td>
    <td class="n air ${stale ? 'stale' : ''} ${ch === 'air' && has ? 'used' : ''}">${fmtKm(r.airKm)}</td>
    <td class="n h ${stale ? 'stale' : ''}"><span class="hin">${toggle}<span class="v ${auto ? '' : 'manual'}">${fmtKm(d.H)}</span></span></td>
    <td class="n i ${stale ? 'stale' : ''}">${fmtKm(d.I)}</td>`;
}

function rowHtml(r: Row, i: number) {
  const input = (f: (typeof FIELDS)[number]) =>
    `<td class="${f.cls}"><input data-field="${f.key}" data-col="${f.col}" value="${esc(r[f.key])}" aria-label="Ligne ${i + 1}, ${f.label}" autocomplete="off" spellcheck="false" ${f.key === 'people' || f.key === 'hotel' ? 'inputmode="decimal"' : ''} /></td>`;
  return `<tr data-id="${r.id}" class="${r.id === selected ? 'sel' : ''}">
    <td class="idx">${i + 1}</td>
    ${FIELDS.map(input).join('')}
    ${kmCells(r)}
    <td><input data-field="mode" data-col="9" value="${esc(r.mode)}" list="modes" aria-label="Ligne ${i + 1}, Mode de transport" autocomplete="off" class="${isPlane(r.mode) ? 'plane' : ''}" /></td>
    <td class="st">${statusCell(r)}</td>
  </tr>`;
}

function render() {
  ensureBlank();
  rowsEl.innerHTML = state.rows.map(rowHtml).join('');
  $('#empty').hidden = state.rows.some((r) => !isEmpty(r));
  renderFoot();
  renderRun();
  renderInspector();
}

function refreshRow(r: Row) {
  const tr = rowsEl.querySelector<HTMLTableRowElement>(`tr[data-id="${r.id}"]`);
  if (!tr) return render();
  tr.querySelectorAll('td.n, td.st').forEach((td) => td.remove());
  const modeTd = tr.querySelector('input[data-field="mode"]')!.closest('td')!;
  modeTd.insertAdjacentHTML('beforebegin', kmCells(r));
  tr.insertAdjacentHTML('beforeend', `<td class="st">${statusCell(r)}</td>`);
}

function renderFoot() {
  const rows = state.rows.filter((r) => !isEmpty(r));
  const sum = (f: (r: Row) => number | null | undefined) => rows.reduce((s, r) => s + (f(r) ?? 0), 0);
  const done = rows.filter((r) => r.airKm != null && !isStale(r));
  const warn = rows.filter((r) => !isStale(r) && r.status === 'warn').length;
  const err = rows.filter((r) => !isStale(r) && r.status === 'error').length;
  const people = rows.reduce((s, r) => s + (Number(r.people.replace(',', '.')) || 0), 0);
  $('#foot').innerHTML = rows.length
    ? `<tr>
    <td colspan="2" class="lbl-cell"><span class="lbl">Total</span>${rows.length} déplacement${rows.length > 1 ? 's' : ''}</td>
    <td class="n"><span class="lbl">pers.</span>${people || ''}</td>
    <td colspan="3" class="msg">${done.length}/${rows.length} calculés${warn ? ` · <b class="w">${warn} à vérifier</b>` : ''}${err ? ` · <b class="e">${err} en erreur</b>` : ''}</td>
    <td class="n road"><span class="lbl">Σ route</span>${fmtKm(sum((r) => r.roadKm))}</td>
    <td class="n air"><span class="lbl">Σ aérien</span>${fmtKm(sum((r) => r.airKm))}</td>
    <td class="n"><span class="lbl">Σ A/R</span>${fmtKm(sum((r) => derived(r).H))}</td>
    <td class="n total"><span class="lbl">Σ total</span>${fmtKm(sum((r) => derived(r).I))}</td>
    <td colspan="2"></td>
  </tr>`
    : '';
}

const todo = () => state.rows.filter((r) => r.from.trim() && r.to.trim() && (isStale(r) || r.status === 'error' || r.status === 'idle'));

function renderRun() {
  const n = todo().length;
  const c = $('#run-count');
  c.hidden = !n || running;
  c.textContent = String(n);
  $<HTMLButtonElement>('#run').classList.toggle('pulse', n > 0 && !running);
}

/* ---------- inspector ---------- */

function placeLine(p: Place) {
  return `${esc(p.label)} <small>${esc(p.kind)} · ${esc(p.source)}</small>`;
}

function sideBlock(r: Row, side: 'from' | 'to') {
  const q = side === 'from' ? r.from : r.to;
  const g = side === 'from' ? r.fromGeo : r.toGeo;
  const title = side === 'from' ? 'Départ' : 'Arrivée';
  const pinned = !!state.pins[norm(q)];
  if (!q.trim()) return `<section class="side"><h3>${title}</h3><p class="muted">Vide.</p></section>`;
  const t = tone(g);
  const head = `<p class="typed">Saisi : <q>${esc(q)}</q></p>`;
  if (!g || isStale(r)) return `<section class="side"><h3>${title}</h3>${head}<p class="muted">Pas encore cherché. Cliquez sur <em>Calculer</em>.</p></section>`;
  return `<section class="side">
    <h3>${title} <span class="badge ${t}">${t === 'good' ? 'fiable' : t === 'warn' ? 'à vérifier' : 'introuvable'}</span></h3>
    ${head}
    <p class="found"><span class="dot ${t}"></span>${t === 'bad' ? 'Aucun lieu trouvé' : placeLine(g)}</p>
    ${g.note ? `<p class="note ${t}">${esc(g.note)}</p>` : ''}
    ${g.alternatives.length ? `<p class="alts-h">Autres possibilités</p><div class="alts">${g.alternatives.map((a, i) => `<button type="button" data-alt="${side}:${i}">${placeLine(a)}</button>`).join('')}</div>` : ''}
    ${t === 'good' ? '<details class="fix"><summary>Ce n’est pas le bon lieu ?</summary>' : ''}
    <form class="look" data-look="${side}">
      <label for="look-${side}">Chercher un autre lieu pour « ${esc(q)} »</label>
      <div><input id="look-${side}" name="q" placeholder="ex. Cité des Congrès, Nantes" autocomplete="off" /><button class="btn" type="submit">Chercher</button></div>
      <div class="results" data-results="${side}"></div>
    </form>
    ${t === 'good' ? '</details>' : ''}
    ${pinned ? `<button type="button" class="link" data-unpin="${side}">Revenir à la recherche automatique</button>` : ''}
  </section>`;
}

const closeBtn = '<button type="button" class="close" data-close aria-label="Fermer le panneau">×</button>';

function openInspector(open: boolean) {
  const el = $('#inspector');
  el.classList.toggle('open', open);
  document.body.classList.toggle('drawer', open);
  if (open) el.querySelector<HTMLElement>('[data-close]')?.focus({ preventScroll: true });
}

function renderInspector() {
  const el = $('#inspector');
  const r = state.rows.find((x) => x.id === selected && !isEmpty(x));
  const s = engine.stats();
  const foot = `<p class="stats">Cette session : ${s.calls} requête${s.calls > 1 ? 's' : ''}, ${s.hits} évitée${s.hits > 1 ? 's' : ''} grâce au cache.</p>`;
  if (!r) {
    el.innerHTML = `<div class="ins-head"><h2>Vérifier les lieux</h2>${closeBtn}</div><p class="muted">Cliquez sur la colonne « Lieux trouvés » d’une ligne pour voir à quoi correspondent le départ et l’arrivée, et corriger si besoin.</p>${foot}`;
    return;
  }
  const d = derived(r);
  const ch = effectiveChoice(r);
  const why = r.choice ? 'choisi à la main' : isPlane(r.mode) ? 'mode « avion »' : r.roadKm === null ? 'pas de route possible' : 'par défaut';
  el.innerHTML = `<div class="ins-head"><h2>Ligne ${state.rows.indexOf(r) + 1}${r.event ? ` · <span>${esc(r.event)}</span>` : ''}</h2>${closeBtn}</div>
    <div class="res">
      <div class="road"><span>Route aller</span><b>${r.roadKm === null ? 'n/a' : fmtKm(r.roadKm) || '—'}</b></div>
      <div class="air"><span>Aérien aller</span><b>${fmtKm(r.airKm) || '—'}</b></div>
      <p>${r.roadNote ? `${esc(r.roadNote)} ` : ''}${d.H != null ? `A/R calculé sur la distance <b>${ch === 'road' ? 'routière' : 'aérienne'}</b> (${why}).` : ''}</p>
    </div>
    ${sideBlock(r, 'from')}
    ${sideBlock(r, 'to')}
    ${foot}`;
}

function select(id: string | null) {
  if (selected === id) return;
  selected = id;
  rowsEl.querySelectorAll('tr.sel').forEach((tr) => tr.classList.remove('sel'));
  if (id) rowsEl.querySelector(`tr[data-id="${id}"]`)?.classList.add('sel');
  renderInspector();
}

/* ---------- compute ---------- */

async function runAll() {
  if (running) return;
  const list = todo();
  if (!list.length) {
    toast(state.rows.some((r) => !isEmpty(r)) ? 'Tout est déjà calculé.' : 'Collez d’abord des lignes depuis Excel.');
    return;
  }
  running = true;
  const btn = $<HTMLButtonElement>('#run');
  btn.disabled = true;
  list.forEach((r) => {
    r.status = 'running';
    refreshRow(r);
  });
  renderRun();
  let done = 0;
  const queue = [...list];
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (queue.length) {
        const r = queue.shift()!;
        const out = await engine.compute(r);
        const i = state.rows.findIndex((x) => x.id === r.id);
        if (i >= 0) {
          // keep edits typed meanwhile; they will show as "à calculer"
          const cur = state.rows[i]!;
          state.rows[i] = { ...out, event: cur.event, people: cur.people, hotel: cur.hotel, from: cur.from, to: cur.to, mode: cur.mode, choice: cur.choice };
          refreshRow(state.rows[i]!);
        }
        $('#run-label').textContent = `Calcul… ${++done}/${list.length}`;
        renderFoot();
        persist();
      }
    }),
  );
  running = false;
  btn.disabled = false;
  $('#run-label').textContent = 'Calculer';
  renderFoot();
  renderRun();
  renderInspector();
  const warn = list.filter((r) => state.rows.find((x) => x.id === r.id)?.status === 'warn').length;
  toast(warn ? `${list.length} lignes calculées · ${warn} lieu${warn > 1 ? 'x' : ''} à vérifier` : `${list.length} ligne${list.length > 1 ? 's' : ''} calculée${list.length > 1 ? 's' : ''}`);
}

/** After pinning a place for an address text, recompute every row using it. */
async function recomputeUsing(q: string) {
  const k = norm(q);
  const rows = state.rows.filter((r) => norm(r.from) === k || norm(r.to) === k);
  for (const r of rows) {
    r.status = 'running';
    refreshRow(r);
  }
  for (const r of rows) {
    const out = await engine.compute(r);
    Object.assign(r, out);
    refreshRow(r);
  }
  renderFoot();
  renderInspector();
  persist();
}

/* ---------- events: grid ---------- */

rowsEl.addEventListener('input', (e) => {
  const inp = e.target as HTMLInputElement;
  const tr = inp.closest('tr')!;
  const r = state.rows.find((x) => x.id === tr.dataset.id)!;
  const field = inp.dataset.field as EditableKey;
  r[field] = inp.value;
  if (field === 'mode') inp.classList.toggle('plane', isPlane(r.mode));
  refreshRow(r);
  renderFoot();
  renderRun();
  persist();
  if (state.rows.indexOf(r) >= state.rows.length - MIN_BLANK) {
    const before = state.rows.length;
    ensureBlank();
    rowsEl.insertAdjacentHTML('beforeend', state.rows.slice(before).map((x, j) => rowHtml(x, before + j)).join(''));
    $('#empty').hidden = true;
  }
});

rowsEl.addEventListener('focusin', (e) => {
  const tr = (e.target as HTMLElement).closest('tr');
  if (tr) select(tr.dataset.id!);
});

rowsEl.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const tr = t.closest('tr');
  if (!tr) return;
  const r = state.rows.find((x) => x.id === tr.dataset.id)!;
  const ch = t.closest<HTMLButtonElement>('[data-choice]');
  if (ch) {
    const want = ch.dataset.choice as 'road' | 'air';
    const auto = isPlane(r.mode) ? 'air' : r.roadKm === null ? 'air' : 'road';
    r.choice = want === auto ? null : want;
    refreshRow(r);
    renderFoot();
    persist();
  }
  select(r.id);
  if (t.closest('[data-inspect]')) openInspector(true);
});

rowsEl.addEventListener('keydown', (e) => {
  const inp = e.target as HTMLInputElement;
  if (!(inp instanceof HTMLInputElement)) return;
  const dir = e.key === 'Enter' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
  if (!dir || (e.key !== 'Enter' && inp.list && inp.value)) return;
  e.preventDefault();
  const tr = inp.closest('tr')!;
  const next = (dir > 0 ? tr.nextElementSibling : tr.previousElementSibling) as HTMLElement | null;
  next?.querySelector<HTMLInputElement>(`input[data-col="${inp.dataset.col}"]`)?.focus();
});

function pasteBlock(text: string, rowIndex: number, focusCol: number | null) {
  const block = parseTsv(text);
  const start = pasteStartColumn(block, focusCol);
  const ids = applyPaste(state.rows, block, rowIndex, start);
  render();
  persist();
  const n = ids.length;
  const startLetter = 'ABCDEFGHIJ'[start];
  toast(`${n} ligne${n > 1 ? 's' : ''} collée${n > 1 ? 's' : ''} à partir de la colonne ${startLetter}. Cliquez sur « Calculer ».`, 3500);
  if (ids[0]) select(ids[0]);
}

document.addEventListener('paste', (e) => {
  const text = e.clipboardData?.getData('text/plain') ?? '';
  const target = e.target as HTMLElement;
  const inp = target instanceof HTMLInputElement && target.closest('#rows') ? target : null;
  if (target instanceof HTMLInputElement && !inp) return; // inspector search box etc.
  if (inp && !/[\t\n]/.test(text.replace(/\n$/, ''))) return; // single value: native paste
  if (!text.trim()) return;
  e.preventDefault();
  if (inp) {
    const idx = state.rows.findIndex((x) => x.id === inp.closest('tr')!.dataset.id);
    pasteBlock(text, idx, Number(inp.dataset.col));
  } else {
    const firstEmpty = state.rows.findIndex(isEmpty);
    pasteBlock(text, firstEmpty < 0 ? state.rows.length : firstEmpty, null);
  }
});

/* ---------- events: inspector ---------- */

$('#inspector').addEventListener('click', async (e) => {
  const t = e.target as HTMLElement;
  if (t.closest('[data-close]')) return openInspector(false);
  const r = state.rows.find((x) => x.id === selected);
  if (!r) return;
  const alt = t.closest<HTMLButtonElement>('[data-alt]');
  const res = t.closest<HTMLButtonElement>('[data-pick]');
  const unpin = t.closest<HTMLButtonElement>('[data-unpin]');
  if (alt || res) {
    const [side, i] = (alt?.dataset.alt ?? res!.dataset.pick!).split(':') as ['from' | 'to', string];
    const q = side === 'from' ? r.from : r.to;
    const g = side === 'from' ? r.fromGeo : r.toGeo;
    const place = alt ? g?.alternatives[Number(i)] : lastResults[side]?.[Number(i)];
    if (!place) return;
    engine.pin(q, place, g);
    toast(`« ${q} » → ${place.label}`);
    await recomputeUsing(q);
  } else if (unpin) {
    const side = unpin.dataset.unpin as 'from' | 'to';
    const q = side === 'from' ? r.from : r.to;
    engine.unpin(q);
    delete cache.geo[norm(q)];
    await recomputeUsing(q);
  }
});

const lastResults: Partial<Record<'from' | 'to', Place[]>> = {};
$('#inspector').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target as HTMLFormElement;
  const side = form.dataset.look as 'from' | 'to';
  const q = (new FormData(form).get('q') as string).trim();
  const box = form.querySelector<HTMLElement>('[data-results]')!;
  if (!q) return;
  box.innerHTML = '<p class="muted">Recherche…</p>';
  try {
    const list = await search(q);
    lastResults[side] = list;
    box.innerHTML = list.length ? list.map((p, i) => `<button type="button" data-pick="${side}:${i}">${placeLine(p)}</button>`).join('') : '<p class="muted">Rien trouvé. Essayez avec la ville ou le code postal.</p>';
  } catch {
    box.innerHTML = '<p class="muted">Service de recherche indisponible, réessayez.</p>';
  }
});

/* ---------- events: toolbar ---------- */

$('#run').addEventListener('click', () => void runAll());

async function copy(cols: ('F' | 'G' | 'H' | 'I')[]) {
  const pending = todo().length;
  const { text, lines, firstRow } = copyBlock(state.rows, cols);
  if (!lines) return toast('Rien à copier pour l’instant.');
  try {
    await navigator.clipboard.writeText(text);
    toast(`${lines} ligne${lines > 1 ? 's' : ''} copiée${lines > 1 ? 's' : ''} (${cols[0]} → ${cols[cols.length - 1]}). Dans Excel : cellule ${cols[0]} de la ligne ${firstRow + 1} de vos données, puis Ctrl+V.${pending ? ` Attention : ${pending} ligne(s) pas encore calculée(s).` : ''}`, 5000);
  } catch {
    toast('Le navigateur a refusé l’accès au presse-papiers.');
  }
}
$('#copy').addEventListener('click', () => void copy(['F', 'G', 'H', 'I']));
document.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((b) => b.addEventListener('click', () => void copy(b.dataset.copy === 'FG' ? ['F', 'G'] : ['F', 'G', 'H', 'I'])));

$('#xlsx').addEventListener('click', () => void exportXlsx(state.rows));
$('#csv').addEventListener('click', () => exportCsv(state.rows));
$('#json-out').addEventListener('click', () => exportJson({ ...state, rows: state.rows.filter((r) => !isEmpty(r)) }));
$('#json-in').addEventListener('click', async () => {
  const f = await pickFile('.json,application/json');
  if (!f) return;
  try {
    const s = await importJson(f);
    state.rows = s.rows;
    for (const k of Object.keys(state.pins)) delete state.pins[k];
    Object.assign(state.pins, s.pins);
    selected = state.rows[0]?.id ?? null;
    render();
    persist();
    toast('Sauvegarde restaurée.');
  } catch (err) {
    toast((err as Error).message);
  }
});
function loadSample() {
  const firstEmpty = state.rows.findIndex(isEmpty);
  pasteBlock(SAMPLE_TSV, firstEmpty < 0 ? state.rows.length : firstEmpty, null);
}
$('#sample').addEventListener('click', loadSample);
$('#sample-empty').addEventListener('click', loadSample);
$('#clear').addEventListener('click', () => {
  if (!confirmClear()) return;
  state.rows = [];
  selected = null;
  render();
  persist();
});
let clearArmed = 0;
function confirmClear() {
  // two clicks within 4 s instead of a blocking confirm() dialog
  if (Date.now() - clearArmed < 4000) return true;
  clearArmed = Date.now();
  toast('Cliquez encore sur « Vider le tableau » pour confirmer (pensez à exporter avant).', 4000);
  return false;
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') openInspector(false);
});

// close dropdowns after an action or a click elsewhere
document.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  document.querySelectorAll<HTMLDetailsElement>('details.menu[open]').forEach((d) => {
    if (t.closest('.pop button') || !d.contains(t)) d.open = false;
  });
});

// the drawer sits under the sticky toolbar (which may wrap on small screens)
const setBarH = () => document.documentElement.style.setProperty('--bar-h', `${$('.bar').getBoundingClientRect().height}px`);
new ResizeObserver(setBarH).observe($('.bar'));
setBarH();

render();
renderSaved();
