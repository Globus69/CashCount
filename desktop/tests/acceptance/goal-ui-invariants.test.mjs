import test from 'node:test';
import assert from 'node:assert/strict';
import { mount } from '../../ui/goals-ui.mjs';
import { createEmptyDesktopData, normalizeDesktopData } from '../../core/model.mjs';
import { TestNode, descendants, button, field, makeDocument } from './test-dom.mjs';

const TODAY = '2026-12-09';

function fixture({ openingCents = 0, futureTransaction = null, withGoal = true } = {}) {
  const raw = createEmptyDesktopData();
  raw.ledger.accounts.push({ id: 'synthetic-bank', name: 'Synthetische Bank', startBalanceCents: openingCents });
  raw.ledger.categories.push(
    { id: 'synthetic-cost', name: 'Synthetische Jahreskosten', type: 'expense' },
    { id: 'synthetic-income', name: 'Synthetische Einnahmen', type: 'income' },
  );
  if (futureTransaction) raw.ledger.transactions.push(futureTransaction);
  if (withGoal) {
    raw.goals.push({ id: 'synthetic-goal', purposeId: 'synthetic-purpose', name: 'Jahresziel',
      targetCents: 8_000, monthlyContributionCents: 666, assignments: [] });
    raw.envelopes.settings = { fundingAccountIds: ['synthetic-bank'], overdraft: 'reject' };
    raw.envelopes.buckets.push({ id: 'synthetic-bucket', name: 'Synthetische Rücklage',
      categoryIds: ['synthetic-cost'], goalId: 'synthetic-goal' });
    raw.envelopes.allocations.push({ id: 'synthetic-allocation', month: '2026-12',
      bucketId: 'synthetic-bucket', amountCents: 8_000 });
  }
  let data = normalizeDesktopData(raw);
  const ledgerBytes = JSON.stringify(data.ledger);
  const { document } = makeDocument();
  const previousDocument = globalThis.document;
  globalThis.document = document;
  const subscribers = new Set();
  const container = new TestNode('main');
  const ctx = {
    getData: () => structuredClone(data),
    updateData: async next => {
      data = normalizeDesktopData(next);
      for (const listener of subscribers) listener();
      return structuredClone(data);
    },
    today: () => TODAY,
    notify: () => {},
    nativeRequest: async () => { throw new Error('Unerwarteter nativer Aufruf'); },
    subscribe: listener => { subscribers.add(listener); return () => subscribers.delete(listener); },
  };
  let cleanup;
  return {
    container, ctx,
    mount() { cleanup = mount(container, ctx); },
    get data() { return data; },
    assertLedgerUnchanged() { assert.equal(JSON.stringify(data.ledger), ledgerBytes, 'Ledger muss bytegleich bleiben'); },
    close() { cleanup?.(); globalThis.document = previousDocument; },
  };
}

function goalCard(container) {
  const card = descendants(container).find(node => node.tagName === 'article' && node.textContent.includes('Jahresziel'));
  assert.ok(card, 'Gerenderte Zielkarte fehlt');
  return card;
}

function metric(card, label) {
  const terms = descendants(card).filter(node => node.tagName === 'dt');
  const term = terms.find(node => node.textContent === label);
  assert.ok(term, `Zielkennzahl fehlt: ${label}`);
  const value = term.parentNode.children[term.parentNode.children.indexOf(term) + 1];
  assert.equal(value.tagName, 'dd');
  return value.textContent;
}

test('future income on 20 December cannot prove goal coverage on 9 December', () => {
  const app = fixture({ futureTransaction: { id: 'future-income', date: '2026-12-20', type: 'income',
    amountCents: 10_000, accountId: 'synthetic-bank', categoryId: 'synthetic-income' } });
  try {
    app.mount();
    assert.equal(metric(goalCard(app.container), 'Durch Umschlag für dieses Ziel nachgewiesen'), '0,00 €');
    app.assertLedgerUnchanged();
  } finally { app.close(); }
});

test('future expense on 20 December cannot reduce the goal coverage shown for 9 December', () => {
  const app = fixture({ openingCents: 10_000, futureTransaction: { id: 'future-expense',
    date: '2026-12-20', type: 'expense', amountCents: 7_000,
    accountId: 'synthetic-bank', categoryId: 'synthetic-cost' } });
  try {
    app.mount();
    assert.equal(metric(goalCard(app.container), 'Durch Umschlag für dieses Ziel nachgewiesen'), '80,00 €');
    app.assertLedgerUnchanged();
  } finally { app.close(); }
});

test('annual goal of 100 cents shows the exact last installment instead of silently claiming twelve times 8 cents', async () => {
  const app = fixture({ withGoal: false });
  try {
    app.mount();
    const name = field(app.container, 'Name');
    const amount = field(app.container, 'Jahreskosten / Zielbetrag in Euro');
    assert.ok(name && amount, 'Zielformular fehlt');
    name.value = 'Jahresziel'; amount.value = '1,00';
    const create = button(app.container, 'Ziel anlegen');
    assert.ok(create, 'Anlegen-Aktion fehlt');
    await create.fire('click');
    assert.equal(app.data.goals[0]?.targetCents, 100);
    const card = goalCard(app.container);
    assert.match(card.textContent, /0,08\s*€/);
    assert.match(card.textContent, /0,12\s*€/, 'Centgenauer Restmonat von 12 Cent muss sichtbar sein');
    app.assertLedgerUnchanged();
  } finally { app.close(); }
});
