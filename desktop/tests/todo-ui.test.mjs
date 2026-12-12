import test from 'node:test';
import assert from 'node:assert/strict';

import { mount } from '../ui/todo-ui.mjs';
import { TODO_IDEAS, TODO_ITEMS, TODO_STRANDS, fortschritt, naechsterSchritt, todoItemsOf, todoStrands } from '../core/todo.mjs';

class Node {
  constructor(tag = 'div') { this.tagName = tag; this.children = []; this.listeners = {}; this.value = ''; this.disabled = false; this.textContent = ''; this.className = ''; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(name, fn) { this.listeners[name] = fn; }
  setAttribute(name, value) { this[name] = value; }
}
const all = (root, tag) => [root, ...root.children.flatMap(child => all(child, tag))].filter(node => node.tagName === tag);
const text = root => [root.textContent, ...root.children.map(text)].join(' ');

test('Die Iterationsliste traegt alle Straenge und Punkte', () => {
  assert.ok(TODO_STRANDS.length >= 3);
  assert.ok(TODO_ITEMS.length >= 10);
  for (const strand of TODO_STRANDS) {
    const items = todoItemsOf(strand.id);
    assert.ok(items.length > 0, `der Strang ${strand.id} hat Punkte`);
    for (const item of items) assert.equal(item.strand, strand.id);
  }
  assert.equal(todoStrands().length, TODO_STRANDS.length);
});

test('Der Bereich zeigt naechsten Schritt, Etappen mit Fortschritt und Ideen', () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node();
  const cleanup = mount(root);
  const screen = text(root);
  assert.match(screen, /TODO & Ideen/);
  assert.match(screen, /Nächster Schritt:/);
  assert.match(screen, new RegExp(naechsterSchritt().id.replace('.', '\\.')));
  assert.match(screen, /Etappe 0 · Aufräumen und Fehler/);
  assert.match(screen, /Etappe 7 · Auswertungen/);
  assert.match(screen, /\d+ von \d+ fertig/);
  assert.match(screen, /nächste Iteration/);
  assert.match(screen, /Kompakteres Layout/);
  assert.match(screen, /Linkes Menü neu ordnen/);
  assert.match(screen, /Apple-Entwicklerkonto/);
  assert.match(screen, /Revolut-CSV-Import/);
  assert.match(screen, new RegExp('Ideen \\(' + TODO_IDEAS.length + '\\)'));
  assert.ok(all(root, 'details').length >= TODO_STRANDS.length);
  cleanup();
});

test('Der naechste Schritt ist der erste offene Planschritt, Fragen zaehlen nicht', () => {
  const next = naechsterSchritt();
  assert.ok(next);
  assert.notEqual(next.status, 'fertig');
  assert.notEqual(next.kind, 'Frage');
  const b0 = fortschritt('b0');
  assert.ok(b0.gesamt >= 6);
  assert.ok(b0.fertig >= 1);
});

test('Jeder Punkt nennt Titel, Detail und Status', () => {
  for (const item of TODO_ITEMS) {
    assert.equal(typeof item.id, 'string');
    assert.equal(typeof item.title, 'string');
    assert.equal(typeof item.detail, 'string');
    assert.ok(['offen', 'in Arbeit', 'fertig'].includes(item.status));
    if (item.stufe !== undefined) assert.ok(['L', 'M', 'S'].includes(item.stufe));
  }
});
