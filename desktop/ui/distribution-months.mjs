// Ansichtsmodul „Monats-Matrix“ der Verteilung: Bereiche × Monate mit Geplant / Ist / Rest.
// Schnittstelle: render(host, view). Rechnung kommt ausschließlich aus computeMonthGrid
// (core/distribution.mjs); dieses Modul schreibt nie Daten (kein ctx.updateData), sondern ruft nur
// view.actions.selectMonth(month) bzw. view.actions.addAllocation(areaId, month) auf.
// Kein innerHTML, keine Inline-Handler, keine erzeugten <style>-Elemente (CSP).
import { computeMonthGrid, AREA_KIND_LABELS } from '../core/distribution.mjs';
import { euroText } from '../core/entries.mjs';

export const PERIOD_OPTIONS = Object.freeze([3, 6, 12]);
export const MODE_OPTIONS = Object.freeze([['planned', 'Geplant'], ['actual', 'Ist'], ['rest', 'Rest'], ['all', 'Alle drei']]);
const DEFAULT_COUNT = 6;
// Rückblick vor dem gewählten Monat je Zeitraum: 3 → 1, 6 → 2, 12 → 3 Monate (der Rest liegt voraus).
const LOOKBACK = Object.freeze({ 3: 1, 6: 2, 12: 3 });

// Zustand je Host (die Hülle ruft render() bei jeder Änderung neu auf; Modus und Zeitraum bleiben erhalten).
const states = new WeakMap();
let instanceCounter = 0;
function stateOf(host) {
  let st = states.get(host);
  if (!st) { instanceCounter += 1; st = { uid: `vmm${instanceCounter}`, mode: 'planned', count: DEFAULT_COUNT, cell: null, view: null }; states.set(host, st); }
  return st;
}

// ---------------------------------------------------------------- DOM-Helfer (nur textContent)

function h(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'checked') node.checked = Boolean(value);
    else node.setAttribute(key, value === true ? 'true' : String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  return node;
}
const text = (value) => document.createTextNode(String(value));
const vh = (value) => h('span', { class: 'vh' }, value);
const aria = (value) => h('span', { 'aria-hidden': 'true' }, value);

// ---------------------------------------------------------------- Monate

const isMonth = (m) => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
function shiftMonth(month, delta) {
  const index = Number(month.slice(0, 4)) * 12 + (Number(month.slice(5, 7)) - 1) + delta;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}
const monthLong = (m) => new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m}-01T12:00:00Z`));
const monthShort = (m) => {
  const short = new Intl.DateTimeFormat('de-DE', { month: 'short', timeZone: 'UTC' }).format(new Date(`${m}-01T12:00:00Z`));
  return `${short} ${m.slice(2, 4)}`;
};

// ---------------------------------------------------------------- Zellinhalt

// Zeitbezug einer Zelle: Zukunftsmonate zeigen „offen“ statt Ist 0 und Rest = Plan (Review 10.3).
function lines(cell, ctxInfo) {
  const { future, sum } = ctxInfo;
  const none = () => [aria('–'), vh(' nichts geplant')];
  const open = () => [h('span', { class: 'muted vm-months-open' }, 'offen'), vh(' (Monat hat noch nicht begonnen)')];
  const planned = () => (cell.plannedCents === 0 ? none() : [text(euroText(cell.plannedCents))]);
  const actual = () => {
    if (cell.plannedCents === 0) return none();
    if (future && !sum) return open();
    if (cell.actualCents === null) return [h('span', { class: 'muted' }, 'kein Beleg')];
    return [text(euroText(cell.actualCents)), cell.partial ? h('span', { class: 'muted vm-months-partial' }, ' (teilw.)') : null];
  };
  const rest = () => {
    if (cell.plannedCents === 0) return none();
    if (future && !sum) return open();
    if (cell.restCents === null) return [aria('–'), vh(' kein Ist-Beleg')];
    if (cell.restCents < 0) return [h('span', { class: 'vm-neg' }, aria('✕ '), text(euroText(cell.restCents)), vh(' Überzug'))];
    return [text(euroText(cell.restCents)), cell.partial ? h('span', { class: 'muted vm-months-partial' }, ' (teilw.)') : null];
  };
  return { planned, actual, rest };
}
function cellContent(mode, cell, ctxInfo) {
  const l = lines(cell, ctxInfo);
  if (mode === 'planned') return l.planned();
  if (mode === 'actual') return l.actual();
  if (mode === 'rest') return l.rest();
  if (cell.plannedCents === 0) return l.planned();
  return [h('div', { class: 'vm-cell-lines' },
    h('span', {}, h('span', { class: 'k' }, 'Geplant'), l.planned()),
    h('span', {}, h('span', { class: 'k' }, 'Ist'), l.actual()),
    h('span', {}, h('span', { class: 'k' }, 'Rest'), l.rest()))];
}

// ---------------------------------------------------------------- Teilbausteine

function radioGroup(st, host, { legend, name, options, selected, key, onPick }) {
  const fs = h('fieldset', { class: 'vm-modes' }, h('legend', {}, legend));
  for (const [value, label] of options) {
    const input = h('input', { type: 'radio', name: `${st.uid}-${name}`, id: `${st.uid}-${name}-${value}`, value: String(value), checked: String(value) === String(selected), 'data-vm-key': `${key}:${value}` });
    input.addEventListener('change', () => { if (input.checked) onPick(value, `${key}:${value}`); });
    fs.append(h('label', { for: `${st.uid}-${name}-${value}` }, input, label));
  }
  return fs;
}

function emptyState(view) {
  const go = h('button', { type: 'button', class: 'primary' }, 'Zur Verteilung');
  go.addEventListener('click', () => view.actions?.selectMonth?.(view.month));
  return h('div', { class: 'vm-months' },
    h('div', { class: 'card state-card vm-months-empty' },
      h('h2', {}, 'Noch keine Bereiche'),
      h('p', { class: 'muted' }, 'Die Monats-Matrix zeigt Bereiche in Zeilen und Monate in Spalten. Legen Sie zuerst in der Verteilung Bereiche an.'),
      h('div', { class: 'state-actions' }, go)));
}

function errorState() {
  return h('div', { class: 'vm-months' },
    h('div', { class: 'notice', 'data-kind': 'error', role: 'alert' }, 'Die Monats-Matrix konnte nicht berechnet werden. Die Daten sind unverändert. Prüfen Sie den gewählten Monat.'));
}

// ---------------------------------------------------------------- render

export function render(host, view) {
  const st = stateOf(host);
  st.view = view;
  const rerender = (focusKey) => { st.focusKey = focusKey; render(host, st.view); };

  // Fokus über das Neuzeichnen retten (Schlüssel am fokussierten Element).
  let restoreKey = st.focusKey || null;
  st.focusKey = null;
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  if (!restoreKey && active && typeof host.contains === 'function' && host.contains(active) && active.getAttribute) restoreKey = active.getAttribute('data-vm-key');

  if (!isMonth(view?.month)) { host.replaceChildren(errorState()); return; }
  const todayMonth = String(view.today || '').slice(0, 7);
  let grid;
  try {
    grid = computeMonthGrid(view.data, shiftMonth(view.month, -LOOKBACK[st.count]), st.count);
  } catch {
    host.replaceChildren(errorState());
    return;
  }
  if (!grid.rows.length) { host.replaceChildren(emptyState(view)); return; }

  const reg = new Map();
  const register = (key, node) => { node.setAttribute('data-vm-key', key); reg.set(key, node); return node; };
  const isFuture = (m) => isMonth(todayMonth) && m > todayMonth;
  const isRunning = (m) => m === todayMonth;
  const actions = view.actions || {};
  const nCols = grid.months.length;
  const nRows = grid.rows.length;
  const cells = [];

  // Kopfzeile: Titel + Anzeige- und Zeitraumwahl
  const modes = radioGroup(st, host, { legend: 'Anzeige', name: 'mode', options: MODE_OPTIONS, selected: st.mode, key: 'mode', onPick: (value, key) => { st.mode = value; rerender(key); } });
  const periods = radioGroup(st, host, { legend: 'Zeitraum', name: 'count', options: PERIOD_OPTIONS.map((n) => [n, `${n} Monate`]), selected: st.count, key: 'count', onPick: (value, key) => { st.count = Number(value); st.cell = null; rerender(key); } });
  const captionId = `${st.uid}-caption`;
  const hintId = `${st.uid}-hint`;
  const toolbar = h('div', { class: 'vm-months-toolbar' }, h('h2', { id: `${st.uid}-h` }, 'Bereiche × Monate'), h('div', { class: 'vm-months-controls' }, modes, periods));

  // Tabellenkopf
  const head = h('tr', {}, h('th', { scope: 'col' }, 'Bereich'));
  grid.months.forEach((m, i) => {
    const total = grid.monthTotals[i];
    const current = m === view.month;
    const btn = h('button', { type: 'button', class: 'vm-month-btn', 'aria-current': current ? 'true' : null }, monthShort(m), vh(`: ${monthLong(m)} in der Verteilung öffnen`));
    register(`month:${m}`, btn);
    btn.addEventListener('click', () => actions.selectMonth?.(m));
    const parts = [isFuture(m) ? 'kommend' : isRunning(m) ? 'läuft' : null, total.availableCents === null ? 'kein Betrag' : null].filter(Boolean);
    head.append(h('th', { scope: 'col', class: 'vm-num', 'aria-current': current ? 'true' : null }, btn, parts.length ? h('div', { class: 'muted vm-months-sub' }, parts.join(' · ')) : null));
  });
  head.append(h('th', { scope: 'col', class: 'vm-num vm-months-sum' }, 'Summe'));

  // Zeilen
  const body = h('tbody', {});
  grid.rows.forEach((row, r) => {
    const tr = h('tr', {}, h('th', { scope: 'row' }, row.name, h('div', { class: 'muted' }, AREA_KIND_LABELS[row.kind] || '')));
    const rowCells = [];
    row.cells.forEach((cell, c) => {
      const empty = cell.plannedCents === 0;
      const td = h('td', {
        class: 'vm-num vm-months-cell', tabindex: '-1', 'data-vm-row': r, 'data-vm-col': c, 'data-current': cell.month === view.month ? 'true' : null,
        'data-empty': empty ? 'true' : null, 'data-month': cell.month, 'data-area': row.areaId,
      }, cellContent(st.mode, cell, { future: isFuture(cell.month), sum: false }));
      register(`cell:${r}:${c}`, td);
      rowCells.push(td);
      tr.append(td);
    });
    cells.push(rowCells);
    const partial = row.cells.some((cell) => cell.partial);
    tr.append(h('td', { class: 'vm-num vm-months-sum' }, cellContent(st.mode, { plannedCents: row.totals.plannedCents, actualCents: row.totals.actualCents, restCents: row.totals.restCents, partial }, { future: false, sum: true })));
    body.append(tr);
  });

  // Spaltensummen (Fußzeilen)
  const foot = h('tfoot', {});
  const footRow = (label, render1, sumNode) => {
    const tr = h('tr', {}, h('th', { scope: 'row', 'data-sum': 'true' }, label));
    grid.monthTotals.forEach((t) => tr.append(h('td', { class: 'vm-num', 'data-current': t.month === view.month ? 'true' : null }, render1(t))));
    tr.append(h('td', { class: 'vm-num vm-months-sum' }, sumNode ?? ''));
    foot.append(tr);
  };
  footRow('Zur Verfügung', (t) => (t.availableCents === null ? h('span', { class: 'muted' }, 'nicht festgelegt') : text(euroText(t.availableCents))));
  footRow('Verplant', (t) => text(euroText(t.plannedCents)), text(euroText(grid.monthTotals.reduce((sum, t) => sum + t.plannedCents, 0))));
  footRow('Noch nicht verplant', (t) => (t.unallocatedCents === null ? aria('–') : t.unallocatedCents < 0 ? h('span', { class: 'vm-neg' }, aria('✕ '), text(euroText(t.unallocatedCents)), vh(' überplant')) : text(euroText(t.unallocatedCents))));
  // Nach „–“ für fehlenden Betrag folgt ein Screenreader-Text.
  foot.querySelectorAll?.('td');

  const caption = h('caption', { class: 'vh', id: captionId }, `Geplant, Ist und Rest je Bereich und Monat, ${monthLong(grid.months[0])} bis ${monthLong(grid.months[nCols - 1])}. Beträge in Euro.`);
  const table = h('table', { class: 'vm-matrix', role: 'grid', 'aria-readonly': 'true', 'aria-labelledby': captionId, 'aria-describedby': hintId }, caption, h('thead', {}, head), body, foot);
  const scroller = h('div', { class: 'vm-scroll', role: 'region', 'aria-label': 'Monats-Matrix, waagerecht scrollbar', tabindex: '0' }, table);

  // Rollender Tabindex und Tastatur im Zellenraster
  const defaultC = Math.max(0, grid.months.indexOf(view.month));
  let cur = st.cell && st.cell.r < nRows && st.cell.c < nCols ? st.cell : { r: 0, c: defaultC };
  cells[cur.r][cur.c].setAttribute('tabindex', '0');
  const moveTo = (r, c) => {
    const nr = Math.min(Math.max(r, 0), nRows - 1);
    const nc = Math.min(Math.max(c, 0), nCols - 1);
    cells[nr][nc].focus();
  };
  const activate = (r, c) => {
    const row = grid.rows[r];
    const cell = row.cells[c];
    if (cell.plannedCents > 0) actions.selectMonth?.(cell.month);
    else actions.addAllocation?.(row.areaId, cell.month);
  };
  cells.forEach((rowCells, r) => rowCells.forEach((td, c) => {
    td.addEventListener('focus', () => {
      cells[cur.r]?.[cur.c]?.setAttribute('tabindex', '-1');
      cur = { r, c };
      st.cell = cur;
      td.setAttribute('tabindex', '0');
    });
    td.addEventListener('click', () => activate(r, c));
    td.addEventListener('keydown', (event) => {
      const keys = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] };
      if (keys[event.key]) { event.preventDefault(); moveTo(r + keys[event.key][0], c + keys[event.key][1]); return; }
      if (event.key === 'Home') { event.preventDefault(); moveTo(event.ctrlKey ? 0 : r, 0); return; }
      if (event.key === 'End') { event.preventDefault(); moveTo(event.ctrlKey ? nRows - 1 : r, nCols - 1); return; }
      if (event.key === 'PageUp') { event.preventDefault(); moveTo(0, c); return; }
      if (event.key === 'PageDown') { event.preventDefault(); moveTo(nRows - 1, c); return; }
      if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') { event.preventDefault(); activate(r, c); }
    });
  }));

  const hint = h('p', { class: 'muted vm-months-hint', id: hintId },
    'Mit den Pfeiltasten bewegen Sie sich durch die Zellen. Die Eingabetaste öffnet den Monat in der Verteilung, bei einer leeren Zelle legt sie dort einen Posten an. ',
    'Ist ist nur für Posten mit Kategorie oder wiederkehrender Buchung belegt; Ziele, Umschläge und Posten ohne Verknüpfung zeigen „kein Beleg“. ',
    'Monate, die noch nicht begonnen haben, zeigen „offen“. Die Summe umfasst alle Monate des Zeitraums.');

  host.replaceChildren(h('div', { class: 'vm-months' }, toolbar, scroller, hint));

  const target = restoreKey ? reg.get(restoreKey) : null;
  if (target) target.focus();
}
