import test from 'node:test';
import assert from 'node:assert/strict';

import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';
import {
  bookReceipt, createReceipt, receiptCheck, suggestReceiptCategory,
  summarizeReceipts, undoReceiptBooking, updateReceipt,
} from '../core/receipts.mjs';

function fixture() {
  const root = createEmptyDesktopData();
  root.ledger.accounts = [{ id: 'bank', name: 'Test Bank', startBalanceCents: 100000 }];
  root.ledger.categories = [
    { id: 'food', name: 'Lebensmittel', type: 'expense' },
    { id: 'milk', name: 'Milchprodukte', type: 'expense', parentId: 'food' },
    { id: 'consulting', name: 'Beratung', type: 'income' },
  ];
  return normalizeDesktopData(root);
}

const position = (product, cents, categoryId = 'milk') => ({
  id: 'p-' + product, product, amountCents: cents, categoryId,
});

test('Ein Beleg wird mit Positionen gespeichert und noch nicht gebucht', () => {
  const data = fixture();
  const next = createReceipt(data, {
    id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 158,
    source: 'manual', positions: [position('Milch', 129), position('Brot', 29)],
  });
  assert.equal(next.receipts.length, 1);
  assert.equal(next.receipts[0].positions.length, 2);
  assert.equal(next.ledger.transactions.length, 0, 'ein Beleg wird erst nach dem Pruefen gebucht');
});

test('Ohne Laden, ohne Datum oder ohne Position entsteht kein Beleg', () => {
  const data = fixture();
  assert.throws(() => createReceipt(data, { date: '2026-03-10', store: '  ', totalCents: 158, positions: [position('Milch', 129)] }));
  assert.throws(() => createReceipt(data, { date: '10.03.2026', store: 'Lidl', totalCents: 158, positions: [position('Milch', 129)] }));
  assert.throws(() => createReceipt(data, { date: '2026-03-10', store: 'Lidl', totalCents: 158, positions: [] }));
  assert.throws(() => createReceipt(data, { date: '2026-03-10', store: 'Lidl', totalCents: 158, positions: [position('Milch', 0)] }));
});

test('Die Summenpruefung zeigt die Abweichung zwischen Positionen und Belegsumme', () => {
  const data = createReceipt(fixture(), {
    id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 158,
    positions: [position('Milch', 129), position('Brot', 29)],
  });
  const check = receiptCheck(data.receipts[0]);
  assert.equal(check.positionsCents, 158);
  assert.equal(check.differenceCents, 0);
  assert.equal(check.balanced, true);
  const other = createReceipt(data, { id: 'receipt-2', date: '2026-03-10', store: 'Lidl', totalCents: 200, positions: [position('Milch', 129)] });
  assert.equal(receiptCheck(other.receipts[1]).differenceCents, -71);
  assert.equal(receiptCheck(other.receipts[1]).balanced, false);
});

test('Eine Einzelposition wird eine Buchung mit Produkt, Kategorie und Laden', async () => {
  const data = createReceipt(fixture(), {
    id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 129,
    positions: [position('Milch', 129)],
  });
  const booked = await bookReceipt(data, 'receipt-1', { accountId: 'bank' });
  assert.equal(booked.bookings.length, 1);
  const [first] = booked.data.ledger.transactions;
  assert.equal(first.product, 'Milch');
  assert.equal(first.note, 'Milch');
  assert.equal(first.store, 'Lidl');
  assert.equal(first.receiptId, 'receipt-1');
  assert.equal(first.categoryId, 'milk');
  assert.equal(first.amountCents, 129);
  assert.equal(booked.data.receipts[0].positions[0].transactionId, first.id);
});

const fixture2 = () => {
  const root = fixture();
  root.ledger.categories.push({ id: 'food2', name: 'Backwaren', type: 'expense', parentId: 'food' });
  return root;
};

const lidlBeleg = () => createReceipt(fixture2(), {
  id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 1000,
  positions: [
    position('Milch', 129), position('Brot', 250, 'food2'), position('Joghurt', 71),
    position('Kaese', 300), position('Mehl', 250, 'food2'),
  ],
});

test('Ein Bon mit 5 Positionen in 2 Kategorien wird 2 Buchungen', async () => {
  const base = createReceipt(fixture2(), {
    id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 1000,
    positions: [
      position('Milch', 129), position('Brot', 250, 'food2'), position('Joghurt', 71),
      position('Kaese', 300), position('Mehl', 250, 'food2'),
    ],
  });
  const booked = await bookReceipt(base, 'receipt-1', { accountId: 'bank' });
  const rows = booked.data.ledger.transactions;
  assert.equal(booked.bookings.length, 2);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => [row.categoryId, row.amountCents]), [['milk', 500], ['food2', 500]], 'Reihenfolge = erstes Auftreten');
  assert.equal(rows.reduce((sum, row) => sum + row.amountCents, 0), 1000);
  assert.equal(rows[0].note, 'Lidl \u00b7 3 Positionen');
  assert.equal('product' in rows[0], false, 'product nur bei einer Position');
  assert.equal(rows[0].receiptId, 'receipt-1');
  const byId = new Map(booked.data.receipts[0].positions.map(row => [row.product, row.transactionId]));
  for (const name of ['Milch', 'Joghurt', 'Kaese']) assert.equal(byId.get(name), rows[0].id, name);
  for (const name of ['Brot', 'Mehl']) assert.equal(byId.get(name), rows[1].id, name);
});

test('Unterschiedliche Merkmale trennen die Gruppen, gleiche (in anderer Reihenfolge) nicht', async () => {
  const root = fixture();
  root.ledger.categories.push({ id: 'bio', name: 'Bio', type: 'expense' }, { id: 'sale', name: 'Aktion', type: 'expense' });
  const data = createReceipt(root, {
    id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 400,
    positions: [
      { ...position('Milch', 100), categoryIds: ['bio', 'sale'] },
      { ...position('Brot', 100), categoryIds: [] },
      { ...position('Joghurt', 100), categoryIds: ['sale', 'bio', 'milk'] },
      { ...position('Kaese', 100), categoryIds: ['bio'] },
    ],
  });
  const booked = await bookReceipt(data, 'receipt-1', { accountId: 'bank' });
  const rows = booked.data.ledger.transactions;
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(row => row.amountCents), [200, 100, 100]);
  assert.deepEqual(rows[0].categoryIds, ['bio', 'sale']);
  assert.equal('categoryIds' in rows[1], false);
  assert.deepEqual(rows[2].categoryIds, ['bio']);
});

test('Lernen aus den Positionen eines gruppiert gebuchten Belegs', async () => {
  const booked = await bookReceipt(lidlBeleg(), 'receipt-1', { accountId: 'bank' });
  assert.equal(booked.data.ledger.transactions.some(row => row.product), false, 'keine Buchung traegt ein Produkt');
  const joghurt = suggestReceiptCategory(booked.data, 'joghurt');
  assert.equal(joghurt.categoryId, 'milk');
  assert.equal(joghurt.count, 1);
  assert.equal(suggestReceiptCategory(booked.data, 'Mehl').categoryId, 'food2');
  assert.equal(suggestReceiptCategory(booked.data, 'Mehl', 'income'), null);
  // Nach der Ruecknahme ist nichts mehr zu lernen.
  const undone = undoReceiptBooking(booked.data, 'receipt-1');
  assert.equal(suggestReceiptCategory(undone.data, 'Mehl'), null);
});

test('Alte Einzelbuchungen mit product zaehlen beim Lernen weiter', () => {
  const root = fixture();
  root.ledger.transactions = [
    { id: 't1', date: '2026-01-01', type: 'expense', amountCents: 99, accountId: 'bank', categoryId: 'milk', recurringId: null, note: 'Sahne', product: 'Sahne' },
    { id: 't2', date: '2026-01-02', type: 'expense', amountCents: 99, accountId: 'bank', categoryId: 'milk', recurringId: null, note: 'Sahne', product: 'sahne' },
  ];
  const suggestion = suggestReceiptCategory(normalizeDesktopData(root), 'Sahne');
  assert.equal(suggestion.categoryId, 'milk');
  assert.equal(suggestion.count, 2);
});

test('Flags einer Position werden als zusaetzliche Kategorien gebucht', async () => {
  const data = createReceipt(fixture(), {
    id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 129,
    positions: [{ ...position('Milch', 129), categoryIds: ['food'] }],
  });
  const booked = await bookReceipt(data, 'receipt-1', { accountId: 'bank' });
  assert.equal(booked.data.ledger.transactions[0].categoryId, 'milk');
  assert.deepEqual(booked.data.ledger.transactions[0].categoryIds, ['food']);
});

test('Ein Beleg laesst sich nicht zweimal buchen', async () => {
  const data = createReceipt(fixture(), {
    id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 129,
    positions: [position('Milch', 129)],
  });
  const booked = await bookReceipt(data, 'receipt-1', { accountId: 'bank' });
  await assert.rejects(() => bookReceipt(booked.data, 'receipt-1', { accountId: 'bank' }), /bereits gebucht/);
});

test('Derselbe Einkauf wird nicht doppelt gebucht', async () => {
  const first = createReceipt(fixture(), {
    id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 129,
    positions: [position('Milch', 129)],
  });
  const booked = await bookReceipt(first, 'receipt-1', { accountId: 'bank' });
  const twin = createReceipt(booked.data, {
    id: 'receipt-2', date: '2026-03-10', store: 'Lidl', totalCents: 129,
    positions: [position('Milch', 129)],
  });
  await assert.rejects(() => bookReceipt(twin, 'receipt-2', { accountId: 'bank' }), /bereits gebucht/);
});

test('Eine Position ohne Blatt-Kategorie wird nicht gebucht', async () => {
  const data = createReceipt(fixture(), {
    id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 129,
    positions: [position('Milch', 129, 'food')],
  });
  await assert.rejects(() => bookReceipt(data, 'receipt-1', { accountId: 'bank' }), /Blatt-Kategorie/);
});

test('Ohne Konto wird kein Beleg gebucht', async () => {
  const data = createReceipt(fixture(), {
    id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 129,
    positions: [position('Milch', 129)],
  });
  await assert.rejects(() => bookReceipt(data, 'receipt-1', { accountId: 'gibtsnicht' }), /Konto/);
});

test('Die Ruecknahme entfernt beide Gruppenbuchungen', async () => {
  const booked = await bookReceipt(lidlBeleg(), 'receipt-1', { accountId: 'bank' });
  const undone = undoReceiptBooking(booked.data, 'receipt-1');
  assert.equal(undone.removed, 2);
  assert.equal(undone.data.ledger.transactions.length, 0);
  assert.ok(undone.data.receipts[0].positions.every(row => !('transactionId' in row)));
});

test('Der Rueckgang nimmt die Buchungen des Belegs als Ganzes zurueck', async () => {
  const data = createReceipt(fixture(), {
    id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 158,
    positions: [position('Milch', 129), position('Brot', 29)],
  });
  const booked = await bookReceipt(data, 'receipt-1', { accountId: 'bank' });
  assert.equal(booked.data.ledger.transactions.length, 1, 'gleiche Kategorie: eine Buchung');
  const undone = undoReceiptBooking(booked.data, 'receipt-1');
  assert.equal(undone.removed, 1);
  assert.equal(undone.data.ledger.transactions.length, 0);
  assert.equal(undone.data.receipts.length, 1, 'der Beleg selbst bleibt bestehen');
  assert.ok(undone.data.receipts[0].positions.every(row => !('transactionId' in row)));
});

test('Ein gebuchter Beleg laesst sich nicht mehr aendern', async () => {
  const data = createReceipt(fixture(), {
    id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 129,
    positions: [position('Milch', 129)],
  });
  const booked = await bookReceipt(data, 'receipt-1', { accountId: 'bank' });
  assert.throws(() => updateReceipt(booked.data, 'receipt-1', { store: 'Rewe' }), /gebucht/);
});

test('Die Zuordnung wird aus frueheren Buchungen mit gleichem Produkt gelernt', async () => {
  const data = createReceipt(fixture(), {
    id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 129,
    positions: [position('Milch', 129)],
  });
  const booked = await bookReceipt(data, 'receipt-1', { accountId: 'bank' });
  const suggestion = suggestReceiptCategory(booked.data, 'Milch');
  assert.equal(suggestion.categoryId, 'milk');
  assert.equal(suggestion.count, 1);
  assert.equal(suggestReceiptCategory(booked.data, 'Unbekannt'), null);
});

test('Die Auswertung zaehlt die Kosten je Beleg, Produkt und Kategorie', async () => {
  const data = createReceipt(fixture(), {
    id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 158,
    positions: [position('Milch', 129), position('Brot', 29)],
  });
  const booked = await bookReceipt(data, 'receipt-1', { accountId: 'bank' });
  const summary = summarizeReceipts(booked.data, {});
  assert.equal(summary.receipts.length, 1);
  assert.equal(summary.receipts[0].booked, true);
  assert.equal(summary.receipts[0].bookedCents, 158);
  assert.equal(summary.categories.length, 1);
  assert.equal(summary.categories[0].amountCents, 158);
  assert.equal(summary.products.length, 2, 'Produkte kommen aus den Belegpositionen');
  assert.equal(summary.products[0].product, 'Milch');
  assert.equal(summary.products[0].amountCents, 129);
  assert.equal(summary.categories[0].name, 'Milchprodukte');
  assert.equal(summary.totals.amountCents, 158);
  assert.equal(summarizeReceipts(booked.data, { month: '2026-04' }).receipts.length, 0);
});

test('Eine Ausgangsrechnung wird als Einnahme gebucht', async () => {
  const data = createReceipt(fixture(), {
    id: 'receipt-1', date: '2026-03-10', store: 'Kunden GmbH', totalCents: 5000,
    direction: 'income', positions: [position('Beratung', 5000, 'consulting')],
  });
  const booked = await bookReceipt(data, 'receipt-1', { accountId: 'bank' });
  assert.equal(booked.data.receipts[0].direction, 'income');
  assert.equal(booked.data.ledger.transactions[0].type, 'income');
  assert.equal(booked.data.ledger.transactions[0].categoryId, 'consulting');
});

test('Die Kategorie muss zur Buchungsart des Belegs passen', async () => {
  const data = createReceipt(fixture(), {
    id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 129,
    direction: 'income', positions: [position('Milch', 129)],
  });
  await assert.rejects(() => bookReceipt(data, 'receipt-1', { accountId: 'bank' }), /passt nicht zu einer Einnahme/);
});

test('Das Lernen schlaegt nur die Kategorie der passenden Art vor', async () => {
  const first = createReceipt(fixture(), {
    id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 129,
    positions: [position('Milch', 129)],
  });
  const booked = await bookReceipt(first, 'receipt-1', { accountId: 'bank' });
  assert.equal(suggestReceiptCategory(booked.data, 'Milch').categoryId, 'milk');
  assert.equal(suggestReceiptCategory(booked.data, 'Milch', 'income'), null,
    'eine Ausgabe lernt keine Einnahme-Kategorie');
});

test('Das Lernen schlaegt die Einnahme-Kategorie vor', async () => {
  const data = createReceipt(fixture(), {
    id: 'receipt-1', date: '2026-03-10', store: 'Kunden GmbH', totalCents: 5000,
    direction: 'income', positions: [position('Beratung', 5000, 'consulting')],
  });
  const booked = await bookReceipt(data, 'receipt-1', { accountId: 'bank' });
  const suggestion = suggestReceiptCategory(booked.data, 'Beratung', 'income');
  assert.equal(suggestion.categoryId, 'consulting');
  assert.equal(suggestReceiptCategory(booked.data, 'Beratung'), null);
});

test('Die Auswertung trennt Ausgaben und Einnahmen', async () => {
  const first = createReceipt(fixture(), {
    id: 'receipt-1', date: '2026-03-10', store: 'Lidl', totalCents: 158,
    positions: [position('Milch', 129), position('Brot', 29)],
  });
  const withExpense = await bookReceipt(first, 'receipt-1', { accountId: 'bank' });
  const second = createReceipt(withExpense.data, {
    id: 'receipt-2', date: '2026-03-10', store: 'Kunden GmbH', totalCents: 5000,
    direction: 'income', positions: [position('Beratung', 5000, 'consulting')],
  });
  const booked = await bookReceipt(second, 'receipt-2', { accountId: 'bank' });
  const summary = summarizeReceipts(booked.data, {});
  assert.equal(summary.totals.expenseCents, 158);
  assert.equal(summary.totals.incomeCents, 5000);
  assert.equal(summary.totals.amountCents, 5158);
  assert.equal(summary.receipts.find(row => row.id === 'receipt-2').direction, 'income');
});

test('Neue Einzelheiten von Beleg und Position werden gespeichert und normalisiert', () => {
  const next = createReceipt(fixture(), {
    id: 'receipt-x', date: '2026-03-10', store: 'Lidl', totalCents: 129, source: 'manual',
    time: '07:05', address: '  Beispielweg 1  ', paymentMethod: 'card', receiptNumber: ' 42 ',
    vatCents: 8, discountCents: 0, depositCents: 25,
    positions: [{ ...position('Milch', 129), unit: 'l', vatRatePercent: 7, discountCents: 10, isDeposit: true }],
  });
  const r = next.receipts[0];
  assert.equal(r.time, '07:05');
  assert.equal(r.address, 'Beispielweg 1');
  assert.equal(r.receiptNumber, '42');
  assert.equal(r.paymentMethod, 'card');
  assert.equal(r.vatCents, 8);
  assert.equal(r.discountCents, 0);
  assert.equal(r.depositCents, 25);
  assert.deepEqual([r.positions[0].unit, r.positions[0].vatRatePercent, r.positions[0].discountCents, r.positions[0].isDeposit], ['l', 7, 10, true]);
});

test('Leere Angaben werden weggelassen, isDeposit false wird nicht gespeichert', () => {
  const next = createReceipt(fixture(), {
    id: 'receipt-y', date: '2026-03-10', store: 'Lidl', totalCents: 129, source: 'manual',
    time: '', address: null, paymentMethod: undefined, receiptNumber: '  ',
    positions: [{ ...position('Milch', 129), unit: '', vatRatePercent: null, isDeposit: false }],
  });
  const r = next.receipts[0];
  for (const key of ['time', 'address', 'paymentMethod', 'receiptNumber', 'vatCents']) assert.equal(key in r, false, key);
  for (const key of ['unit', 'vatRatePercent', 'discountCents', 'isDeposit']) assert.equal(key in r.positions[0], false, key);
});

test('Ungueltige neue Angaben brechen mit deutscher Meldung ab', () => {
  const make = extra => () => createReceipt(fixture(), {
    date: '2026-03-10', store: 'Lidl', totalCents: 129, positions: [position('Milch', 129)], ...extra,
  });
  assert.throws(make({ time: '25:61' }), /Uhrzeit/);
  assert.throws(make({ paymentMethod: 'bitcoin' }), /Zahlart/);
  assert.throws(make({ address: 'x'.repeat(201) }), /Anschrift/);
  assert.throws(make({ receiptNumber: 'x'.repeat(61) }), /Belegnummer/);
  assert.throws(make({ vatCents: -1 }), /MwSt/);
  assert.throws(make({ discountCents: 1.5 }), /Rabatt/);
  assert.throws(make({ depositCents: -3 }), /Pfand/);
  const pos = extra => make({ positions: [{ ...position('Milch', 129), ...extra }] });
  assert.throws(pos({ unit: 'lb' }), /Einheit/);
  assert.throws(pos({ vatRatePercent: 101 }), /MwSt/);
  assert.throws(pos({ vatRatePercent: 7.123 }), /MwSt/);
  assert.throws(pos({ discountCents: -1 }), /Rabatt/);
  assert.throws(pos({ isDeposit: 'ja' }), /Pfand/);
});

test('Bearbeiten aendert und entfernt die neuen Angaben, Buchen behaelt sie', async () => {
  let data = createReceipt(fixture(), {
    id: 'receipt-z', date: '2026-03-10', store: 'Lidl', totalCents: 129, time: '10:00', paymentMethod: 'cash',
    positions: [{ ...position('Milch', 129), unit: 'l' }],
  });
  data = updateReceipt(data, 'receipt-z', { time: '11:15', paymentMethod: '', receiptNumber: 'N1' });
  assert.equal(data.receipts[0].time, '11:15');
  assert.equal('paymentMethod' in data.receipts[0], false);
  assert.equal(data.receipts[0].receiptNumber, 'N1');
  assert.throws(() => updateReceipt(data, 'receipt-z', { time: 'abc' }), /Uhrzeit/);
  const booked = await bookReceipt(data, 'receipt-z', { accountId: 'bank' });
  assert.equal(booked.data.receipts[0].time, '11:15');
  assert.equal(booked.data.receipts[0].positions[0].unit, 'l');
});

test('categoryForPurpose: erste nicht archivierte Blatt-Kategorie mit passendem Zweck', async () => {
  const { categoryForPurpose } = await import('../core/receipts.mjs');
  const root = createEmptyDesktopData();
  root.ledger.accounts = [{ id: 'bank', name: 'Test Bank', startBalanceCents: 100000 }];
  root.ledger.categories = [
    { id: 'pflege', name: 'Pflege', type: 'expense', coicop: '13' },
    { id: 'pflege-alt', name: 'Alt', type: 'expense', parentId: 'pflege', archived: true, order: 0 },
    { id: 'pflege-b', name: 'B', type: 'expense', parentId: 'pflege', order: 2 },
    { id: 'pflege-a', name: 'A', type: 'expense', parentId: 'pflege', order: 1 },
    { id: 'lohn', name: 'Lohn', type: 'income', coicop: '13' },
    { id: 'frei', name: 'Frei', type: 'expense' },
  ];
  const data = normalizeDesktopData(root);
  assert.equal(categoryForPurpose(data, '13'), 'pflege-a');
  assert.equal(categoryForPurpose(data, '13', 'income'), 'lohn');
  assert.equal(categoryForPurpose(data, '05'), null);
  assert.equal(categoryForPurpose(data, '99'), null);
  assert.equal(categoryForPurpose(data, undefined), null);
});
