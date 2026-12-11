import test from 'node:test';
import assert from 'node:assert/strict';

import { mountApp } from '../ui/main.mjs';
import { makeDocument, settle, descendants } from './acceptance/test-dom.mjs';

function fixture() {
  const { ids, document } = makeDocument();
  const previousDocument = globalThis.document;
  const previousNative = globalThis.cashCountNative;
  globalThis.document = document;
  globalThis.cashCountNative = { request: async (operation) => {
    if (operation === 'loadState') return null;
    if (operation === 'loadAccountConfig') return { additionalAccounts: [] };
    return null;
  } };
  const app = mountApp(document);
  return {
    app, navigation: ids.get('navigation'),
    close: () => { globalThis.document = previousDocument; globalThis.cashCountNative = previousNative; },
  };
}

test('Die linke Leiste ist nach Aufgaben gegliedert', async () => {
  const f = fixture();
  try {
    await settle();
    const groups = descendants(f.navigation)
      .filter(node => node.className === 'nav-group')
      .map(node => node.textContent);
    assert.deepEqual(groups, ['Eingaben', 'Prüfen', 'Planen', 'Verwalten']);
    const buttons = descendants(f.navigation)
      .filter(node => node.tagName === 'button')
      .map(node => node.textContent);
    assert.deepEqual(buttons, [
      'Erfassen', 'Belege', 'Import',
      'Ausgaben', 'Auswertungen', 'Erstattungen', 'Verträge',
      'Budget', 'Verteilung', 'Umschläge', 'Ziele', 'Planung',
      'Kategorien', 'Einstellungen',
      'TODO',
    ]);
  } finally { f.close(); }
});

test('Das TODO steht getrennt hinter den Arbeitsbereichen', async () => {
  const f = fixture();
  try {
    await settle();
    const order = descendants(f.navigation);
    const separator = order.findIndex(node => node.className === 'nav-separator');
    const todo = order.findIndex(node => node.tagName === 'button' && node.textContent === 'TODO');
    const categories = order.findIndex(node => node.tagName === 'button' && node.textContent === 'Kategorien');
    assert.ok(separator >= 0, 'die Trennlinie fehlt');
    assert.ok(todo > separator, 'das TODO steht hinter der Trennlinie');
    assert.ok(categories < separator, 'die Arbeitsbereiche stehen davor');
  } finally { f.close(); }
});
