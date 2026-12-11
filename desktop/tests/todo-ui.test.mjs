import test from 'node:test';
import assert from 'node:assert/strict';

import { mount } from '../ui/todo-ui.mjs';
import { TODO_ITEMS, TODO_STRANDS, todoItemsOf, todoStrands } from '../core/todo.mjs';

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

test('Der Bereich zeigt die Straenge, ihre Punkte und den Status', () => {
  globalThis.document = { createElement: tag => new Node(tag) };
  const root = new Node();
  const cleanup = mount(root);
  const screen = text(root);
  assert.match(screen, /TODO — was als Nächstes kommt/);
  assert.match(screen, /Belegerfassung per Kamera/);
  assert.match(screen, /nächste Iteration/);
  assert.match(screen, /Apple-Entwicklerkonto/);
  assert.match(screen, /Revolut-CSV-Import/);
  assert.match(screen, /Datenmodell \+ Vertrag \+ Migration \+ Tests/);
  assert.match(screen, /in Arbeit/);
  assert.ok(all(root, 'table').length >= TODO_STRANDS.length);
  cleanup();
});

test('Jeder Punkt nennt Titel, Detail und Status', () => {
  for (const item of TODO_ITEMS) {
    assert.equal(typeof item.id, 'string');
    assert.equal(typeof item.title, 'string');
    assert.equal(typeof item.detail, 'string');
    assert.ok(['offen', 'in Arbeit', 'fertig'].includes(item.status));
  }
});
