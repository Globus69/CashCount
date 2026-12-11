import { TODO_KIND, TODO_STATUS, TODO_UPDATED, todoStrands } from '../core/todo.mjs';

// Der Bereich "TODO" zeigt die Iterationsliste: was als Naechstes umgesetzt
// werden kann. Der Bereich liest nur - die Entscheidung und die Reihenfolge
// werden im Repository festgehalten (ITERATION.md, docs/).

const el = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };

const STATUS_LABELS = Object.freeze({
  [TODO_STATUS.offen]: 'offen',
  [TODO_STATUS.laeuft]: 'in Arbeit',
  [TODO_STATUS.fertig]: 'fertig',
});

export function mount(container) {
  const root = el('section', undefined, 'stack');
  root.append(el('h2', 'TODO — was als Nächstes kommt', 'screen-title'));
  root.append(el('p', `Stand ${TODO_UPDATED}. Die Reihenfolge und die Entscheidung stehen im Repository: ITERATION.md (Abschnitt „Neu“) und die Details je Strang in docs/.`, 'muted'));

  for (const strand of todoStrands()) {
    const section = el('section', undefined, 'panel stack');
    const heading = el('h3');
    heading.append(el('span', strand.title));
    if (strand.naechste) heading.append(el('span', 'nächste Iteration', 'badge'));
    section.append(heading);
    section.append(el('p', strand.summary, 'muted'));
    if (!strand.items.length) {
      section.append(el('p', 'Keine offenen Punkte.', 'muted'));
    }
    const table = el('table');
    const head = el('tr');
    for (const label of ['Punkt', 'Status', 'Inhalt']) head.append(el('th', label));
    table.append(head);
    for (const item of strand.items) {
      const line = el('tr');
      const title = el('td');
      title.append(el('span', item.id, 'row-title'));
      if (item.kind === TODO_KIND.frage) title.append(el('span', TODO_KIND.frage, 'badge'));
      title.append(el('span', item.title, 'muted'));
      line.append(title);
      line.append(el('td', STATUS_LABELS[item.status] ?? item.status));
      line.append(el('td', item.detail));
      table.append(line);
    }
    section.append(table);
    root.append(section);
  }

  container.replaceChildren(root);
  return () => container.replaceChildren();
}
