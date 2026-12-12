import test from 'node:test';
import assert from 'node:assert/strict';

import { mount, groupPositions, receiptMetaLines } from '../ui/receipts-ui.mjs';
import { emitNativeEvent, takeNativeEvents } from '../ui/native-events.mjs';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';
import { TestNode, button, descendants, field, find, makeDocument, settle } from './acceptance/test-dom.mjs';

function fixture() {
  const root = createEmptyDesktopData();
  root.ledger.accounts = [{ id: 'bank', name: 'Test Bank', startBalanceCents: 100000 }];
  root.ledger.categories = [
    { id: 'food', name: 'Lebensmittel', type: 'expense' },
    { id: 'milk', name: 'Milchprodukte', type: 'expense', parentId: 'food' },
    { id: 'service', name: 'Dienstleistung', type: 'income' },
  ];
  let state = normalizeDesktopData(root);
  let writes = 0;
  const listeners = new Set();
  const notices = [];
  const previous = globalThis.document;
  globalThis.document = makeDocument().document;
  const container = new TestNode();
  const ctx = {
    getData: () => structuredClone(state),
    today: () => '2026-03-10',
    notify: (...args) => notices.push(args),
    updateData: async next => {
      writes++;
      state = normalizeDesktopData(next);
      for (const cb of listeners) cb();
      return structuredClone(state);
    },
    subscribe: cb => { listeners.add(cb); return () => listeners.delete(cb); },
  };
  return {
    container, ctx, notices,
    get state() { return state; },
    get writes() { return writes; },
    close: () => { globalThis.document = previous; },
  };
}

async function set(root, label, value, event = 'input') {
  const node = field(root, label);
  assert.ok(node, 'Feld fehlt: ' + label);
  node.value = value;
  await node.fire(event);
}

test('Der Bereich zeigt den PIN, mit dem sich das iPhone verbindet', async () => {
  const f = fixture();
  try {
    f.ctx.nativeRequest = async operation => operation === 'receipt.pairing'
      ? { pin: '471823' }
      : null;
    const cleanup = mount(f.container, f.ctx);
    await settle();
    assert.match(f.container.textContent, /471823/,
                 'Der PIN des Mac muss im Bereich stehen.');
    cleanup();
  } finally { f.close(); }
});

test('Rueckfall ohne Eingang: ein Beleg, der ankam, als der Bereich nicht offen war, wird beim Oeffnen gezeigt', async () => {
  const f = fixture();
  try {
    // Der Beleg trifft ein, waehrend der Nutzer woanders ist.
    emitNativeEvent('receipt', { store: 'Lidl', totalCents: 158,
                                positions: [{ product: 'Milch', amountCents: 129 }] });
    const cleanup = mount(f.container, f.ctx);
    await settle();
    assert.equal(field(f.container, 'Laden').value, 'Lidl', 'Der Beleg darf nicht verloren gehen.');
    assert.equal(field(f.container, 'Produkt').value, 'Milch', 'Die Positionen muessen im Entwurf stehen.');
    cleanup();
  } finally { f.close(); takeNativeEvents('receipt'); takeNativeEvents('receiptError'); }
});

test('Rueckfall ohne Eingang: ein zweiter Beleg wartet, bis der erste gebucht ist', async () => {
  const f = fixture();
  try {
    emitNativeEvent('receipt', { store: 'Lidl', totalCents: 158,
                                positions: [{ product: 'Milch', amountCents: 129 }] });
    const cleanup = mount(f.container, f.ctx);
    await settle();
    emitNativeEvent('receipt', { store: 'Aldi', totalCents: 250,
                                positions: [{ product: 'Brot', amountCents: 250 }] });
    await settle();
    assert.match(f.container.textContent, /1 Beleg wartet/, 'Der zweite Beleg muss warten.');
    assert.equal(field(f.container, 'Laden').value, 'Lidl', 'Der zweite Beleg ueberschreibt den ersten nicht.');
    cleanup();
  } finally { f.close(); takeNativeEvents('receipt'); takeNativeEvents('receiptError'); }
});

test('Der Bereich zeigt den leeren Belegbestand', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    assert.match(f.container.textContent, /Noch keine Belege erfasst/);
    cleanup();
  } finally { f.close(); }
});

test('Ein Beleg wird erfasst, geprueft und als eine Buchung je Kategorie gebucht', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    await set(f.container, 'Laden', 'Lidl');
    await set(f.container, 'Belegsumme in Euro', '1,58');
    await button(f.container, '+ Position hinzufuegen').fire('click');
    await set(f.container, 'Produkt', 'Milch');
    await set(f.container, 'Betrag in Euro', '1,29');
    await set(f.container, 'Belegdatum', '2026-03-10');
    await button(f.container, 'Beleg pruefen').fire('click');
    await settle();
    assert.match(f.container.textContent, /Summe der Positionen/);
    await button(f.container, 'Buchen').fire('click');
    await settle();
    assert.equal(f.writes, 1, 'der Beleg wird mit einem einzigen Schreibvorgang gebucht');
    const receipt = f.state.receipts[0];
    assert.equal(receipt.store, 'Lidl');
    assert.equal(receipt.positions.length, 1);
    assert.equal(f.state.ledger.transactions.length, 1);
    const transaction = f.state.ledger.transactions[0];
    assert.equal(transaction.product, 'Milch');
    assert.equal(transaction.store, 'Lidl');
    assert.equal(transaction.amountCents, 129);
    assert.equal(transaction.categoryId, 'milk');
    assert.equal(transaction.receiptId, receipt.id);
    cleanup();
  } finally { f.close(); }
});

test('Der Beleg erscheint nach dem Buchen in der Liste', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    await set(f.container, 'Laden', 'Lidl');
    await set(f.container, 'Belegsumme in Euro', '1,29');
    await button(f.container, '+ Position hinzufuegen').fire('click');
    await set(f.container, 'Produkt', 'Milch');
    await set(f.container, 'Betrag in Euro', '1,29');
    await button(f.container, 'Beleg pruefen').fire('click');
    await settle();
    await button(f.container, 'Buchen').fire('click');
    await settle();
    assert.match(f.container.textContent, /gebucht/);
    assert.match(f.container.textContent, /Lidl/);
    cleanup();
  } finally { f.close(); }
});

test('Ohne Position wird kein Beleg gebucht', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    await set(f.container, 'Laden', 'Lidl');
    await set(f.container, 'Belegsumme in Euro', '1,29');
    await button(f.container, 'Beleg pruefen').fire('click');
    await settle();
    assert.equal(f.writes, 0);
    assert.match(f.container.textContent, /mindestens eine Position/);
    cleanup();
  } finally { f.close(); }
});

test('Die Buchung laesst sich zuruecknehmen', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    await set(f.container, 'Laden', 'Lidl');
    await set(f.container, 'Belegsumme in Euro', '1,29');
    await button(f.container, '+ Position hinzufuegen').fire('click');
    await set(f.container, 'Produkt', 'Milch');
    await set(f.container, 'Betrag in Euro', '1,29');
    await button(f.container, 'Beleg pruefen').fire('click');
    await settle();
    await button(f.container, 'Buchen').fire('click');
    await settle();
    assert.equal(f.state.ledger.transactions.length, 1);
    await button(f.container, 'Buchung zuruecknehmen').fire('click');
    await settle();
    await button(f.container, 'Ja, zuruecknehmen').fire('click');
    await settle();
    assert.equal(f.state.ledger.transactions.length, 0);
    assert.equal(f.state.receipts.length, 1, 'der Beleg bleibt bestehen');
    cleanup();
  } finally { f.close(); }
});

test('Eine Ausgangsrechnung wird als Einnahme gebucht', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    await set(f.container, 'Buchungsart', 'income', 'change');
    await set(f.container, 'Laden', 'Kunden GmbH');
    await set(f.container, 'Belegsumme in Euro', '50,00');
    await button(f.container, '+ Position hinzufuegen').fire('click');
    await set(f.container, 'Produkt', 'Beratung');
    await set(f.container, 'Betrag in Euro', '50,00');
    await button(f.container, 'Beleg pruefen').fire('click');
    await settle();
    await button(f.container, 'Buchen').fire('click');
    await settle();
    assert.equal(f.state.receipts[0].direction, 'income');
    const transaction = f.state.ledger.transactions[0];
    assert.equal(transaction.type, 'income');
    assert.equal(transaction.categoryId, 'service');
    cleanup();
  } finally { f.close(); }
});

test('Die Kategorien passen sich der Buchungsart an', async () => {
  const f = fixture();
  try {
    const cleanup = mount(f.container, f.ctx);
    await button(f.container, '+ Position hinzufuegen').fire('click');
    await set(f.container, 'Buchungsart', 'income', 'change');
    await set(f.container, 'Laden', 'Kunden GmbH');
    await set(f.container, 'Belegsumme in Euro', '50,00');
    await set(f.container, 'Produkt', 'Beratung');
    await set(f.container, 'Betrag in Euro', '50,00');
    await button(f.container, 'Beleg pruefen').fire('click');
    await settle();
    await button(f.container, 'Buchen').fire('click');
    await settle();
    assert.equal(f.state.ledger.transactions[0].categoryId, 'service');
    cleanup();
  } finally { f.close(); }
});

// Ein Fake des Mac-Hosts: der Eingang liegt dauerhaft dort, nicht in der Oberflaeche.
function fakeHost(entries = [], unextracted = []) {
  const host = {
    entries: [...entries], unextracted: [...unextracted], calls: [],
    request: async (operation, payload) => {
      host.calls.push([operation, payload]);
      if (operation === 'receipt.inbox') return { entries: [...host.entries], unextracted: [...host.unextracted] };
      if (operation === 'receipt.dismiss') {
        host.entries = host.entries.filter(row => row.imageRef !== payload.imageRef);
        host.unextracted = host.unextracted.filter(row => row.imageRef !== payload.imageRef);
        return { dismissed: true };
      }
      if (operation === 'receipt.extract') {
        const row = { imageRef: payload.imageRef, store: 'Extra', totalCents: 100, positions: [{ product: 'Tee', amountCents: 100 }] };
        host.unextracted = host.unextracted.filter(r => r.imageRef !== payload.imageRef);
        host.entries.push(row);
        return row;
      }
      return null;
    },
    dismissed: () => host.calls.filter(call => call[0] === 'receipt.dismiss').map(call => call[1].imageRef),
  };
  return host;
}
const beleg = (imageRef, store, product = 'Milch', cents = 129) =>
  ({ imageRef, store, totalCents: cents, positions: [{ product, amountCents: cents }] });

test('Der Eingang uebernimmt den ersten Beleg, der zweite wartet', async () => {
  const f = fixture();
  try {
    const host = fakeHost([beleg('a.jpg', 'Lidl'), beleg('b.jpg', 'Aldi', 'Brot', 250)]);
    f.ctx.nativeRequest = host.request;
    const cleanup = mount(f.container, f.ctx);
    await settle();
    assert.equal(field(f.container, 'Laden').value, 'Lidl');
    assert.match(f.container.textContent, /1 Beleg wartet/);
    cleanup();
  } finally { f.close(); }
});

test('Der Eingang im echten Format des Mac (extraction verschachtelt) fuellt den Entwurf', async () => {
  const f = fixture();
  try {
    // So liefert Receipts.swift inbox(): die Auswertung steckt unter "extraction".
    const echt = { imageRef: 'iphone-beleg-1.jpg', extractedAt: '2026-12-12T18:13:54Z',
      extraction: { store: 'Rewe', totalCents: 129, currency: 'EUR', positions: [{ product: 'Milch', amountCents: 129, confidence: 1 }] } };
    const host = fakeHost([echt]);
    f.ctx.nativeRequest = host.request;
    const cleanup = mount(f.container, f.ctx);
    await settle();
    assert.equal(field(f.container, 'Laden').value, 'Rewe');
    assert.doesNotMatch(f.container.textContent, /keine Position gelesen/);
    await button(f.container, 'Beleg pruefen').fire('click');
    await button(f.container, 'Buchen').fire('click');
    await settle();
    assert.deepEqual(host.dismissed(), ['iphone-beleg-1.jpg']);
    cleanup();
  } finally { f.close(); }
});

test('Doppelklick auf Buchen bucht nur einmal', async () => {
  const f = fixture();
  try {
    const host = fakeHost([beleg('a.jpg', 'Lidl')]);
    f.ctx.nativeRequest = host.request;
    const cleanup = mount(f.container, f.ctx);
    await settle();
    await button(f.container, 'Beleg pruefen').fire('click');
    const buchen = button(f.container, 'Buchen');
    await Promise.all([buchen.fire('click'), buchen.fire('click')]);
    await settle();
    assert.equal(f.writes, 1);
    assert.equal(f.state.ledger.transactions.length, 1);
    assert.deepEqual(host.dismissed(), ['a.jpg']);
    cleanup();
  } finally { f.close(); }
});

test('Nach dem Buchen wird der Beleg abgehakt und der naechste uebernommen', async () => {
  const f = fixture();
  try {
    const host = fakeHost([beleg('a.jpg', 'Lidl'), beleg('b.jpg', 'Aldi', 'Brot', 250)]);
    f.ctx.nativeRequest = host.request;
    const cleanup = mount(f.container, f.ctx);
    await settle();
    await button(f.container, 'Beleg pruefen').fire('click');
    await button(f.container, 'Buchen').fire('click');
    await settle();
    assert.deepEqual(host.dismissed(), ['a.jpg']);
    assert.equal(field(f.container, 'Laden').value, 'Aldi', 'Der naechste Beleg wird uebernommen.');
    assert.equal(field(f.container, 'Buchungsart').value, 'expense');
    cleanup();
  } finally { f.close(); }
});

test('Nach dem Buchen steht die Buchungsart wieder auf Ausgabe', async () => {
  const f = fixture();
  try {
    f.ctx.nativeRequest = fakeHost().request;
    const cleanup = mount(f.container, f.ctx);
    await settle();
    await set(f.container, 'Buchungsart', 'income', 'change');
    await set(f.container, 'Laden', 'Kunden GmbH');
    await set(f.container, 'Belegsumme in Euro', '50,00');
    await button(f.container, '+ Position hinzufuegen').fire('click');
    await set(f.container, 'Produkt', 'Beratung');
    await set(f.container, 'Betrag in Euro', '50,00');
    await button(f.container, 'Beleg pruefen').fire('click');
    await button(f.container, 'Buchen').fire('click');
    await settle();
    assert.equal(field(f.container, 'Buchungsart').value, 'expense');
    assert.doesNotMatch(f.container.textContent, /undefined/);
    cleanup();
  } finally { f.close(); }
});

test('Verwerfen ist zweistufig und hakt den Beleg ab', async () => {
  const f = fixture();
  try {
    const host = fakeHost([beleg('a.jpg', 'Lidl'), beleg('b.jpg', 'Aldi', 'Brot', 250)]);
    f.ctx.nativeRequest = host.request;
    const cleanup = mount(f.container, f.ctx);
    await settle();
    await button(f.container, 'Entwurf verwerfen').fire('click');
    assert.deepEqual(host.dismissed(), [], 'Der erste Klick armiert nur.');
    await button(f.container, 'Ja, verwerfen').fire('click');
    await settle();
    assert.deepEqual(host.dismissed(), ['a.jpg']);
    assert.equal(f.writes, 0, 'Verwerfen bucht nichts.');
    assert.equal(field(f.container, 'Laden').value, 'Aldi');
    cleanup();
  } finally { f.close(); }
});

test('Ein Bereichswechsel verliert keinen Beleg, der Eingang wird neu geladen', async () => {
  const f = fixture();
  try {
    const host = fakeHost([beleg('a.jpg', 'Lidl')]);
    f.ctx.nativeRequest = host.request;
    const first = mount(f.container, f.ctx);
    await settle();
    first();
    const second = mount(f.container, f.ctx);
    await settle();
    assert.equal(field(f.container, 'Laden').value, 'Lidl');
    assert.deepEqual(host.dismissed(), []);
    second();
  } finally { f.close(); }
});

test('Ein neues receipt-Ereignis laedt den Eingang und uebernimmt den Beleg', async () => {
  const f = fixture();
  try {
    const host = fakeHost();
    f.ctx.nativeRequest = host.request;
    const cleanup = mount(f.container, f.ctx);
    await settle();
    host.entries.push(beleg('c.jpg', 'Rewe'));
    emitNativeEvent('receipt', beleg('c.jpg', 'Rewe'));
    await settle();
    assert.equal(field(f.container, 'Laden').value, 'Rewe');
    cleanup();
  } finally { f.close(); takeNativeEvents('receipt'); }
});

test('Ein Beleg ohne lesbare Position bleibt im Eingang und wird nicht abgehakt', async () => {
  const f = fixture();
  try {
    const host = fakeHost([{ imageRef: 'x.jpg', store: 'Leer', positions: [] }]);
    f.ctx.nativeRequest = host.request;
    const cleanup = mount(f.container, f.ctx);
    await settle();
    assert.match(f.container.textContent, /keine Position gelesen/);
    assert.deepEqual(host.dismissed(), []);
    assert.equal(host.entries.length, 1);
    cleanup();
  } finally { f.close(); }
});

test('Nicht ausgewertete Bilder lassen sich auswerten oder ausblenden', async () => {
  const f = fixture();
  try {
    const host = fakeHost([], [{ imageRef: 'dir/neu.jpg', storedAt: 't' }, { imageRef: 'dir/alt.jpg', storedAt: 't' }]);
    f.ctx.nativeRequest = host.request;
    const cleanup = mount(f.container, f.ctx);
    await settle();
    assert.match(f.container.textContent, /Noch nicht ausgewertet/);
    assert.match(f.container.textContent, /kostenpflichtig/);
    const ausblenden = descendants(f.container).filter(n => n.tagName === 'button' && n.textContent === 'Ausblenden');
    await ausblenden[1].fire('click');
    await button(f.container, 'Ja, ausblenden').fire('click');
    await settle();
    assert.deepEqual(host.dismissed(), ['dir/alt.jpg']);
    await button(f.container, 'Auswerten').fire('click');
    await settle();
    assert.ok(host.calls.some(call => call[0] === 'receipt.extract' && call[1].imageRef === 'dir/neu.jpg'));
    assert.equal(field(f.container, 'Laden').value, 'Extra');
    cleanup();
  } finally { f.close(); }
});

test('Die Auswertung per Bildwahl zeigt den Zustand und sperrt den Knopf', async () => {
  const f = fixture();
  try {
    const host = fakeHost();
    let release;
    f.ctx.nativeRequest = async (operation, payload) => {
      if (operation === 'receipt.pickImage') {
        await new Promise(resolve => { release = resolve; });
        host.entries.push(beleg('p.jpg', 'Penny'));
        return beleg('p.jpg', 'Penny');
      }
      return host.request(operation, payload);
    };
    const cleanup = mount(f.container, f.ctx);
    await settle();
    const pick = button(f.container, 'Belegbild wählen …');
    const running = pick.fire('click');
    await settle();
    assert.match(f.container.textContent, /Beleg wird ausgewertet/);
    assert.equal(button(f.container, 'Belegbild wählen …').disabled, true);
    release();
    await running;
    await settle();
    assert.equal(field(f.container, 'Laden').value, 'Penny');
    cleanup();
  } finally { f.close(); }
});

test('Unsichere KI-Zahlen werden nicht uebernommen', async () => {
  const f = fixture();
  try {
    const host = fakeHost([{ imageRef: 'z.jpg', store: 'Zahl', totalCents: 1.5,
      positions: [{ product: 'Milch', amountCents: 12.7 }] }]);
    f.ctx.nativeRequest = host.request;
    const cleanup = mount(f.container, f.ctx);
    await settle();
    assert.equal(field(f.container, 'Betrag in Euro').value, '');
    assert.equal(field(f.container, 'Belegsumme in Euro').value, '');
    assert.match(f.container.textContent, /nicht sicher gelesen/);
    cleanup();
  } finally { f.close(); }
});

// ---- Zusammenfassen gleicher Produkte ----

const gruppenBeleg = () => ({
  imageRef: 'g.jpg', store: 'Rewe', totalCents: 587,
  positions: [
    { product: 'Milch', originalName: 'MILCH 1,5%', amountCents: 129 },
    { product: 'Brot', originalName: 'BROT KR', amountCents: 200 },
    { product: '  milch ', originalName: 'MILCH 1,5%', amountCents: 129 },
    { product: 'MILCH', originalName: 'MILCH  1,5', amountCents: 129 },
  ],
});
const zeilen = root => descendants(root).filter(node => String(node.className ?? '').split(' ').includes('rcv-row'));

async function mitGruppen(f) {
  // Eine zweite Ausgaben-Kategorie, damit ein Wechsel moeglich ist.
  const data = f.ctx.getData();
  data.ledger.categories.push({ id: 'drug', name: 'Drogerie', type: 'expense' });
  await f.ctx.updateData(data);
  f.ctx.nativeRequest = fakeHost([gruppenBeleg()]).request;
  const cleanup = mount(f.container, f.ctx);
  await settle();
  return cleanup;
}

test('groupPositions fasst gleiche Produkte normalisiert zusammen und behaelt die Reihenfolge', () => {
  const gruppen = groupPositions([
    { id: '1', product: 'Milch' }, { id: '2', product: 'Brot' },
    { id: '3', product: '  MILCH  ' }, { id: '4', product: '' }, { id: '5', product: '' },
    { id: '6', product: 'Bio   Milch' }, { id: '7', product: 'bio milch' },
  ]);
  assert.deepEqual(gruppen.map(g => g.items.map(i => i.id)), [['1', '3'], ['2'], ['4'], ['5'], ['6', '7']]);
});

test('Gleiche Produkte erscheinen als eine Zeile mit Zaehler und Summe, der Originaltext ist sichtbar', async () => {
  const f = fixture();
  try {
    const cleanup = await mitGruppen(f);
    assert.equal(zeilen(f.container).length, 2, 'Milch (x3) und Brot');
    assert.match(f.container.textContent, /×3/);
    assert.match(f.container.textContent, /3 × 1,29 € = 3,87 €/);
    assert.match(f.container.textContent, /4 Positionen · zusammengefasst zu 2 Zeilen/);
    assert.equal(field(f.container, 'Originaltext auf dem Beleg').value, 'MILCH 1,5%');
    cleanup();
  } finally { f.close(); }
});

test('Die Kategorie einer Gruppe gilt fuer alle gleichen Positionen, gebucht wird je Kategorie', async () => {
  const f = fixture();
  try {
    const cleanup = await mitGruppen(f);
    await set(f.container, 'Kategorie', 'drug', 'change');
    await button(f.container, 'Beleg pruefen').fire('click');
    await settle();
    assert.match(f.container.textContent, /Abweichung: 0,00 €/, 'Summenpruefung ueber alle Positionen');
    await button(f.container, 'Buchen').fire('click');
    await settle();
    const buchungen = f.state.ledger.transactions;
    assert.equal(buchungen.length, 2, 'eine Buchung je Kategorie');
    const milch = buchungen.find(row => row.categoryId === 'drug');
    assert.equal(milch.amountCents, 387);
    assert.equal(milch.product, undefined, 'Gruppenbuchung ohne product');
    assert.equal(buchungen.find(row => row.product === 'Brot').categoryId, 'milk');
    assert.equal(f.state.receipts[0].positions.length, 4);
    cleanup();
  } finally { f.close(); }
});

test('Ein falscher Betrag in einer Gruppe ist einzeln aenderbar und fliesst in die Summe ein', async () => {
  const f = fixture();
  try {
    const cleanup = await mitGruppen(f);
    const betraege = descendants(f.container).filter(node => node.tagName === 'label'
      && node.textContent.startsWith('Betrag in Euro')).map(label => descendants(label).find(n => n.tagName === 'input'));
    assert.equal(betraege.length, 4);
    betraege[1].value = '1,00';
    await betraege[1].fire('input');
    await button(f.container, 'Beleg pruefen').fire('click');
    await settle();
    assert.match(f.container.textContent, /Summe der Positionen: 5,58 €/);
    await button(f.container, 'Buchen').fire('click');
    await settle();
    assert.deepEqual(f.state.ledger.transactions.map(row => row.amountCents).sort((a, b) => a - b), [558], 'gleiche Kategorie: eine Buchung mit der Summe 1,00+1,29+1,29+2,00');
    cleanup();
  } finally { f.close(); }
});

test('Reihenfolge nach Bon: Kategorie, Zuordnung und Zusammenfassung aendern sie nicht', () => {
  const positionen = [
    { id: '1', product: 'Milch', categoryIds: ['a'] }, { id: '2', product: 'Brot', categoryIds: [] },
    { id: '3', product: 'Butter', categoryIds: ['b'] }, { id: '4', product: 'milch', categoryIds: ['a'] },
  ];
  const vorher = groupPositions(positionen).map(g => g.items.map(i => i.id));
  assert.deepEqual(vorher, [['1', '4'], ['2'], ['3']], 'Gruppe steht beim ersten Auftreten');
  const geaendert = positionen.map(p => p.id === '3' ? { ...p, categoryIds: ['c'] } : { ...p, categoryIds: ['z'] });
  assert.deepEqual(groupPositions(geaendert).map(g => g.items.map(i => i.id)), vorher);
});

test('Kategoriewechsel haelt die Zeile an ihrer Stelle, hebt sie hervor und erhaelt die Scrollposition', async () => {
  const f = fixture();
  try {
    const cleanup = await mitGruppen(f);
    const namen = () => zeilen(f.container).map(z => z.attributes['aria-label']);
    const vorher = namen();
    f.container.scrollTop = 240;
    await set(f.container, 'Kategorie', 'drug', 'change');
    assert.deepEqual(namen(), vorher, 'gleiche Reihenfolge');
    assert.equal(f.container.scrollTop, 240, 'Scrollposition erhalten');
    assert.equal(zeilen(f.container).filter(z => z.className.includes('just-changed')).length, 1);
    cleanup();
  } finally { f.close(); }
});

test('B1.3: die Infozeile zeigt Uhrzeit, Zahlart, Anschrift und Bon-Nr. in dieser Reihenfolge', () => {
  assert.deepEqual(receiptMetaLines({ time: '14:32', paymentMethod: 'card', address: 'Odos Example 5, Athen', receiptNumber: '1234' }),
    ['14:32 · Karte · Odos Example 5, Athen · Bon-Nr. 1234']);
  assert.deepEqual(receiptMetaLines({ paymentMethod: 'cash' }), ['Bar']);
  assert.deepEqual(receiptMetaLines({ paymentMethod: 'other', vatCents: 312, discountCents: 100, depositCents: 75 }),
    ['Sonstige', 'MwSt. 3,12 € · Rabatt 1,00 € · Pfand 0,75 €']);
  assert.deepEqual(receiptMetaLines({}), []);
  assert.deepEqual(receiptMetaLines(undefined), []);
});

test('B1.3: der Pruefschirm zeigt die Infozeile nur mit Angaben', async () => {
  const f = fixture();
  try {
    const mitAngaben = { ...beleg('m.jpg', 'Lidl'), time: '14:32', paymentMethod: 'card', address: 'Odos Example 5, Athen',
      receiptNumber: '1234', vatCents: 312, discountCents: 100, depositCents: 75 };
    f.ctx.nativeRequest = fakeHost([mitAngaben]).request;
    const cleanup = mount(f.container, f.ctx);
    await settle();
    await button(f.container, 'Beleg pruefen').fire('click');
    await settle();
    assert.match(f.container.textContent, /14:32 · Karte · Odos Example 5, Athen · Bon-Nr\. 1234/);
    assert.match(f.container.textContent, /MwSt\. 3,12 € · Rabatt 1,00 € · Pfand 0,75 €/);
    cleanup();
  } finally { f.close(); }
  const g = fixture();
  try {
    g.ctx.nativeRequest = fakeHost([beleg('o.jpg', 'Aldi')]).request;
    const cleanup = mount(g.container, g.ctx);
    await settle();
    await button(g.container, 'Beleg pruefen').fire('click');
    await settle();
    assert.doesNotMatch(g.container.textContent, /Bon-Nr\.|MwSt\./);
    assert.equal(descendants(g.container).filter(n => /rcv-meta/.test(n.className ?? '')).length, 0);
    cleanup();
  } finally { g.close(); }
});

// Annahme: createReceipt im Kern uebernimmt die neuen Felder (parallele Kernanpassung);
// der Test prueft den gespeicherten Beleg und ist erst danach gruen.
test('B1.1: Beleg- und Positionsfelder der Auswertung werden beim Buchen durchgereicht, auch beim Zusammenfassen', async () => {
  const f = fixture();
  try {
    const extraktion = { imageRef: 'x.jpg', store: 'Lidl', totalCents: 258, time: '09:05', paymentMethod: 'cash',
      address: 'Hauptstr. 1', receiptNumber: 'A-77', vatCents: 40, discountCents: 20, depositCents: 25,
      positions: [
        { product: 'Milch', amountCents: 129, quantity: 1, unit: 'piece', vatRatePercent: 7, discountCents: 10 },
        { product: 'Milch', amountCents: 129, quantity: 1, unit: 'piece', vatRatePercent: 7 },
        { product: 'Pfand', amountCents: 25, isDeposit: true, vatRatePercent: 19 },
      ] };
    f.ctx.nativeRequest = fakeHost([extraktion]).request;
    const cleanup = mount(f.container, f.ctx);
    await settle();
    await button(f.container, 'Beleg pruefen').fire('click');
    await button(f.container, 'Buchen').fire('click');
    await settle();
    const r = f.state.receipts[0];
    assert.equal(r.time, '09:05');
    assert.equal(r.paymentMethod, 'cash');
    assert.equal(r.address, 'Hauptstr. 1');
    assert.equal(r.receiptNumber, 'A-77');
    assert.equal(r.vatCents, 40);
    assert.equal(r.discountCents, 20);
    assert.equal(r.depositCents, 25);
    assert.equal(r.positions.length, 3, 'zusammengefasste Positionen bleiben einzeln erhalten');
    assert.equal(r.positions[0].unit, 'piece');
    assert.equal(r.positions[0].vatRatePercent, 7);
    assert.equal(r.positions[0].discountCents, 10);
    assert.equal(r.positions[1].discountCents, undefined, 'leere Felder werden weggelassen');
    assert.equal(r.positions[2].isDeposit, true);
    assert.equal(r.positions[0].isDeposit, undefined);
    cleanup();
  } finally { f.close(); }
});

// ---- B1.4-B1.7: Haendler, Art des Geschaefts, Vorgabe, Produktstamm ----

const mitKatalog = (f, catalog) => {
  const data = f.ctx.getData();
  data.ledger.categories.push({ id: 'drug', name: 'Drogerie', type: 'expense' });
  data.ledger.categories.push({ id: 'bio', name: 'Bio', type: 'expense' });
  data.catalog = { storeTypes: [], storeTypeDefaults: [], merchants: [], products: [], ...catalog };
  return f.ctx.updateData(data);
};
const oeffnen = async (f, entry) => {
  f.ctx.nativeRequest = fakeHost([entry]).request;
  const cleanup = mount(f.container, f.ctx);
  await settle();
  await button(f.container, 'Beleg pruefen').fire('click');
  await settle();
  return cleanup;
};
const kat = f => field(f.container, 'Kategorie');

test('B1.4: ein bekannter Haendler wird gezeigt, die Art kommt aus dem Haendler', async () => {
  const f = fixture();
  try {
    await mitKatalog(f, { merchants: [{ id: 'm1', name: 'Rewe', storeTypeId: 'drugstore', aliases: [] }] });
    const cleanup = await oeffnen(f, { ...beleg('a.jpg', 'REWE'), storeType: 'bakery' });
    assert.match(f.container.textContent, /Händler: Rewe \(bekannt\)/);
    assert.equal(field(f.container, 'Art des Geschäfts').value, 'drugstore');
    cleanup();
  } finally { f.close(); }
});

test('B1.4: unbekannter Haendler, Art aus dem Vorschlag der Auswertung', async () => {
  const f = fixture();
  try {
    await mitKatalog(f, {});
    const cleanup = await oeffnen(f, { ...beleg('a.jpg', 'Neu'), storeType: 'bakery' });
    assert.match(f.container.textContent, /neuer Händler/);
    assert.equal(field(f.container, 'Art des Geschäfts').value, 'bakery');
    cleanup();
  } finally { f.close(); }
});

test('B1.5: Vorgabe-Kategorie aus der Art, Artwechsel aendert nur Vorgaben', async () => {
  const f = fixture();
  try {
    await mitKatalog(f, { storeTypeDefaults: [{ storeTypeId: 'drugstore', categoryId: 'drug' }, { storeTypeId: 'bakery', categoryId: 'bio' }] });
    const entry = { imageRef: 'a.jpg', store: 'Neu', totalCents: 300, storeType: 'drugstore', positions: [
      { product: 'Seife', amountCents: 100 }, { product: 'Brot', amountCents: 200, categoryHint: 'Milchprodukte' }] };
    const cleanup = await oeffnen(f, entry);
    assert.match(f.container.textContent, /Wird als 2 Buchungen gebucht/);
    await set(f.container, 'Art des Geschäfts', 'bakery', 'change');
    const werte = descendants(f.container).filter(n => n.tagName === 'select' && n.value !== undefined);
    assert.ok(werte.length);
    await button(f.container, 'Buchen').fire('click');
    await settle();
    const cats = Object.fromEntries(f.state.ledger.transactions.map(t => [t.amountCents, t.categoryId]));
    assert.equal(cats[100], 'bio', 'Vorgabe folgt der neuen Art');
    assert.equal(cats[200], 'milk', 'Hinweis der Auswertung bleibt');
    cleanup();
  } finally { f.close(); }
});

test('B1.6: ein Produktstamm-Treffer setzt Name und Kategorie, Buchen lernt Haendler und Produkte', async () => {
  const f = fixture();
  try {
    await mitKatalog(f, {
      merchants: [{ id: 'm1', name: 'Rewe', aliases: [] }],
      products: [{ id: 'p1', name: 'Vollmilch', categoryId: 'drug', aliases: [{ merchantId: 'm1', originalName: 'MILCH 1,5%' }] }],
    });
    const cleanup = await oeffnen(f, { imageRef: 'a.jpg', store: 'Rewe', totalCents: 129, storeType: 'supermarket',
      positions: [{ product: 'Milch', originalName: 'MILCH 1,5%', amountCents: 129, categoryHint: 'Milchprodukte' }] });
    assert.equal(field(f.container, 'Art des Geschäfts').value, 'supermarket');
    await button(f.container, 'Buchen').fire('click');
    await settle();
    assert.equal(f.writes >= 1, true);
    const tx = f.state.ledger.transactions[0];
    assert.equal(tx.categoryId, 'drug');
    assert.equal(tx.product, 'Vollmilch');
    const merchant = f.state.catalog.merchants.find(m => m.name === 'Rewe');
    assert.equal(merchant.storeTypeId, 'supermarket');
    assert.equal(f.state.catalog.products.length, 1);
    assert.equal(f.state.receipts[0].merchantId, merchant.id);
    assert.equal(f.state.receipts[0].storeTypeId, 'supermarket');
    cleanup();
  } finally { f.close(); }
});

test('Task 6: Zweck-Vorschlag je Position zwischen Gelerntem und Vorgabe der Geschaeftsart', async () => {
  const f = fixture();
  try {
    await mitKatalog(f, { storeTypeDefaults: [{ storeTypeId: 'discounter', categoryId: 'milk' }] });
    const data = f.ctx.getData();
    data.ledger.categories.find(c => c.id === 'drug').coicop = '13';
    data.ledger.transactions = [{ id: 't1', date: '2026-01-01', type: 'expense', amountCents: 99, accountId: 'bank',
      categoryId: 'bio', recurringId: null, note: 'Seife', product: 'Seife' }];
    await f.ctx.updateData(data);
    const entry = { imageRef: 'a.jpg', store: 'Lidl', totalCents: 400, storeType: 'discounter', positions: [
      { product: 'Duschgel', amountCents: 100, coicop: '13' },
      { product: 'Seife', amountCents: 100, coicop: '13' },
      { product: 'Nudeln', amountCents: 100 },
      { product: 'Rasierer', amountCents: 100, coicop: '99' }] };
    const cleanup = await oeffnen(f, entry);
    await button(f.container, 'Buchen').fire('click');
    await settle();
    const byCat = f.state.receipts[0].positions.reduce((m, p) => ({ ...m, [p.product]: p.categoryId }), {});
    assert.equal(byCat.Duschgel, 'drug', 'Zweck 13 -> Kategorie mit Zweck 13');
    assert.equal(byCat.Seife, 'bio', 'Gelerntes schlaegt den Zweck');
    assert.equal(byCat.Nudeln, 'milk', 'ohne coicop: Vorgabe der Geschaeftsart');
    assert.equal(byCat.Rasierer, 'milk', 'ungueltiger Code wird ignoriert');
    assert.equal(f.state.receipts[0].positions.find(p => p.product === 'Duschgel').coicop, '13');
    cleanup();
  } finally { f.close(); }
});
