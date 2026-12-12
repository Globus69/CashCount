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
    assert.deepEqual(groups, ['Erfassen', 'Buchungen', 'Auswerten', 'Planen', 'Einrichten']);
    const buttons = descendants(f.navigation)
      .filter(node => node.tagName === 'button')
      .map(node => node.textContent);
    assert.deepEqual(buttons, [
      'TODO & Ideen',
      'Neue Buchung', 'Belege', 'Kontoauszug',
      'Buchungen & Zuordnung', 'Erstattungen',
      'Auswertungen', 'Verträge & Fixkosten',
      'Monatsbudget', 'Verteilung', 'Umschläge', 'Ziele & Rücklagen', 'Prognose',
      'Kategorien', 'Einstellungen',
    ]);
  } finally { f.close(); }
});

test('TODO & Ideen steht getrennt ganz oben vor den Arbeitsbereichen', async () => {
  const f = fixture();
  try {
    await settle();
    const order = descendants(f.navigation);
    const separator = order.findIndex(node => node.className === 'nav-separator');
    const todo = order.findIndex(node => node.tagName === 'button' && node.textContent === 'TODO & Ideen');
    const erfassen = order.findIndex(node => node.tagName === 'button' && node.textContent === 'Neue Buchung');
    assert.ok(separator >= 0, 'die Trennlinie fehlt');
    assert.ok(todo >= 0 && todo < separator, 'TODO & Ideen steht vor der Trennlinie');
    assert.ok(erfassen > separator, 'die Arbeitsbereiche stehen dahinter');
    assert.equal(order.filter(node => node.tagName === 'button')[0].textContent, 'TODO & Ideen');
  } finally { f.close(); }
});
