import { TODO_IDEAS, TODO_KIND, TODO_STATUS, TODO_UPDATED, fortschritt, naechsterSchritt, todoStrands } from '../core/todo.mjs';

// Der Bereich "TODO & Ideen" fuehrt durch die Iterationen: oben der naechste
// Schritt, darunter die Etappen mit Fortschritt und die Ideenliste. Der Bereich
// liest nur - Plan und Reihenfolge stehen im Repository
// (docs/receipts/UMSETZUNGSPLAN-2026-12-12.md, gepflegt in core/todo.mjs).

const el = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };

const STATUS_LABELS = Object.freeze({
  [TODO_STATUS.offen]: 'offen',
  [TODO_STATUS.laeuft]: 'in Arbeit',
  [TODO_STATUS.fertig]: 'fertig',
});
const STUFEN = Object.freeze({ L: 'leicht', M: 'mittel', S: 'schwer' });

function naechsterKasten() {
  const box = el('section', undefined, 'panel todo-next');
  box.setAttribute('aria-label', 'Nächster Schritt');
  const item = naechsterSchritt();
  if (!item) {
    box.append(el('p', 'Alle Schritte des Plans sind erledigt.', 'muted'));
    return box;
  }
  const heading = el('h3');
  heading.append(el('span', 'Nächster Schritt: ', 'muted'));
  heading.append(el('span', `${item.id} · ${item.title}`));
  if (item.stufe) heading.append(el('span', STUFEN[item.stufe] ?? item.stufe, 'badge'));
  box.append(heading);
  box.append(el('p', item.detail));
  return box;
}

function strangAbschnitt(strand) {
  const details = el('details', undefined, 'panel todo-strand');
  const stand = fortschritt(strand.id);
  // Offene Etappen sind aufgeklappt, erledigte eingeklappt.
  if (stand.fertig < stand.gesamt) details.open = true;
  const summary = el('summary');
  summary.append(el('span', strand.title, 'row-title'));
  summary.append(el('span', `${stand.fertig} von ${stand.gesamt} fertig`, 'muted'));
  if (strand.naechste) summary.append(el('span', 'nächste Iteration', 'badge'));
  details.append(summary);
  details.append(el('p', strand.summary, 'muted'));
  if (!strand.items.length) {
    details.append(el('p', 'Keine offenen Punkte.', 'muted'));
    return details;
  }
  const table = el('table', undefined, 'todo-table');
  const head = el('tr');
  for (const label of ['Punkt', 'Stufe', 'Status', 'Inhalt']) head.append(el('th', label));
  table.append(head);
  for (const item of strand.items) {
    const line = el('tr');
    if (item.status === TODO_STATUS.fertig) line.className = 'todo-done';
    const title = el('td');
    title.append(el('span', item.id, 'row-title'));
    if (item.kind === TODO_KIND.frage) title.append(el('span', TODO_KIND.frage, 'badge'));
    title.append(el('span', item.title, 'muted'));
    line.append(title);
    line.append(el('td', item.stufe ? (STUFEN[item.stufe] ?? item.stufe) : '–'));
    line.append(el('td', STATUS_LABELS[item.status] ?? item.status));
    line.append(el('td', item.detail));
    table.append(line);
  }
  details.append(table);
  return details;
}

function ideenAbschnitt() {
  const section = el('section', undefined, 'panel todo-ideas');
  section.append(el('h3', `Ideen (${TODO_IDEAS.length})`));
  const list = el('ul');
  for (const idea of TODO_IDEAS) {
    const row = el('li');
    row.append(el('span', idea.title, 'row-title'));
    row.append(el('span', ' – ' + idea.detail, 'muted'));
    list.append(row);
  }
  section.append(list);
  return section;
}

export function mount(container) {
  const root = el('section', undefined, 'stack todo-screen');
  root.append(el('h2', 'TODO & Ideen', 'screen-title'));
  root.append(el('p', `Stand ${TODO_UPDATED} · Plan: docs/receipts/UMSETZUNGSPLAN-2026-12-12.md`, 'muted'));
  root.append(naechsterKasten());
  for (const strand of todoStrands()) root.append(strangAbschnitt(strand));
  root.append(ideenAbschnitt());
  container.replaceChildren(root);
  return () => container.replaceChildren();
}
