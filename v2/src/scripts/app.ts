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
let toastAction: (() => void) | null = null;
/** Short message at the top; optional action button (e.g. « Annuler »). */
function toast(msg: string, ms = 2600, action?: { label: string; run: () => void }) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button" data-toast-action>${esc(action.label)}</button>` : ''}`;
  toastAction = action?.run ?? null;
  el.classList.toggle('has-action', !!action);
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, ms);
}
function hideToast() {
  $('#toast').classList.remove('on', 'has-action');
  toastAction = null;
}
$('#toast').addEventListener('click', (e) => {
  if (!(e.target as HTMLElement).closest('[data-toast-action]') || !toastAction) return;
  const run = toastAction;
  hideToast();
  run();
});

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

const km = (n: number | null | undefined) => (n == null ? '' : `${fmtKm(n)}<small class="u">km</small>`);

function statusCell(r: Row) {
  if (isEmpty(r)) return '';
  if (r.status === 'running') return `<span class="chip run"><span class="dot run"></span>Calcul…</span>`;
  if (!r.from.trim() || !r.to.trim()) return `<span class="chip"><span class="dot"></span>Départ ou arrivée manquant</span>`;
  if (isStale(r)) return r.computedFor ? `<span class="chip pend"><span class="dot pend"></span>Modifié · à recalculer</span>` : `<span class="chip pend"><span class="dot pend"></span>Pas encore calculé</span>`;
  if (r.status === 'error') return `<button class="chip bad" data-inspect type="button"><span class="dot bad"></span>${esc(r.error ?? 'Erreur')}</button>`;
  const warn = [tone(r.fromGeo), tone(r.toGeo)].includes('warn');
  return warn
    ? `<button class="chip warn" data-inspect type="button"><span class="dot warn"></span>À vérifier<span class="to">${esc(r.toGeo?.label ?? '')}</span></button>`
    : `<button class="chip good" data-inspect type="button" title="${esc(`${r.fromGeo?.label} → ${r.toGeo?.label}`)}"><span class="dot good"></span>OK<span class="to">${esc(r.toGeo?.label ?? '')}</span></button>`;
}

const autoChoice = (r: Row) => (isPlane(r.mode) || r.roadKm === null ? 'air' : 'road');

function kmCells(r: Row) {
  const stale = isStale(r) || r.status === 'running';
  const d = derived(r);
  const ch = effectiveChoice(r);
  const has = !stale && (r.roadKm !== undefined || r.airKm !== undefined);
  const F = r.roadKm === null ? `<span class="na" title="${esc(r.roadNote ?? '')}">pas de route</span>` : km(r.roadKm);
  const choice = has
    ? `<span class="pick" role="group" aria-label="Distance comptée pour l’aller-retour">
        <button type="button" data-choice="road" aria-pressed="${ch === 'road'}" ${r.roadKm === null ? 'disabled title="Pas de trajet routier possible"' : ''}>route</button><button type="button" data-choice="air" aria-pressed="${ch === 'air'}">avion</button>
      </span>`
    : '';
  const cls = stale ? 'stale' : '';
  return `<td class="n road ${cls} ${ch === 'road' && has ? 'used' : ''}">${F}</td>
    <td class="n air ${cls} ${ch === 'air' && has ? 'used' : ''}">${km(r.airKm)}</td>
    <td class="choice">${choice}</td>
    <td class="n h ${cls}">${km(d.H)}</td>
    <td class="n i ${cls}">${km(d.I)}</td>`;
}

function rowHtml(r: Row, i: number) {
  const input = (f: (typeof FIELDS)[number]) =>
    `<td class="${f.cls}"><input data-field="${f.key}" data-col="${f.col}" value="${esc(r[f.key])}" title="${esc(r[f.key])}" aria-label="Ligne ${i + 1}, ${f.label}" autocomplete="off" spellcheck="false" ${f.key === 'people' || f.key === 'hotel' ? 'inputmode="decimal"' : ''} /></td>`;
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
  renderNext();
  renderInspector();
}

function refreshRow(r: Row) {
  const tr = rowsEl.querySelector<HTMLTableRowElement>(`tr[data-id="${r.id}"]`);
  if (!tr) return render();
  tr.querySelectorAll('td.n, td.choice, td.st').forEach((td) => td.remove());
  const modeTd = tr.querySelector('input[data-field="mode"]')!.closest('td')!;
  modeTd.insertAdjacentHTML('beforebegin', kmCells(r));
  tr.insertAdjacentHTML('beforeend', `<td class="st">${statusCell(r)}</td>`);
}

const filled = () => state.rows.filter((r) => !isEmpty(r));
const todo = () => state.rows.filter((r) => r.from.trim() && r.to.trim() && (isStale(r) || r.status === 'error' || r.status === 'idle'));
const fresh = (r: Row) => !isStale(r) && r.status !== 'running' && r.status !== 'idle';

function renderFoot() {
  const rows = filled();
  const done = rows.filter((r) => fresh(r) && r.airKm != null);
  const sum = (f: (r: Row) => number | null | undefined) => done.reduce((s, r) => s + (f(r) ?? 0), 0);
  const people = rows.reduce((s, r) => s + (Number(r.people.replace(',', '.')) || 0), 0);
  const partial = done.length < rows.length;
  const total = (f: (r: Row) => number | null | undefined) => (done.length ? km(sum(f)) : '—');
  $('#foot').innerHTML = rows.length
    ? `<tr class="${partial ? 'partial' : ''}">
    <td colspan="6" class="lbl-cell"><span class="lbl">${partial ? 'Totaux partiels' : 'Totaux'}</span>${partial ? `${done.length} déplacement${done.length > 1 ? 's' : ''} calculé${done.length > 1 ? 's' : ''} sur ${rows.length}` : `${rows.length} déplacement${rows.length > 1 ? 's' : ''}`}${people ? ` · ${people} personne${people > 1 ? 's' : ''}` : ''}</td>
    <td class="n road"><span class="lbl">route</span>${total((r) => r.roadKm)}</td>
    <td class="n air"><span class="lbl">avion</span>${total((r) => r.airKm)}</td>
    <td></td>
    <td class="n"><span class="lbl">aller-retour</span>${total((r) => derived(r).H)}</td>
    <td class="n total"><span class="lbl">toutes personnes</span>${total((r) => derived(r).I)}</td>
    <td colspan="2"></td>
  </tr>`
    : '';
}

/* ---------- the "next step" strip: one message, one primary action ---------- */

let progress: { done: number; total: number } | null = null;
let copiedAt = 0;

function renderNext() {
  const el = $('#next');
  const rows = filled();
  el.hidden = rows.length === 0;
  if (!rows.length) return;
  const pending = todo().filter((r) => r.status !== 'error');
  const errs = rows.filter((r) => !isStale(r) && r.status === 'error').length;
  const warns = rows.filter((r) => !isStale(r) && r.status === 'warn').length;
  const copyBtn = (primary: boolean) => `<div class="split">
      <button class="btn ${primary ? 'primary' : ''}" id="copy" type="button">${copiedAt ? 'Copier à nouveau' : 'Copier les résultats pour Excel'}</button>
      <details class="menu"><summary class="btn ${primary ? 'primary' : ''} caret" aria-label="Autres façons de copier"></summary>
        <div class="pop"><button type="button" data-copy="FG">Copier seulement les distances route et avion (colonnes F et G)</button><button type="button" data-copy="FGHI">Copier les 4 colonnes de résultats (F à I)</button></div>
      </details></div>`;
  const fullBtn = `<button class="btn" id="xlsx-full" type="button" title="Toutes les colonnes A à J, avec les distances remplies">Télécharger le fichier complet (Excel)</button>`;
  let msg: string;
  let actions: string;
  el.dataset.state = '';
  if (progress) {
    el.dataset.state = 'running';
    msg = `<b>Calcul en cours…</b> ${progress.done} sur ${progress.total}. Les lieux et les itinéraires sont cherchés en ligne.`;
    actions = `<div class="bar-prog" role="progressbar" aria-valuemin="0" aria-valuemax="${progress.total}" aria-valuenow="${progress.done}"><i style="width:${(progress.done / progress.total) * 100}%"></i></div>`;
  } else if (pending.length) {
    const changed = pending.some((r) => r.computedFor);
    el.dataset.state = 'todo';
    msg = changed
      ? `<b>${pending.length} ligne${pending.length > 1 ? 's' : ''} modifiée${pending.length > 1 ? 's' : ''}.</b> Recalculez pour mettre les distances à jour.`
      : `<b>${pending.length} déplacement${pending.length > 1 ? 's' : ''} prêt${pending.length > 1 ? 's' : ''} à calculer.</b> Cela prend quelques secondes.`;
    actions = `<button class="btn primary big" id="run" type="button">${changed ? 'Recalculer' : 'Calculer les distances'}</button>`;
  } else if (copiedAt) {
    el.dataset.state = 'copied';
    const first = rows[0] ? state.rows.indexOf(rows[0]) : 0;
    const left = errs + warns ? ` Les lignes signalées (${errs + warns}) restent à vérifier.` : '';
    msg = `<b>Copié.</b> Dans Excel, cliquez la cellule de la colonne F (« Distance routière aller par personne ») sur la ${first ? `${first + 1}e` : 'première'} ligne de vos données, puis <kbd>Ctrl</kbd>+<kbd>V</kbd>.${left}`;
    actions = `${copyBtn(false)}${fullBtn}`;
  } else if (errs + warns) {
    el.dataset.state = 'check';
    const parts = [warns ? `${warns} lieu${warns > 1 ? 'x' : ''} à vérifier` : '', errs ? `${errs} lieu${errs > 1 ? 'x' : ''} introuvable${errs > 1 ? 's' : ''}` : ''].filter(Boolean).join(' et ');
    msg = `<b>Distances calculées.</b> ${parts} : regardez ${warns + errs > 1 ? 'ces lignes' : 'cette ligne'} avant de recopier dans Excel.`;
    actions = `<button class="btn primary big" id="check-first" type="button">Vérifier</button>${copyBtn(false)}${fullBtn}`;
  } else {
    el.dataset.state = 'ready';
    msg = `<b>Tout est calculé.</b> Recopiez les résultats dans votre fichier Excel (colonnes F à I), ou téléchargez un fichier complet.`;
    actions = `${copyBtn(true)}${fullBtn}`;
  }
  el.innerHTML = `<p>${msg}</p><div class="actions">${actions}</div>`;
  setBarH();
}

/* ---------- inspector ---------- */

function placeLine(p: Place) {
  return `<span title="Source : ${esc(p.source)}">${esc(p.label)}</span> <small>${esc(p.kind)}</small>`;
}

function sideBlock(r: Row, side: 'from' | 'to') {
  const q = side === 'from' ? r.from : r.to;
  const g = side === 'from' ? r.fromGeo : r.toGeo;
  const title = side === 'from' ? 'Départ' : 'Arrivée';
  const pinned = !!state.pins[norm(q)];
  if (!q.trim()) return `<section class="side"><h3>${title}</h3><p class="muted">Non renseigné.</p></section>`;
  const t = tone(g);
  const head = `<p class="typed">Vous avez écrit : <q>${esc(q)}</q></p>`;
  if (!g || isStale(r)) return `<section class="side"><h3>${title}</h3>${head}<p class="muted">Pas encore cherché : lancez le calcul.</p></section>`;
  return `<section class="side">
    <h3>${title} <span class="badge ${t}">${t === 'good' ? 'fiable' : t === 'warn' ? 'à vérifier' : 'introuvable'}</span></h3>
    ${head}
    <p class="found"><span class="dot ${t}"></span>${t === 'bad' ? 'Aucun lieu trouvé' : `Trouvé : ${placeLine(g)}`}</p>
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
  const foot = `<p class="stats">${s.calls} recherche${s.calls > 1 ? 's' : ''} en ligne depuis l’ouverture de la page, ${s.hits} évitée${s.hits > 1 ? 's' : ''} (déjà connue${s.hits > 1 ? 's' : ''}).</p>`;
  if (!r) {
    el.innerHTML = `<div class="ins-head"><h2>Vérifier les lieux</h2>${closeBtn}</div><p class="muted">Cliquez sur la colonne « Vérification des lieux » d’une ligne pour voir à quoi correspondent son départ et son arrivée.</p>${foot}`;
    return;
  }
  const d = derived(r);
  const ch = effectiveChoice(r);
  const why = r.choice ? 'votre choix' : isPlane(r.mode) ? 'le transport est l’avion' : r.roadKm === null ? 'pas de trajet routier possible' : 'choix par défaut';
  el.innerHTML = `<div class="ins-head"><h2>Ligne ${state.rows.indexOf(r) + 1}${r.event ? ` · <span>${esc(r.event)}</span>` : ''}</h2>${closeBtn}</div>
    <div class="res">
      <div class="road"><span>Distance route, aller</span><b>${r.roadKm === null ? 'pas de route' : r.roadKm == null ? '—' : `${fmtKm(r.roadKm)} km`}</b></div>
      <div class="air"><span>Distance avion, aller</span><b>${r.airKm == null ? '—' : `${fmtKm(r.airKm)} km`}</b></div>
      <p>${r.roadNote ? `${esc(r.roadNote)} ` : ''}${d.H != null ? `Aller-retour compté en <b>${ch === 'road' ? 'route' : 'avion'}</b> (${why}) : ${fmtKm(d.H)} km par personne.` : ''}</p>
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
  copiedAt = 0;
  list.forEach((r) => {
    r.status = 'running';
    refreshRow(r);
  });
  let done = 0;
  progress = { done, total: list.length };
  renderNext();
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
        progress = { done: ++done, total: list.length };
        renderNext();
        renderFoot();
        persist();
      }
    }),
  );
  running = false;
  progress = null;
  renderFoot();
  renderNext();
  renderInspector();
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
  renderNext();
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
  copiedAt = 0;
  refreshRow(r);
  renderFoot();
  renderNext();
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
    r.choice = want === autoChoice(r) ? null : want;
    copiedAt = 0;
    refreshRow(r);
    renderFoot();
    renderNext();
    renderInspector();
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
  copiedAt = 0;
  renderNext();
  toast(start === 3 && parseTsv(text)[0]!.length <= 2 ? `${n} ligne${n > 1 ? 's' : ''} collée${n > 1 ? 's' : ''} dans Départ et Arrivée.` : `${n} ligne${n > 1 ? 's' : ''} collée${n > 1 ? 's' : ''}.`);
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

$('#next').addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (t.closest('#run')) void runAll();
  else if (t.closest('#copy')) void copy(['F', 'G', 'H', 'I']);
  else if (t.closest('#xlsx-full')) void exportXlsx(state.rows);
  else if (t.closest('[data-copy]')) void copy((t.closest<HTMLElement>('[data-copy]')!.dataset.copy === 'FG' ? ['F', 'G'] : ['F', 'G', 'H', 'I']));
  else if (t.closest('#check-first')) {
    const r = filled().find((x) => !isStale(x) && (x.status === 'warn' || x.status === 'error'));
    if (r) {
      select(r.id);
      openInspector(true);
    }
  }
});

async function copy(cols: ('F' | 'G' | 'H' | 'I')[]) {
  const pending = todo().filter((r) => r.status !== 'error').length;
  const missing = filled().filter((r) => !isStale(r) && r.status === 'error').length;
  const { text, lines, firstRow } = copyBlock(state.rows, cols);
  if (!lines) return toast('Rien à copier pour l’instant.');
  try {
    await navigator.clipboard.writeText(text);
    void firstRow;
    copiedAt = Date.now();
    renderNext();
    const notes = [pending ? `${pending} ligne${pending > 1 ? 's' : ''} pas encore calculée${pending > 1 ? 's' : ''}` : '', missing ? `${missing} ligne${missing > 1 ? 's' : ''} sans distance (lieu introuvable)` : ''].filter(Boolean).join(', ');
    toast(`${lines} ligne${lines > 1 ? 's' : ''} copiée${lines > 1 ? 's' : ''}.${notes ? ` ${notes[0]!.toUpperCase()}${notes.slice(1)}.` : ''}`, 3500);
  } catch {
    toast('Le navigateur a refusé l’accès au presse-papiers.');
  }
}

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
  const kept = filled();
  if (!kept.length) return toast('Le tableau est déjà vide.');
  const backup = { rows: state.rows, selected };
  state.rows = [];
  selected = null;
  copiedAt = 0;
  openInspector(false);
  render();
  flush();
  toast(`Tableau vidé (${kept.length} ligne${kept.length > 1 ? 's' : ''}).`, 8000, {
    label: 'Annuler',
    run: () => {
      state.rows = backup.rows;
      selected = backup.selected;
      render();
      flush();
      toast('Tableau restauré.');
    },
  });
});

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
function setBarH() {
  const root = document.documentElement.style;
  root.setProperty('--bar-h', `${$('.bar').getBoundingClientRect().height}px`);
  root.setProperty('--next-h', `${$('#next').hidden ? 0 : $('#next').getBoundingClientRect().height}px`);
}
const ro = new ResizeObserver(setBarH);
ro.observe($('.bar'));
ro.observe($('#next'));
setBarH();

render();
renderSaved();
