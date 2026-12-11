import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';
import { mount } from '../ui/expenses-ui.mjs';
import { TestNode, button, descendants, field, find, makeDocument, settle } from './acceptance/test-dom.mjs';

function createFixture({ empty = false, failUpdate = false } = {}) {
  const data = createEmptyDesktopData();

  if (!empty) {
    data.ledger.accounts = [
      { id: 'acc-bank', name: 'Girokonto', startBalanceCents: 200000, order: 1 },
      { id: 'acc-cash', name: 'Bargeld', startBalanceCents: 50000, order: 2 },
    ];
    data.ledger.categories = [
      { id: 'cat-living', name: 'Haushalt', type: 'expense' },
      { id: 'cat-food', name: 'Lebensmittel', type: 'expense', parentId: 'cat-living' },
      { id: 'cat-mobility', name: 'Mobilität', type: 'expense' },
      { id: 'cat-rent', name: 'Miete', type: 'expense' },
      { id: 'cat-income', name: 'Gehalt & Erstattung', type: 'income' },
    ];
    data.ledger.recurring = [
      {
        id: 'rec-rent',
        type: 'expense',
        amountCents: 80000,
        accountId: 'acc-bank',
        categoryId: 'cat-rent',
        interval: 'monthly',
        startDate: '2026-01-01',
        anchorDay: 1,
        active: true,
      },
    ];
    data.ledger.transactions = [
      {
        id: 'tx-food',
        date: '2026-03-05',
        type: 'expense',
        amountCents: 10000,
        accountId: 'acc-cash',
        categoryId: 'cat-food',
        note: 'Wocheneinkauf Markt',
      },
      {
        id: 'tx-mobility',
        date: '2026-03-10',
        type: 'expense',
        amountCents: 6000,
        accountId: 'acc-bank',
        categoryId: 'cat-mobility',
        note: 'Bahnticket Dienstreise',
      },
      {
        id: 'tx-rent',
        date: '2026-03-01',
        type: 'expense',
        amountCents: 80000,
        accountId: 'acc-bank',
        categoryId: 'cat-rent',
        recurringId: 'rec-rent',
        note: 'Kaltmiete März',
      },
      {
        id: 'tx-income',
        date: '2026-03-12',
        type: 'income',
        amountCents: 5000,
        accountId: 'acc-bank',
        categoryId: 'cat-income',
        note: 'Teil-Erstattung Einkauf',
      },
      {
        id: 'tx-april',
        date: '2026-04-03',
        type: 'expense',
        amountCents: 4500,
        accountId: 'acc-cash',
        categoryId: 'cat-food',
        note: 'April-Einkauf',
      },
    ];
    data.envelopes = {
      settings: { fundingAccountIds: ['acc-bank', 'acc-cash'], overdraft: 'reject' },
      buckets: [
        { id: 'env-food', name: 'Essen-Umschlag', categoryIds: ['cat-food'] },
      ],
      allocations: [],
    };
    data.plans = {
      events: [
        {
          id: 'plan-mob',
          date: '2026-03-10',
          amountCents: 6000,
          type: 'expense',
          accountId: 'acc-bank',
          categoryId: 'cat-mobility',
          note: 'Reiseplanung',
        },
      ],
      links: [
        {
          id: 'link-mob',
          eventId: 'plan-mob',
          transactionId: 'tx-mobility',
          amountCents: 6000,
        },
      ],
    };
    data.refunds = [
      {
        id: 'ref-food',
        expenseTransactionId: 'tx-food',
        refundTransactionId: 'tx-income',
        amountCents: 2500,
      },
    ];
    data.annotations = [
      {
        transactionId: 'tx-food',
        costType: 'variable',
        scope: 'private',
        merchant: 'REWE',
        location: 'Berlin',
        tags: ['bio', 'woche'],
        note: 'Mit Erstattung geteilt',
      },
      {
        transactionId: 'tx-rent',
        costType: 'fixed',
        scope: 'private',
        merchant: 'Hausverwaltung',
        location: 'Berlin',
        tags: ['wohnung'],
      },
    ];
  }

  let state = normalizeDesktopData(data);
  let updateCalls = 0;
  let shouldFail = failUpdate;
  const listeners = new Set();
  const notices = [];

  const { document } = makeDocument();
  const previousDocument = globalThis.document;
  globalThis.document = document;

  const container = new TestNode('div');
  const ctx = {
    getData: () => structuredClone(state),
    updateData: async (next) => {
      updateCalls += 1;
      if (shouldFail) {
        throw new Error('Speichern fehlgeschlagen (Test)');
      }
      state = normalizeDesktopData(next);
      for (const listener of [...listeners]) listener();
      return structuredClone(state);
    },
    today: () => '2026-03-20',
    notify: (message, kind = 'info') => notices.push({ message, kind }),
    nativeRequest: async () => {
      throw new Error('Keine native Anfrage erwartet');
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  return {
    container,
    ctx,
    notices,
    listeners,
    get state() { return state; },
    get updateCalls() { return updateCalls; },
    set failUpdate(value) { shouldFail = value; },
    triggerExternalUpdate(mutator) {
      const next = structuredClone(state);
      mutator(next);
      state = normalizeDesktopData(next);
      for (const listener of [...listeners]) listener();
    },
    teardown() {
      globalThis.document = previousDocument;
    },
  };
}

const cards = (root) => descendants(root).filter((node) => node.tagName === 'article' && node.className === 'expense-card');
const groups = (root) => descendants(root).filter((node) => node.tagName === 'section' && node.className === 'expense-group');
const cardIds = (root) => cards(root).map((node) => node.dataset.transactionId);
const findById = (root, id) => descendants(root).find((node) => node.id === id);

test('editing another annotation field and using suggestions preserves tags containing commas and quotes', async () => {
  const f = createFixture();
  try {
    const originalTags = ['Obst, Gemüse', 'Aktion "Bio"'];
    f.triggerExternalUpdate(next => { next.annotations[0].tags = originalTags; });
    const cleanup = mount(f.container, f.ctx);
    const foodCard = cards(f.container).find(c => c.dataset.transactionId === 'tx-food');
    await button(foodCard, 'Bearbeiten').fire('click');
    const editor = find(f.container, 'form', n => n.className === 'inline-editor');
    const tagChips = descendants(editor).find(n => n.dataset?.suggestions === 'tags');
    await button(tagChips, 'wohnung').fire('click');
    findById(editor, 'exp-edit-note').value = 'Nur die Notiz geändert';
    await findById(editor, 'exp-edit-note').fire('input');
    await button(editor, 'Zuordnung speichern').fire('click');
    assert.deepEqual(f.state.annotations.find(a => a.transactionId === 'tx-food').tags, [...originalTags, 'wohnung']);
    assert.equal(f.state.annotations.find(a => a.transactionId === 'tx-food').note, 'Nur die Notiz geändert');
    cleanup();
  } finally { f.teardown(); }
});

test('unfinished quoted tag keeps the draft editable and cannot be saved', async () => {
  const f = createFixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    await button(cards(f.container).find(c => c.dataset.transactionId === 'tx-food'), 'Bearbeiten').fire('click');
    let editor = find(f.container, 'form', n => n.className === 'inline-editor');
    findById(editor, 'exp-edit-tags').value = '"Obst, Gemüse';
    await findById(editor, 'exp-edit-tags').fire('input');
    const tagChips = descendants(editor).find(n => n.dataset?.suggestions === 'tags');
    await button(tagChips, 'wohnung').fire('click');
    assert.equal(findById(editor, 'exp-edit-tags').value, '"Obst, Gemüse');
    await button(editor, 'Zuordnung speichern').fire('click');
    assert.equal(f.updateCalls, 0);
    editor = find(f.container, 'form', n => n.className === 'inline-editor');
    assert.equal(findById(editor, 'exp-edit-tags').value, '"Obst, Gemüse');
    assert.match(editor.textContent, /Anführungszeichen/);
    findById(editor, 'exp-edit-tags').value = '"Obst, Gemüse"';
    await findById(editor, 'exp-edit-tags').fire('input');
    await button(editor, 'Zuordnung speichern').fire('click');
    assert.deepEqual(f.state.annotations.find(a => a.transactionId === 'tx-food').tags, ['Obst, Gemüse']);
    cleanup();
  } finally { f.teardown(); }
});

test('default shows only expenses in current month, switches to income and all, and never calls updateData on render', async () => {
  const f = createFixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    assert.equal(f.updateCalls, 0);

    // Default: March 2026 expenses only (tx-rent, tx-food, tx-mobility — sorted date_desc)
    assert.deepEqual(cardIds(f.container), ['tx-mobility', 'tx-food', 'tx-rent']);
    assert.equal(findById(f.container, 'exp-filter-flow').value, 'expense');
    assert.match(f.container.textContent, /Brutto-Ausgaben960,00 €/);
    assert.match(f.container.textContent, /Erstattungen25,00 €/);
    assert.match(f.container.textContent, /Netto-Ausgaben935,00 €/);
    assert.match(f.container.textContent, /Unklassifiziert1/);
    assert.doesNotMatch(f.container.textContent, /Teil-Erstattung Einkauf/);

    // Switch to income via quick flow button
    await button(f.container, 'Einnahmen').fire('click');
    assert.deepEqual(cardIds(f.container), ['tx-income']);
    assert.equal(findById(f.container, 'exp-filter-flow').value, 'income');
    assert.match(f.container.textContent, /Einnahmen50,00 €/);

    // Switch to all via select
    const flowSelect = findById(f.container, 'exp-filter-flow');
    flowSelect.value = 'all';
    await flowSelect.fire('change');
    assert.deepEqual(cardIds(f.container), ['tx-income', 'tx-mobility', 'tx-food', 'tx-rent']);
    assert.match(f.container.textContent, /Einnahmen50,00 €/);

    // Switch to all months -> includes April expense too
    await button(f.container, 'Alle Monate').fire('click');
    assert.deepEqual(cardIds(f.container), ['tx-april', 'tx-income', 'tx-mobility', 'tx-food', 'tx-rent']);

    // Still zero updateData calls across all renders and filter switches
    assert.equal(f.updateCalls, 0);

    cleanup();
    assert.equal(f.listeners.size, 0);
    assert.equal(f.container.children.length, 0);
  } finally {
    f.teardown();
  }
});

test('shows parameter badges for envelope, plan link, refund, recurring, category path, and notes', () => {
  const f = createFixture();
  try {
    const cleanup = mount(f.container, f.ctx);

    const foodCard = cards(f.container).find((c) => c.dataset.transactionId === 'tx-food');
    assert.ok(foodCard);
    assert.match(foodCard.textContent, /2026-03-05/);
    assert.match(foodCard.textContent, /Haushalt \/ Lebensmittel/);
    assert.match(foodCard.textContent, /Konto: Bargeld/);
    assert.match(foodCard.textContent, /Brutto: 100,00 €/);
    assert.match(foodCard.textContent, /Erstattung: −25,00 €/);
    assert.match(foodCard.textContent, /Netto: 75,00 €/);
    assert.match(foodCard.textContent, /Kostenart: Variabel/);
    assert.match(foodCard.textContent, /Bereich: Privat/);
    assert.match(foodCard.textContent, /Geschäft: REWE/);
    assert.match(foodCard.textContent, /Ort: Berlin/);
    assert.match(foodCard.textContent, /#bio/);
    assert.match(foodCard.textContent, /#woche/);
    assert.match(foodCard.textContent, /Umschlag: Essen-Umschlag/);
    assert.match(foodCard.textContent, /Erstattungsbezug: 25,00 €/);
    assert.match(foodCard.textContent, /Original-Notiz: Wocheneinkauf Markt/);
    assert.match(foodCard.textContent, /Desktop-Notiz: Mit Erstattung geteilt/);

    const mobCard = cards(f.container).find((c) => c.dataset.transactionId === 'tx-mobility');
    assert.ok(mobCard);
    assert.match(mobCard.textContent, /Unklassifiziert/);
    assert.match(mobCard.textContent, /Planposten-Abgleich: 60,00 € · Reiseplanung/);

    const rentCard = cards(f.container).find((c) => c.dataset.transactionId === 'tx-rent');
    assert.ok(rentCard);
    assert.match(rentCard.textContent, /Wiederkehrend/);
    assert.match(rentCard.textContent, /Kostenart: Fix/);

    assert.equal(f.updateCalls, 0);
    cleanup();
  } finally {
    f.teardown();
  }
});

test('multifilters (search, costType, scope, merchant, location, tag, unclassified, envelope, sort) and grouping with gross/refund/net', async () => {
  const f = createFixture();
  try {
    const cleanup = mount(f.container, f.ctx);

    // Search filter
    const search = findById(f.container, 'exp-filter-search');
    search.value = 'dienstreise';
    await search.fire('input');
    assert.deepEqual(cardIds(f.container), ['tx-mobility']);

    // Reset filters
    await button(f.container, 'Filter zurücksetzen').fire('click');
    assert.deepEqual(cardIds(f.container), ['tx-mobility', 'tx-food', 'tx-rent']);

    // CostType filter: fixed
    const costFilter = findById(f.container, 'exp-filter-cost-type');
    costFilter.value = 'fixed';
    await costFilter.fire('change');
    assert.deepEqual(cardIds(f.container), ['tx-rent']);

    // CostType filter: none (Ohne Kostenart)
    costFilter.value = 'none';
    await costFilter.fire('change');
    assert.deepEqual(cardIds(f.container), ['tx-mobility']);
    await button(f.container, 'Filter zurücksetzen').fire('click');

    // Scope filter: private
    const scopeFilter = findById(f.container, 'exp-filter-scope');
    scopeFilter.value = 'private';
    await scopeFilter.fire('change');
    assert.deepEqual(cardIds(f.container), ['tx-food', 'tx-rent']);
    await button(f.container, 'Filter zurücksetzen').fire('click');

    // Merchant filter
    const merchantFilter = findById(f.container, 'exp-filter-merchant');
    merchantFilter.value = 'REWE';
    await merchantFilter.fire('change');
    assert.deepEqual(cardIds(f.container), ['tx-food']);
    await button(f.container, 'Filter zurücksetzen').fire('click');

    // Location filter
    const locationFilter = findById(f.container, 'exp-filter-location');
    locationFilter.value = 'Berlin';
    await locationFilter.fire('change');
    assert.deepEqual(cardIds(f.container), ['tx-food', 'tx-rent']);
    await button(f.container, 'Filter zurücksetzen').fire('click');

    // Tag filter
    const tagFilter = findById(f.container, 'exp-filter-tag');
    tagFilter.value = 'bio';
    await tagFilter.fire('change');
    assert.deepEqual(cardIds(f.container), ['tx-food']);
    await button(f.container, 'Filter zurücksetzen').fire('click');

    // Envelope filter
    const envFilter = findById(f.container, 'exp-filter-envelope');
    envFilter.value = 'env-food';
    await envFilter.fire('change');
    assert.deepEqual(cardIds(f.container), ['tx-food']);
    await button(f.container, 'Filter zurücksetzen').fire('click');

    // Unclassified only checkbox
    const unclassified = findById(f.container, 'exp-filter-unclassified');
    unclassified.checked = true;
    await unclassified.fire('change');
    assert.deepEqual(cardIds(f.container), ['tx-mobility']);
    await button(f.container, 'Filter zurücksetzen').fire('click');

    // Sorting: amount ascending
    const sortFilter = findById(f.container, 'exp-filter-sort-by');
    sortFilter.value = 'amount_asc';
    await sortFilter.fire('change');
    assert.deepEqual(cardIds(f.container), ['tx-mobility', 'tx-food', 'tx-rent']);

    // Grouping by location -> Berlin (gross 900, refund 25, net 875) + Ohne Ort (gross 60, refund 0, net 60)
    const groupFilter = findById(f.container, 'exp-filter-group-by');
    groupFilter.value = 'location';
    await groupFilter.fire('change');
    const groupedSections = groups(f.container);
    assert.equal(groupedSections.length, 2);
    assert.match(groupedSections[0].textContent, /Berlin · 2 Buchungen/);
    assert.match(groupedSections[0].textContent, /Brutto: 900,00 €/);
    assert.match(groupedSections[0].textContent, /Erstattung: 25,00 €/);
    assert.match(groupedSections[0].textContent, /Netto: 875,00 €/);
    assert.match(groupedSections[1].textContent, /Ohne Ort · 1 Buchung/);
    assert.match(groupedSections[1].textContent, /Brutto: 60,00 €/);
    assert.match(groupedSections[1].textContent, /Netto: 60,00 €/);

    assert.equal(f.updateCalls, 0);
    cleanup();
  } finally {
    f.teardown();
  }
});

test('inline single-item annotation: save with suggestion chips, cancel, clear, and keep ledger intact', async () => {
  const f = createFixture();
  const originalLedger = structuredClone(f.state.ledger);
  try {
    const cleanup = mount(f.container, f.ctx);

    // Open inline editor on unclassified tx-mobility
    const mobCard = cards(f.container).find((c) => c.dataset.transactionId === 'tx-mobility');
    assert.ok(mobCard);
    const assignBtn = button(mobCard, 'Zuordnen');
    assert.ok(assignBtn);
    await assignBtn.fire('click');

    // Only one inline editor exists (no bulk assignment)
    const editors = descendants(f.container).filter((n) => n.tagName === 'form' && n.className === 'inline-editor');
    assert.equal(editors.length, 1);
    const editor = editors[0];

    // Verify datalists exist with suggestions
    const merchantDatalist = findById(editor, 'exp-datalist-merchants');
    assert.ok(merchantDatalist);
    assert.ok(merchantDatalist.children.some((opt) => opt.value === 'REWE'));

    // Select costType, scope, click location chip ("Berlin"), enter merchant, toggle tag chips
    const costSelect = findById(editor, 'exp-edit-cost-type');
    costSelect.value = 'one_off';
    await costSelect.fire('change');

    const scopeSelect = findById(editor, 'exp-edit-scope');
    scopeSelect.value = 'business';
    await scopeSelect.fire('change');

    const merchantInput = findById(editor, 'exp-edit-merchant');
    merchantInput.value = 'Deutsche Bahn';
    await merchantInput.fire('input');

    const locationChips = descendants(editor).find((n) => n.dataset?.suggestions === 'location');
    assert.ok(locationChips);
    const berlinChip = button(locationChips, 'Berlin');
    assert.ok(berlinChip);
    await berlinChip.fire('click');
    assert.equal(findById(editor, 'exp-edit-location').value, 'Berlin');
    assert.equal(berlinChip.attributes['aria-pressed'], 'true');

    // Add two tag chips ("bio" + "woche"), then remove "bio" via chip click
    const tagChips = descendants(editor).find((n) => n.dataset?.suggestions === 'tags');
    assert.ok(tagChips);
    const bioChip = button(tagChips, 'bio');
    const wocheChip = button(tagChips, 'woche');
    await bioChip.fire('click');
    await wocheChip.fire('click');
    assert.equal(findById(editor, 'exp-edit-tags').value, 'bio, woche');
    await bioChip.fire('click');
    assert.equal(findById(editor, 'exp-edit-tags').value, 'woche');
    assert.equal(bioChip.attributes['aria-pressed'], 'false');
    assert.equal(wocheChip.attributes['aria-pressed'], 'true');

    const noteInput = findById(editor, 'exp-edit-note');
    noteInput.value = 'Kundenbesuch';
    await noteInput.fire('input');

    // Save annotation
    await button(editor, 'Zuordnung speichern').fire('click');
    await settle();

    assert.equal(f.updateCalls, 1);
    assert.deepEqual(f.state.ledger, originalLedger);
    const saved = f.state.annotations.find((a) => a.transactionId === 'tx-mobility');
    assert.deepEqual(saved, {
      transactionId: 'tx-mobility',
      costType: 'one_off',
      scope: 'business',
      merchant: 'Deutsche Bahn',
      location: 'Berlin',
      tags: ['woche'],
      note: 'Kundenbesuch',
    });
    assert.equal(f.notices.at(-1)?.kind, 'info');
    // Editor closed after save
    assert.equal(descendants(f.container).filter((n) => n.className === 'inline-editor').length, 0);

    // Open editor again -> button now says "Bearbeiten", cancel discards draft without updateData
    const updatedMobCard = cards(f.container).find((c) => c.dataset.transactionId === 'tx-mobility');
    await button(updatedMobCard, 'Bearbeiten').fire('click');
    const editor2 = find(f.container, 'form', (n) => n.className === 'inline-editor');
    assert.ok(editor2);
    const merchantInput2 = findById(editor2, 'exp-edit-merchant');
    merchantInput2.value = 'Verworfener Entwurf';
    await merchantInput2.fire('input');
    await button(editor2, 'Abbrechen').fire('click');
    assert.equal(f.updateCalls, 1);
    assert.equal(f.state.annotations.find((a) => a.transactionId === 'tx-mobility')?.merchant, 'Deutsche Bahn');

    // Open again and clear annotation ("Zuordnung leeren")
    const mobCard3 = cards(f.container).find((c) => c.dataset.transactionId === 'tx-mobility');
    await button(mobCard3, 'Bearbeiten').fire('click');
    const editor3 = find(f.container, 'form', (n) => n.className === 'inline-editor');
    await button(editor3, 'Zuordnung leeren').fire('click');
    await settle();

    assert.equal(f.updateCalls, 2);
    assert.equal(f.state.annotations.find((a) => a.transactionId === 'tx-mobility'), undefined);
    assert.deepEqual(f.state.ledger, originalLedger);
    assert.equal(descendants(f.container).filter((n) => n.className === 'inline-editor').length, 0);

    cleanup();
  } finally {
    f.teardown();
  }
});

test('inline single-item assignment changes the category of the booking', async () => {
  const f = createFixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    const mobCard = cards(f.container).find((c) => c.dataset.transactionId === 'tx-mobility');
    assert.ok(mobCard);
    await button(mobCard, 'Zuordnen').fire('click');
    const editor = find(f.container, 'form', (n) => n.className === 'inline-editor');
    assert.ok(editor);
    const categorySelect = field(editor, 'Kategorie');
    assert.ok(categorySelect, 'die Zuordnung fragt die Kategorie ab');
    categorySelect.value = 'cat-rent';
    await categorySelect.fire('change');
    await button(editor, 'Zuordnung speichern').fire('click');
    await settle();
    assert.equal(f.state.ledger.transactions.find((t) => t.id === 'tx-mobility').categoryId, 'cat-rent');
    assert.equal(descendants(f.container).filter((n) => n.className === 'inline-editor').length, 0);
    cleanup();
  } finally {
    f.teardown();
  }
});

test('save failure and validation error show alert and preserve editable draft', async () => {
  const f = createFixture({ failUpdate: true });
  try {
    const cleanup = mount(f.container, f.ctx);

    const mobCard = cards(f.container).find((c) => c.dataset.transactionId === 'tx-mobility');
    await button(mobCard, 'Zuordnen').fire('click');

    let editor = find(f.container, 'form', (n) => n.className === 'inline-editor');
    const tagsInput = findById(editor, 'exp-edit-tags');
    // Client-side validation error: tag > 40 chars
    tagsInput.value = 'a'.repeat(45);
    await tagsInput.fire('input');
    await button(editor, 'Zuordnung speichern').fire('click');
    await settle();

    assert.equal(f.updateCalls, 0);
    editor = find(f.container, 'form', (n) => n.className === 'inline-editor');
    assert.ok(editor, 'Editor muss bei Validierungsfehler offen bleiben');
    const validationAlert = find(editor, 'p', (n) => n.attributes.role === 'alert');
    assert.ok(validationAlert);
    assert.match(validationAlert.textContent, /höchstens 40 Zeichen/);
    assert.equal(findById(editor, 'exp-edit-tags').value, 'a'.repeat(45));
    assert.equal(findById(editor, 'exp-edit-tags').attributes['aria-invalid'], 'true');

    // Fix tag, set merchant, trigger persistence error
    findById(editor, 'exp-edit-tags').value = 'dienstreise';
    await findById(editor, 'exp-edit-tags').fire('input');
    findById(editor, 'exp-edit-merchant').value = 'FlixTrain';
    await findById(editor, 'exp-edit-merchant').fire('input');

    await button(editor, 'Zuordnung speichern').fire('click');
    await settle();

    assert.equal(f.updateCalls, 1);
    editor = find(f.container, 'form', (n) => n.className === 'inline-editor');
    assert.ok(editor, 'Editor muss bei Speicherfehler offen bleiben');
    const saveAlert = find(editor, 'p', (n) => n.attributes.role === 'alert');
    assert.ok(saveAlert);
    assert.match(saveAlert.textContent, /Speichern fehlgeschlagen/);
    assert.equal(findById(editor, 'exp-edit-merchant').value, 'FlixTrain');
    assert.equal(findById(editor, 'exp-edit-tags').value, 'dienstreise');

    // Recovery: saving succeeds without re-entering draft
    f.failUpdate = false;
    await button(editor, 'Zuordnung speichern').fire('click');
    await settle();

    assert.equal(f.updateCalls, 2);
    assert.equal(f.state.annotations.find((a) => a.transactionId === 'tx-mobility')?.merchant, 'FlixTrain');
    assert.equal(descendants(f.container).filter((n) => n.className === 'inline-editor').length, 0);

    cleanup();
  } finally {
    f.teardown();
  }
});

test('distinguishes empty ledger state from empty filter result and handles invalid month safely', async () => {
  const emptyFix = createFixture({ empty: true });
  try {
    const cleanup = mount(emptyFix.container, emptyFix.ctx);
    assert.match(emptyFix.container.textContent, /Noch keine Buchungen vorhanden/);
    assert.equal(emptyFix.updateCalls, 0);
    cleanup();
  } finally {
    emptyFix.teardown();
  }

  const f = createFixture();
  try {
    const cleanup = mount(f.container, f.ctx);

    const search = findById(f.container, 'exp-filter-search');
    search.value = 'nicht-vorhanden-xyz';
    await search.fire('input');
    assert.match(f.container.textContent, /Keine Buchungen für den aktiven Filter/);
    assert.equal(cards(f.container).length, 0);

    // Invalid month input triggers alert without crashing
    const monthInput = findById(f.container, 'exp-filter-month');
    monthInput.value = '2026-99';
    await monthInput.fire('change');
    const alert = find(f.container, 'p', (n) => n.attributes.role === 'alert');
    assert.ok(alert);
    assert.match(alert.textContent, /gültigen Monat/);

    // Reset via empty-state button restores default expenses
    await button(f.container, 'Filter zurücksetzen').fire('click');
    assert.deepEqual(cardIds(f.container), ['tx-mobility', 'tx-food', 'tx-rent']);

    // Month navigation forward -> April shows tx-april
    await button(f.container, 'Folgemonat →').fire('click');
    assert.deepEqual(cardIds(f.container), ['tx-april']);

    // Field labels work via test-dom field() helper
    assert.ok(field(f.container, 'Freitextsuche'));
    assert.ok(field(f.container, 'Flussart'));
    assert.ok(field(f.container, 'Gruppierung'));

    assert.equal(f.updateCalls, 0);
    cleanup();
  } finally {
    f.teardown();
  }
});

test('renders untrusted user strings strictly via textContent and survives external subscription updates', async () => {
  const f = createFixture();
  try {
    const cleanup = mount(f.container, f.ctx);

    // Open draft on tx-mobility
    const mobCard = cards(f.container).find((c) => c.dataset.transactionId === 'tx-mobility');
    await button(mobCard, 'Zuordnen').fire('click');
    const editor = find(f.container, 'form', (n) => n.className === 'inline-editor');
    findById(editor, 'exp-edit-merchant').value = '<img src=x onerror=alert(1)>';
    await findById(editor, 'exp-edit-merchant').fire('input');

    // External subscription update occurs (e.g. another annotation changed) -> draft stays intact
    f.triggerExternalUpdate((next) => {
      next.annotations[0].note = '<script>alert("xss")</script>';
    });

    const stillOpen = find(f.container, 'form', (n) => n.className === 'inline-editor');
    assert.ok(stillOpen);
    assert.equal(findById(stillOpen, 'exp-edit-merchant').value, '<img src=x onerror=alert(1)>');
    assert.equal(descendants(f.container).some((n) => n.tagName === 'script' || n.tagName === 'img'), false);
    assert.match(f.container.textContent, /<script>alert\("xss"\)<\/script>/);

    cleanup();
  } finally {
    f.teardown();
  }
});

test('supports account/category filters, merchant suggestion chips, Escape cancel, and clear failure handling', async () => {
  const f = createFixture();
  try {
    const cleanup = mount(f.container, f.ctx);

    // Account filter
    const accFilter = findById(f.container, 'exp-filter-account');
    accFilter.value = 'acc-cash';
    await accFilter.fire('change');
    assert.deepEqual(cardIds(f.container), ['tx-food']);

    // Category filter
    await button(f.container, 'Filter zurücksetzen').fire('click');
    const catFilter = findById(f.container, 'exp-filter-category');
    catFilter.value = 'cat-rent';
    await catFilter.fire('change');
    assert.deepEqual(cardIds(f.container), ['tx-rent']);

    // Reset and open editor on tx-mobility to test merchant chip + Escape key
    await button(f.container, 'Filter zurücksetzen').fire('click');
    const mobCard = cards(f.container).find((c) => c.dataset.transactionId === 'tx-mobility');
    await button(mobCard, 'Zuordnen').fire('click');
    const editor = find(f.container, 'form', (n) => n.className === 'inline-editor');
    const merchantChips = descendants(editor).find((n) => n.dataset?.suggestions === 'merchant');
    const reweChip = button(merchantChips, 'REWE');
    await reweChip.fire('click');
    assert.equal(findById(editor, 'exp-edit-merchant').value, 'REWE');
    assert.equal(reweChip.attributes['aria-pressed'], 'true');

    // Escape key closes editor without persisting
    for (const cb of editor.listeners.get('keydown') ?? []) {
      await cb({ key: 'Escape', preventDefault() {} });
    }
    assert.equal(descendants(f.container).filter((n) => n.className === 'inline-editor').length, 0);
    assert.equal(f.updateCalls, 0);

    // Clear failure keeps editor open with alert
    f.failUpdate = true;
    const foodCard = cards(f.container).find((c) => c.dataset.transactionId === 'tx-food');
    await button(foodCard, 'Bearbeiten').fire('click');
    let foodEditor = find(f.container, 'form', (n) => n.className === 'inline-editor');
    await button(foodEditor, 'Zuordnung leeren').fire('click');
    await settle();

    assert.equal(f.updateCalls, 1);
    foodEditor = find(f.container, 'form', (n) => n.className === 'inline-editor');
    assert.ok(foodEditor, 'Editor muss bei Fehler beim Leeren offen bleiben');
    assert.ok(find(foodEditor, 'p', (n) => n.attributes.role === 'alert'));
    assert.equal(findById(foodEditor, 'exp-edit-merchant').value, 'REWE');

    cleanup();
  } finally {
    f.teardown();
  }
});
