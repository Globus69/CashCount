import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COST_TYPES,
  COST_TYPE_LABELS,
  SCOPES,
  SCOPE_LABELS,
  annotationForTransaction,
  collectAnnotationSuggestions,
  enrichTransactions,
  filterTransactions,
  groupTransactions,
  parseAnnotationTags,
  formatAnnotationTags,
  summarizeFilteredTransactions,
  upsertTransactionAnnotation,
} from '../core/expenses.mjs';
import {
  ModelValidationError,
  createEmptyDesktopData,
  normalizeDesktopData,
} from '../core/model.mjs';

test('tag editor text roundtrips commas, quotes and Unicode without changing tag identity', () => {
  const tags = ['Obst, Gemüse', 'Aktion "Bio"', 'Äpfel 🍎', '"Sonderangebot"', 'Zeile\nZwei'];
  assert.deepEqual(parseAnnotationTags(formatAnnotationTags(tags)), tags);
  assert.deepEqual(parseAnnotationTags(' Bio, bio, , "Obst, Gemüse", "Aktion ""Bio""" '), ['Bio', 'Obst, Gemüse', 'Aktion "Bio"']);
  assert.throws(() => parseAnnotationTags('"offen'), /Anführungszeichen/);
  assert.throws(() => parseAnnotationTags('"Tag"Rest'), /Anführungszeichen/);
  const root = sampleData();
  const saved = upsertTransactionAnnotation(root, 'tx-salary', { tags: formatAnnotationTags(tags) });
  assert.deepEqual(saved.annotations.find(a => a.transactionId === 'tx-salary').tags, tags);
});

function sampleData() {
  const d = createEmptyDesktopData();
  d.ledger.settings = { defaultAccountId: 'bank' };
  d.ledger.accounts = [
    { id: 'bank', name: 'Girokonto', startBalanceCents: 250000 },
    { id: 'cash', name: 'Bargeld', startBalanceCents: 30000 },
  ];
  d.ledger.categories = [
    { id: 'living', name: 'Alltag', type: 'expense', parentId: null },
    { id: 'food', name: 'Lebensmittel', type: 'expense', parentId: 'living' },
    { id: 'rent', name: 'Miete', type: 'expense', parentId: null },
    { id: 'work', name: 'Arbeitsmittel', type: 'both', parentId: null },
    { id: 'salary', name: 'Gehalt', type: 'income', parentId: null },
    { id: 'reimburse', name: 'Erstattung', type: 'income', parentId: null },
  ];
  d.ledger.recurring = [
    {
      id: 'rec-rent',
      type: 'expense',
      amountCents: 95000,
      accountId: 'bank',
      categoryId: 'rent',
      interval: 'monthly',
      startDate: '2026-01-01',
      active: true,
    },
  ];
  d.ledger.transactions = [
    {
      id: 'tx-rent',
      date: '2026-03-01',
      type: 'expense',
      amountCents: 95000,
      accountId: 'bank',
      categoryId: 'rent',
      recurringId: 'rec-rent',
      note: 'Warmmiete März',
    },
    {
      id: 'tx-groceries-1',
      date: '2026-03-05',
      type: 'expense',
      amountCents: 6500,
      accountId: 'bank',
      categoryId: 'food',
      note: 'Wocheneinkauf',
    },
    {
      id: 'tx-groceries-2',
      date: '2026-03-10',
      type: 'expense',
      amountCents: 3500,
      accountId: 'cash',
      categoryId: 'food',
      note: 'Obst und Gemüse',
    },
    {
      id: 'tx-laptop',
      date: '2026-03-10',
      type: 'expense',
      amountCents: 12000,
      accountId: 'bank',
      categoryId: 'work',
      note: 'USB-C Dock',
    },
    {
      id: 'tx-deleted-cat',
      date: '2026-02-20',
      type: 'expense',
      amountCents: 1500,
      accountId: 'cash',
      categoryId: 'cat-removed',
      note: 'Altbuchung',
    },
    {
      id: 'tx-salary',
      date: '2026-03-01',
      type: 'income',
      amountCents: 320000,
      accountId: 'bank',
      categoryId: 'salary',
      note: 'Monatsgehalt',
    },
    {
      id: 'tx-refund-in',
      date: '2026-03-12',
      type: 'income',
      amountCents: 5000,
      accountId: 'bank',
      categoryId: 'reimburse',
      note: 'Rückzahlung Dock',
    },
  ];
  d.envelopes.settings = { fundingAccountIds: ['bank'], overdraft: 'reject' };
  d.envelopes.buckets = [
    { id: 'env-food', name: 'Haushaltskasse', categoryIds: ['food'] },
    { id: 'env-rent', name: 'Wohnen', categoryIds: ['rent'] },
  ];
  d.plans.events = [
    {
      id: 'ev-rent',
      date: '2026-03-01',
      amountCents: 95000,
      type: 'expense',
      accountId: 'bank',
      categoryId: 'rent',
      recurringId: 'rec-rent',
      occurrenceDate: '2026-03-01',
      note: 'Mietzahlung',
    },
    {
      id: 'ev-laptop',
      date: '2026-03-10',
      amountCents: 12000,
      type: 'expense',
      accountId: 'bank',
      categoryId: 'work',
      note: 'Hardware',
    },
  ];
  d.plans.links = [
    {
      id: 'pl-rent',
      eventId: 'ev-rent',
      transactionId: 'tx-rent',
      occurrenceDate: '2026-03-01',
    },
    {
      id: 'pl-laptop',
      eventId: 'ev-laptop',
      transactionId: 'tx-laptop',
      amountCents: 10000,
    },
  ];
  d.refunds = [
    {
      id: 'ref-1',
      expenseTransactionId: 'tx-laptop',
      refundTransactionId: 'tx-refund-in',
      amountCents: 4000,
    },
  ];
  d.annotations = [
    {
      transactionId: 'tx-rent',
      costType: 'fixed',
      scope: 'private',
      merchant: 'Hausverwaltung Nord',
      location: 'Hamburg',
      tags: ['Wohnen', 'Dauerauftrag'],
      note: 'Inkl. Nebenkosten',
    },
    {
      transactionId: 'tx-groceries-1',
      costType: 'variable',
      scope: 'private',
      merchant: 'REWE',
      location: 'Hamburg',
      tags: ['Bio', 'Wocheneinkauf'],
    },
    {
      transactionId: 'tx-groceries-2',
      costType: 'variable',
      scope: 'private',
      merchant: 'rewe',
      location: 'hamburg',
      tags: ['bio'],
    },
    {
      transactionId: 'tx-laptop',
      costType: 'one_off',
      scope: 'business',
      merchant: 'TechStore',
      location: 'Online',
      tags: ['Steuer', 'Hardware'],
      note: 'Für Homeoffice',
    },
    {
      // Note only: still considered unclassified according to contract.
      transactionId: 'tx-deleted-cat',
      note: 'Nur eine Notiz ohne Klassifizierung',
    },
  ];
  return normalizeDesktopData(d);
}

test('exports canonical constants and German labels', () => {
  assert.deepEqual(COST_TYPES, ['fixed', 'variable', 'one_off']);
  assert.deepEqual(COST_TYPE_LABELS, {
    fixed: 'Fix',
    variable: 'Variabel',
    one_off: 'Einmalig',
  });
  assert.deepEqual(SCOPES, ['private', 'business']);
  assert.deepEqual(SCOPE_LABELS, {
    private: 'Privat',
    business: 'Beruflich',
  });
});

test('enrichTransactions enriches ledger items with context, clones annotations, and never mutates input', () => {
  const data = sampleData();
  const snapshot = structuredClone(data);
  const enriched = enrichTransactions(data);
  assert.deepEqual(data, snapshot);
  assert.equal(enriched.length, 7);

  const byId = new Map(enriched.map((t) => [t.id, t]));

  const rent = byId.get('tx-rent');
  assert.equal(rent.month, '2026-03');
  assert.equal(rent.accountName, 'Girokonto');
  assert.equal(rent.categoryName, 'Miete');
  assert.equal(rent.categoryPath, 'Miete');
  assert.equal(rent.recurringId, 'rec-rent');
  assert.equal(rent.isRecurring, true);
  assert.equal(rent.isUnclassified, false);
  assert.deepEqual(rent.envelope, { id: 'env-rent', name: 'Wohnen' });
  assert.deepEqual(rent.planLinks, [
    {
      linkId: 'pl-rent',
      eventId: 'ev-rent',
      eventDate: '2026-03-01',
      eventAmountCents: 95000,
      linkedAmountCents: 95000,
      eventNote: 'Mietzahlung',
      occurrenceDate: '2026-03-01',
    },
  ]);
  assert.deepEqual(rent.refunds, {
    refundedCents: 0,
    netCents: 95000,
    allocatedAsRefundCents: 0,
    links: [],
  });

  // Child category path & envelope
  const g1 = byId.get('tx-groceries-1');
  assert.equal(g1.categoryName, 'Lebensmittel');
  assert.equal(g1.categoryPath, 'Alltag / Lebensmittel');
  assert.equal(g1.isRecurring, false);
  assert.equal(g1.recurringId, null);
  assert.deepEqual(g1.envelope, { id: 'env-food', name: 'Haushaltskasse' });

  // Mutating returned annotation copy must not mutate canonicalRoot
  g1.annotation.merchant = 'MUTATED';
  g1.annotation.tags.push('MUTATED');
  assert.equal(data.annotations.find((a) => a.transactionId === 'tx-groceries-1').merchant, 'REWE');
  assert.deepEqual(
    data.annotations.find((a) => a.transactionId === 'tx-groceries-1').tags,
    ['Bio', 'Wocheneinkauf'],
  );

  // Partial plan link & expense refund
  const laptop = byId.get('tx-laptop');
  assert.equal(laptop.envelope, null);
  assert.deepEqual(laptop.planLinks, [
    {
      linkId: 'pl-laptop',
      eventId: 'ev-laptop',
      eventDate: '2026-03-10',
      eventAmountCents: 12000,
      linkedAmountCents: 10000,
      eventNote: 'Hardware',
      occurrenceDate: null,
    },
  ]);
  assert.deepEqual(laptop.refunds, {
    refundedCents: 4000,
    netCents: 8000,
    allocatedAsRefundCents: 0,
    links: [
      {
        id: 'ref-1',
        expenseTransactionId: 'tx-laptop',
        refundTransactionId: 'tx-refund-in',
        amountCents: 4000,
      },
    ],
  });

  // Income refund allocation
  const refundIn = byId.get('tx-refund-in');
  assert.equal(refundIn.isUnclassified, true);
  assert.equal(refundIn.annotation, null);
  assert.deepEqual(refundIn.refunds, {
    refundedCents: 0,
    netCents: 5000,
    allocatedAsRefundCents: 4000,
    links: [
      {
        id: 'ref-1',
        expenseTransactionId: 'tx-laptop',
        refundTransactionId: 'tx-refund-in',
        amountCents: 4000,
      },
    ],
  });

  // Deleted category & note-only annotation stays unclassified
  const deleted = byId.get('tx-deleted-cat');
  assert.equal(deleted.categoryName, 'Gelöschte Kategorie');
  assert.equal(deleted.categoryPath, 'Gelöschte Kategorie');
  assert.equal(deleted.isUnclassified, true);
  assert.equal(deleted.annotation.note, 'Nur eine Notiz ohne Klassifizierung');
});

test('enrichTransactions is defensive when root.annotations is missing or account is unknown', () => {
  const data = sampleData();
  delete data.annotations;
  const legacy = {
    ...data,
    ledger: {
      ...data.ledger,
      transactions: [
        {
          id: 'tx-orphan',
          date: '2026-03-15',
          type: 'expense',
          amountCents: 2500,
          accountId: 'missing-account',
          categoryId: 'missing-cat',
        },
      ],
    },
  };
  const enriched = enrichTransactions(legacy);
  assert.equal(enriched.length, 1);
  assert.equal(enriched[0].accountName, 'Unbekanntes Konto');
  assert.equal(enriched[0].categoryName, 'Gelöschte Kategorie');
  assert.equal(enriched[0].categoryPath, 'Gelöschte Kategorie');
  assert.equal(enriched[0].annotation, null);
  assert.equal(enriched[0].isUnclassified, true);
  assert.equal(enriched[0].note, '');
});

test('filterTransactions applies defaults, all filter dimensions, case-insensitive search, and deterministic sorting', () => {
  const enriched = enrichTransactions(sampleData());
  const copy = structuredClone(enriched);

  // Default: flow='expense', sortBy='date_desc'
  const defaultExpenses = filterTransactions(enriched);
  assert.deepEqual(enriched, copy);
  assert.deepEqual(
    defaultExpenses.map((t) => t.id),
    ['tx-groceries-2', 'tx-laptop', 'tx-groceries-1', 'tx-rent', 'tx-deleted-cat'],
  );

  // flow='income' & flow='all'
  assert.deepEqual(
    filterTransactions(enriched, { flow: 'income' }).map((t) => t.id),
    ['tx-refund-in', 'tx-salary'],
  );
  assert.equal(filterTransactions(enriched, { flow: 'all' }).length, 7);

  // month, fromDate, toDate (inclusive)
  assert.deepEqual(
    filterTransactions(enriched, { month: '2026-02' }).map((t) => t.id),
    ['tx-deleted-cat'],
  );
  assert.deepEqual(
    filterTransactions(enriched, { fromDate: '2026-03-05', toDate: '2026-03-10' }).map((t) => t.id),
    ['tx-groceries-2', 'tx-laptop', 'tx-groceries-1'],
  );

  // categoryId, accountId, envelopeId
  assert.deepEqual(
    filterTransactions(enriched, { categoryId: 'food' }).map((t) => t.id),
    ['tx-groceries-2', 'tx-groceries-1'],
  );
  assert.deepEqual(
    filterTransactions(enriched, { accountId: 'cash' }).map((t) => t.id),
    ['tx-groceries-2', 'tx-deleted-cat'],
  );
  assert.deepEqual(
    filterTransactions(enriched, { envelopeId: 'env-food' }).map((t) => t.id),
    ['tx-groceries-2', 'tx-groceries-1'],
  );

  // costType & scope including "none"
  assert.deepEqual(
    filterTransactions(enriched, { costType: 'fixed' }).map((t) => t.id),
    ['tx-rent'],
  );
  assert.deepEqual(
    filterTransactions(enriched, { costType: 'none' }).map((t) => t.id),
    ['tx-deleted-cat'],
  );
  assert.deepEqual(
    filterTransactions(enriched, { scope: 'business' }).map((t) => t.id),
    ['tx-laptop'],
  );
  assert.deepEqual(
    filterTransactions(enriched, { scope: 'none', flow: 'all' }).map((t) => t.id),
    ['tx-refund-in', 'tx-salary', 'tx-deleted-cat'],
  );

  // merchant, location, tag (case-insensitive)
  assert.deepEqual(
    filterTransactions(enriched, { merchant: 'REWE' }).map((t) => t.id),
    ['tx-groceries-2', 'tx-groceries-1'],
  );
  assert.deepEqual(
    filterTransactions(enriched, { merchant: 'REW' }).map((t) => t.id),
    [],
  );
  assert.deepEqual(
    filterTransactions(enriched, { location: 'HAMBURG' }).map((t) => t.id),
    ['tx-groceries-2', 'tx-groceries-1', 'tx-rent'],
  );
  assert.deepEqual(
    filterTransactions(enriched, { tag: 'BIO' }).map((t) => t.id),
    ['tx-groceries-2', 'tx-groceries-1'],
  );

  // unclassifiedOnly
  assert.deepEqual(
    filterTransactions(enriched, { unclassifiedOnly: true }).map((t) => t.id),
    ['tx-deleted-cat'],
  );

  // search across all specified fields
  assert.deepEqual(filterTransactions(enriched, { search: 'warmmiete' }).map((t) => t.id), ['tx-rent']); // tx.note
  assert.deepEqual(filterTransactions(enriched, { search: 'homeoffice' }).map((t) => t.id), ['tx-laptop']); // annotation.note
  assert.deepEqual(filterTransactions(enriched, { search: 'techstore' }).map((t) => t.id), ['tx-laptop']); // merchant
  assert.deepEqual(filterTransactions(enriched, { search: 'online' }).map((t) => t.id), ['tx-laptop']); // location
  assert.deepEqual(filterTransactions(enriched, { search: 'steuer' }).map((t) => t.id), ['tx-laptop']); // tags
  assert.deepEqual(filterTransactions(enriched, { search: 'lebensmittel' }).map((t) => t.id), ['tx-groceries-2', 'tx-groceries-1']); // categoryName
  assert.deepEqual(filterTransactions(enriched, { search: 'alltag / lebensmittel' }).map((t) => t.id), ['tx-groceries-2', 'tx-groceries-1']); // categoryPath
  assert.deepEqual(filterTransactions(enriched, { search: 'bargeld' }).map((t) => t.id), ['tx-groceries-2', 'tx-deleted-cat']); // accountName
  assert.deepEqual(filterTransactions(enriched, { search: 'haushaltskasse' }).map((t) => t.id), ['tx-groceries-2', 'tx-groceries-1']); // envelope.name

  // sortBy options with deterministic tie-breakers
  assert.deepEqual(
    filterTransactions(enriched, { sortBy: 'date_asc' }).map((t) => t.id),
    ['tx-deleted-cat', 'tx-rent', 'tx-groceries-1', 'tx-groceries-2', 'tx-laptop'],
  );
  assert.deepEqual(
    filterTransactions(enriched, { sortBy: 'amount_desc' }).map((t) => t.id),
    ['tx-rent', 'tx-laptop', 'tx-groceries-1', 'tx-groceries-2', 'tx-deleted-cat'],
  );
  assert.deepEqual(
    filterTransactions(enriched, { sortBy: 'amount_asc' }).map((t) => t.id),
    ['tx-deleted-cat', 'tx-groceries-2', 'tx-groceries-1', 'tx-laptop', 'tx-rent'],
  );
});

test('groupTransactions groups across all dimensions with exact cents, "Ohne ..." last, and alphabetical ties', () => {
  const enriched = enrichTransactions(sampleData());
  const allItems = filterTransactions(enriched, { flow: 'all' });

  // Empty list -> []
  assert.deepEqual(groupTransactions([], 'none'), []);
  assert.deepEqual(groupTransactions([], 'merchant'), []);

  // groupBy = 'none'
  const flat = groupTransactions(allItems, 'none');
  assert.equal(flat.length, 1);
  assert.equal(flat[0].count, 7);
  assert.equal(flat[0].expenseCount, 5);
  assert.equal(flat[0].incomeCount, 2);
  assert.equal(flat[0].grossExpenseCents, 118500);
  assert.equal(flat[0].refundedCents, 4000);
  assert.equal(flat[0].netExpenseCents, 114500);
  assert.equal(flat[0].incomeCents, 325000);

  // groupBy = 'merchant' (case-insensitive merge for rewe/REWE; first-seen spelling on tie; Ohne Geschäft last)
  const byMerchant = groupTransactions(allItems, 'merchant');
  assert.deepEqual(
    byMerchant.map((g) => [g.label, g.grossExpenseCents, g.refundedCents, g.netExpenseCents, g.incomeCents]),
    [
      ['Hausverwaltung Nord', 95000, 0, 95000, 0],
      ['TechStore', 12000, 4000, 8000, 0],
      ['rewe', 10000, 0, 10000, 0],
      ['Ohne Geschäft', 1500, 0, 1500, 325000],
    ],
  );

  // groupBy = 'location'
  const byLocation = groupTransactions(allItems, 'location');
  assert.deepEqual(
    byLocation.map((g) => [g.label, g.grossExpenseCents]),
    [
      ['Hamburg', 105000],
      ['Online', 12000],
      ['Ohne Ort', 1500],
    ],
  );

  // groupBy = 'costType'
  const byCostType = groupTransactions(allItems, 'costType');
  assert.deepEqual(
    byCostType.map((g) => [g.key, g.label, g.grossExpenseCents]),
    [
      ['fixed', 'Fix', 95000],
      ['one_off', 'Einmalig', 12000],
      ['variable', 'Variabel', 10000],
      ['none', 'Ohne Kostenart', 1500],
    ],
  );

  // groupBy = 'scope'
  const byScope = groupTransactions(allItems, 'scope');
  assert.deepEqual(
    byScope.map((g) => [g.key, g.label, g.grossExpenseCents]),
    [
      ['private', 'Privat', 105000],
      ['business', 'Beruflich', 12000],
      ['none', 'Ohne Bereich', 1500],
    ],
  );

  // groupBy = 'category' & 'account'
  const expensesOnly = filterTransactions(enriched, { flow: 'expense' });
  const byCategory = groupTransactions(expensesOnly, 'category');
  assert.deepEqual(
    byCategory.map((g) => [g.label, g.grossExpenseCents]),
    [
      ['Miete', 95000],
      ['Arbeitsmittel', 12000],
      ['Alltag / Lebensmittel', 10000],
      ['Gelöschte Kategorie', 1500],
    ],
  );

  const byAccount = groupTransactions(expensesOnly, 'account');
  assert.deepEqual(
    byAccount.map((g) => [g.label, g.grossExpenseCents]),
    [
      ['Girokonto', 113500],
      ['Bargeld', 5000],
    ],
  );

  // Tie-break: alphabetical ('de') and "Ohne ..." stays last even if it has larger grossExpenseCents
  const tieItems = [
    {
      id: 'a',
      type: 'expense',
      amountCents: 5000,
      refunds: { refundedCents: 0, netCents: 5000 },
      annotation: { merchant: 'Zara' },
    },
    {
      id: 'b',
      type: 'expense',
      amountCents: 5000,
      refunds: { refundedCents: 0, netCents: 5000 },
      annotation: { merchant: 'Aldi' },
    },
    {
      id: 'c',
      type: 'expense',
      amountCents: 90000,
      refunds: { refundedCents: 0, netCents: 90000 },
      annotation: null,
    },
  ];
  assert.deepEqual(
    groupTransactions(tieItems, 'merchant').map((g) => g.label),
    ['Aldi', 'Zara', 'Ohne Geschäft'],
  );
});

test('summarizeFilteredTransactions returns exact totals and unclassified count', () => {
  const enriched = enrichTransactions(sampleData());
  const all = filterTransactions(enriched, { flow: 'all' });
  assert.deepEqual(summarizeFilteredTransactions(all), {
    count: 7,
    expenseCount: 5,
    incomeCount: 2,
    grossExpenseCents: 118500,
    refundedCents: 4000,
    netExpenseCents: 114500,
    incomeCents: 325000,
    unclassifiedCount: 3, // tx-deleted-cat (note-only), tx-salary, tx-refund-in
  });
  assert.deepEqual(summarizeFilteredTransactions([]), {
    count: 0,
    expenseCount: 0,
    incomeCount: 0,
    grossExpenseCents: 0,
    refundedCents: 0,
    netExpenseCents: 0,
    incomeCents: 0,
    unclassifiedCount: 0,
  });
});

test('collectAnnotationSuggestions deduplicates case-insensitively, preserves frequent/first spelling, sorts by freq then de', () => {
  const data = sampleData();
  // Add another annotation to test most-frequent spelling winning over first spelling
  const withMore = upsertTransactionAnnotation(data, 'tx-salary', {
    merchant: 'rewe',
    location: 'Berlin',
    tags: ['bio', 'Äpfel', 'Alnatura'],
  });
  // Merchants: rewe (2x 'rewe', 1x 'REWE' -> 'rewe', total 3), Hausverwaltung Nord (1), TechStore (1)
  // Locations: Hamburg (2x 'Hamburg', 1x 'hamburg' -> 'Hamburg', total 3), Berlin (1), Online (1)
  // Tags: bio (2x 'bio', 1x 'Bio' -> 'bio', total 3), then 1x each sorted German locale
  const suggestions = collectAnnotationSuggestions(withMore);
  assert.deepEqual(suggestions.merchants, ['rewe', 'Hausverwaltung Nord', 'TechStore']);
  assert.deepEqual(suggestions.locations, ['Hamburg', 'Berlin', 'Online']);
  assert.deepEqual(suggestions.tags, [
    'bio',
    'Alnatura',
    'Äpfel',
    'Dauerauftrag',
    'Hardware',
    'Steuer',
    'Wocheneinkauf',
    'Wohnen',
  ]);

  // Defensive on missing root.annotations
  assert.deepEqual(collectAnnotationSuggestions({}), {
    merchants: [],
    locations: [],
    tags: [],
  });
});

test('upsertTransactionAnnotation normalizes, updates, removes empty annotations, preserves immutability, and validates via model', () => {
  const data = sampleData();
  const original = structuredClone(data);

  // 1. Add new annotation with whitespace and comma-separated duplicate tags
  const added = upsertTransactionAnnotation(data, 'tx-salary', {
    costType: 'fixed',
    scope: 'business',
    merchant: '  Arbeitgeber GmbH  ',
    location: '  München ',
    tags: ' Gehalt, gehalt ,  Monatlich, , ',
    note: '  Lohnabrechnung  ',
  });
  assert.deepEqual(data, original);
  const salaryAnn = added.annotations.find((a) => a.transactionId === 'tx-salary');
  assert.deepEqual(salaryAnn, {
    transactionId: 'tx-salary',
    costType: 'fixed',
    scope: 'business',
    merchant: 'Arbeitgeber GmbH',
    location: 'München',
    tags: ['Gehalt', 'Monatlich'],
    note: 'Lohnabrechnung',
  });

  // 2. Partial update keeps untouched fields and removes emptied fields
  const updated = upsertTransactionAnnotation(added, 'tx-salary', {
    scope: '',
    location: '   ',
    tags: ['Bonus', 'bonus', ' Gehalt '],
  });
  const updatedAnn = updated.annotations.find((a) => a.transactionId === 'tx-salary');
  assert.deepEqual(updatedAnn, {
    transactionId: 'tx-salary',
    costType: 'fixed',
    merchant: 'Arbeitgeber GmbH',
    tags: ['Bonus', 'Gehalt'],
    note: 'Lohnabrechnung',
  });

  // 3. Clearing all remaining fields removes the annotation entry completely
  const removed = upsertTransactionAnnotation(updated, 'tx-salary', {
    costType: '',
    merchant: '',
    tags: [],
    note: null,
  });
  assert.equal(removed.annotations.some((a) => a.transactionId === 'tx-salary'), false);

  // 4. Works defensively when canonicalRoot has no `annotations` key (legacy v1)
  const legacy = structuredClone(data);
  delete legacy.annotations;
  const fromLegacy = upsertTransactionAnnotation(legacy, 'tx-rent', {
    merchant: 'Vermieter',
  });
  assert.equal(fromLegacy.annotations.length, 1);
  assert.equal(fromLegacy.annotations[0].merchant, 'Vermieter');
  assert.deepEqual(fromLegacy.annotations[0].tags, []);

  // 5. Validation failures reject invalid values / unknown transaction IDs
  assert.throws(
    () => upsertTransactionAnnotation(data, 'does-not-exist', { merchant: 'Test' }),
    (err) => err instanceof ModelValidationError && err.code === 'REFERENCE',
  );
  assert.throws(
    () => upsertTransactionAnnotation(data, 'tx-rent', { costType: 'invalid' }),
    (err) => err instanceof ModelValidationError && err.code === 'ENUM',
  );
  assert.throws(
    () => upsertTransactionAnnotation(data, 'tx-rent', { scope: 'unknown' }),
    (err) => err instanceof ModelValidationError && err.code === 'ENUM',
  );
});

test('handles amount tie-breakers, invalid filter/group options, and deep category paths cleanly', () => {
  const data = sampleData();
  data.ledger.categories.push(
    { id: 'leisure', name: 'Freizeit', type: 'expense', parentId: null },
    { id: 'sports', name: 'Sport', type: 'expense', parentId: 'leisure' },
    { id: 'climbing', name: 'Klettern', type: 'expense', parentId: 'sports' },
  );
  data.ledger.transactions.push(
    { id: 'tx-tie-b', date: '2026-03-08', type: 'expense', amountCents: 5000, accountId: 'bank', categoryId: 'climbing' },
    { id: 'tx-tie-a', date: '2026-03-08', type: 'expense', amountCents: 5000, accountId: 'bank', categoryId: 'climbing' },
    { id: 'tx-tie-c', date: '2026-03-09', type: 'expense', amountCents: 5000, accountId: 'bank', categoryId: 'climbing' },
  );
  const enriched = enrichTransactions(normalizeDesktopData(data));
  const climbItems = filterTransactions(enriched, { categoryId: 'climbing', sortBy: 'amount_desc' });
  assert.equal(climbItems[0].categoryPath, 'Freizeit / Sport / Klettern');
  assert.deepEqual(
    climbItems.map((t) => t.id),
    ['tx-tie-c', 'tx-tie-a', 'tx-tie-b'],
  );

  assert.throws(() => filterTransactions(enriched, { flow: 'transfer' }), RangeError);
  assert.throws(() => filterTransactions(enriched, { sortBy: 'random' }), RangeError);
  assert.throws(() => groupTransactions(enriched, 'unknown'), RangeError);
});

test('annotationForTransaction vereint tx.tags und annotation.tags ohne Gross/Klein-Dubletten', () => {
  const merged = annotationForTransaction(
    { id: 't1', tags: ['Boot'] },
    { transactionId: 't1', tags: ['boot', 'Werft'], note: 'x' },
  );
  assert.deepEqual(merged.tags, ['Boot', 'Werft']);
  assert.equal(merged.note, 'x');
  assert.deepEqual(annotationForTransaction({ id: 't2', tags: ['Boot'] }, null), { transactionId: 't2', tags: ['Boot'] });
  assert.equal(annotationForTransaction({ id: 't3' }, null), null);
});
