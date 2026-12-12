import test from 'node:test';
import assert from 'node:assert/strict';
import { mountApp } from '../../ui/main.mjs';
import { parseLegacyBackup } from '../../core/persistence.mjs';
import { button, descendants, field, find, makeDocument, settle } from './test-dom.mjs';

const day = new Date();
const month = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}`;
const date = `${month}-${String(day.getDate()).padStart(2, '0')}`;
const later = date;
const IDs = { account: 'synthetic-bank', food: 'synthetic-food', other: 'synthetic-other', income: 'synthetic-income', expense: 'synthetic-expense', otherExpense: 'synthetic-other-expense', received: 'synthetic-received' };
const mobile = {
  meta: { app: 'CashCount', version: 2 }, settings: { defaultAccountId: IDs.account },
  accounts: [{ id: IDs.account, name: 'Synthetische Bank', startBalanceCents: 100000 }],
  categories: [
    { id: IDs.food, name: 'Lebensmittel', type: 'expense' },
    { id: IDs.other, name: 'Sonstiges', type: 'expense' },
    { id: IDs.income, name: 'Einnahmen', type: 'income' },
  ],
  transactions: [
    { id: IDs.expense, date, type: 'expense', amountCents: 26000, accountId: IDs.account, categoryId: IDs.food, note: 'nur Test' },
    { id: IDs.otherExpense, date, type: 'expense', amountCents: 10000, accountId: IDs.account, categoryId: IDs.other },
    { id: IDs.received, date: later, type: 'income', amountCents: 5000, accountId: IDs.account, categoryId: IDs.income },
  ], transfers: [], recurring: [],
};

function fixture() {
  const { ids, document } = makeDocument();
  const previous = { document: globalThis.document, bridge: globalThis.cashCountNative };
  let disk = null; let beforeImport = null; let failSave = false;
  let accountConfig = { additionalAccounts: [] }; let syncState = null; const calls = [];
  globalThis.document = document;
  globalThis.cashCountNative = { request: async (operation, payload) => {
    calls.push({ operation, payload });
    if (operation === 'loadState') return structuredClone(disk);
    if (operation === 'importBackup') return parseLegacyBackup(structuredClone(mobile));
    if (operation === 'saveState' || operation === 'replaceState') {
      if (failSave) throw new Error('Synthetischer Speicherfehler');
      if (operation === 'replaceState') beforeImport = structuredClone(disk);
      disk = structuredClone(payload.data); return { saved: true };
    }
    if (operation === 'exportBackup') return { exported: true };
    if (operation === 'loadAccountConfig') return structuredClone(accountConfig);
    if (operation === 'saveAccountConfig') { accountConfig = structuredClone(payload.config); return { saved: true }; }
    if (operation === 'loadSyncState') return structuredClone(syncState);
    if (operation === 'saveSyncState') { syncState = structuredClone(payload.state); return { saved: true }; }
    if (operation === 'github' && payload.action === 'getConfig') return { configured: false };
    throw new Error(`Unerwartete Native-Operation: ${operation}`);
  } };
  const app = mountApp(document);
  const view = ids.get('view');
  async function navigate(label) {
    const previousScreen = view.children[0];
    const nav = find(ids.get('navigation'), 'button', node => node.textContent === label);
    assert.ok(nav, `Navigation ${label}`); await nav.fire('click'); await settle();
    if (previousScreen) assert.equal(previousScreen.parentNode, null, `alter Screen nach ${label} entfernt`);
    assert.equal(ids.get('page-title').textContent, label);
    assert.doesNotMatch(view.textContent, /Bereich konnte nicht geöffnet werden/);
  }
  return { app, ids, view, calls, navigate, set failSave(value) { failSave = value; }, get disk() { return structuredClone(disk); }, get beforeImport() { return structuredClone(beforeImport); }, close() { globalThis.document = previous.document; globalThis.cashCountNative = previous.bridge; } };
}
function requireButton(root, label) { const result = button(root, label); assert.ok(result, `Schaltfläche ${label}`); return result; }
function requireField(root, label) { const result = field(root, label); assert.ok(result, `Feld ${label}`); return result; }
async function click(root, label) { await requireButton(root, label).fire('click'); await settle(); }

test('real six-screen journey through native mock retains mobile ledger and IDs', async () => {
  const f = fixture();
  const sourceValues = structuredClone(mobile);
  try {
    await settle();
    assert.deepEqual(f.app.store.getData().ledger.accounts, []);
    assert.match(f.view.textContent, /Zuerst ein Konto einrichten/);
    assert.equal(f.ids.get('page-title').textContent, 'Neue Buchung');
    assert.ok(f.calls.some(call => call.operation === 'loadAccountConfig' && call.payload === null));
    assert.equal(f.calls.filter(call => call.operation === 'saveState').length, 0);
    await click(f.view, 'Backup importieren');
    const replacements = f.calls.filter(call => call.operation === 'replaceState');
    assert.equal(replacements.length, 1);
    assert.deepEqual(Object.keys(replacements[0].payload), ['data']);
    assert.deepEqual(f.beforeImport, null);
    assert.deepEqual(f.app.store.getData().ledger, parseLegacyBackup(mobile).ledger);
    assert.match(f.view.textContent, /Buchung erfassen/);
    const originalLedger = structuredClone(f.app.store.getData().ledger);
    const originalLedgerJson = JSON.stringify(originalLedger);

    await f.navigate('Monatsbudget');
    requireField(f.view, 'Gesamtlimit in Euro').value = '500,00';
    await requireField(f.view, 'Gesamtlimit in Euro').fire('input');
    requireField(f.view, 'Lebensmittel · Limit').value = '300,00';
    await click(f.view, 'Monatsplan speichern');
    assert.equal(f.app.store.getData().budget.months[0].limitCents, 50000);
    assert.equal(f.app.store.getData().budget.months[0].categoryLimits[0].limitCents, 30000);
    assert.match(f.view.textContent, /140,00/);

    requireField(f.view, 'Vorlagenname').value = 'Testmonat';
    requireField(f.view, 'Gesamtlimit der Vorlage in Euro').value = '500,00';
    requireField(f.view, 'Lebensmittel · Vorlagenlimit').value = '300,00';
    await click(f.view, 'Vorlage anlegen');
    assert.equal(f.app.store.getData().budget.templates.length, 1);
    await click(f.view, 'Folgemonat →');
    assert.match(f.view.textContent, /Ein neuer Monat übernimmt nichts automatisch/);
    assert.equal(f.app.store.getData().budget.months.length, 1);
    await click(f.view, 'Vorlage auf diesen Monat anwenden');
    const nextMonth = f.app.store.getData().budget.months.find(row => row.month !== month);
    assert.equal(nextMonth.limitCents, 50000);
    const carry = find(f.view, 'select', node => node.attributes['aria-label'] === 'Übertragsregel');
    assert.ok(carry); carry.value = 'positive';
    await click(f.view, 'Übertragsregel speichern');
    assert.equal(f.app.store.getData().budget.carryovers[0].mode, 'positive');
    assert.match(f.view.textContent, /640,00/);

    // Verteilung: reiner Plan, keine Buchung. Der Betrag „zur Verfügung“ stammt aus dem
    // Budgetlimit des Monats und ist im Screen änderbar.
    await f.navigate('Verteilung');
    assert.match(f.view.textContent, /Verteilen Sie den Betrag/);
    assert.match(f.view.textContent, /500,00/);
    await click(f.view, 'Betrag ändern');
    const limitField = requireField(f.view, 'Betrag zur Verfügung in Euro');
    limitField.value = '500,00';
    await limitField.fire('input');
    await click(f.view, 'Betrag speichern');
    assert.equal(f.app.store.getData().budget.months[0].limitCents, 50000);
    await click(f.view, 'Standardbereiche anlegen');
    assert.equal(f.app.store.getData().budget.areas.length, 5);
    assert.deepEqual(f.app.store.getData().budget.allocations, []);
    assert.equal(f.app.store.getData().ledger.transactions.length, 3);
    assert.match(f.view.textContent, /Rücklagen/);
    // Der Bereichszusatz steht screenreader-only im Text; der sichtbare Buttontext zaehlt.
    const addPosten = descendants(f.view).find(node => node.tagName === 'button' && node.textContent.startsWith('Posten hinzufügen'));
    assert.ok(addPosten, 'Bereich bietet „Posten hinzufügen“');
    await addPosten.fire('click'); await settle();
    const labelField = requireField(f.view, 'Bezeichnung');
    labelField.value = 'Miete';
    await labelField.fire('input');
    const amountField = requireField(f.view, 'Betrag in Euro');
    amountField.value = '450,00';
    await amountField.fire('input');
    await click(f.view, 'Posten anlegen');
    assert.equal(f.app.store.getData().budget.allocations.length, 1);
    assert.equal(f.app.store.getData().budget.allocations[0].amountCents, 45000);
    assert.equal(f.app.store.getData().budget.allocations[0].priority, undefined);
    assert.equal(f.app.store.getData().budget.allocations[0].costType, undefined);
    assert.match(f.view.textContent, /450,00/);
    assert.deepEqual(f.app.store.getData().ledger.transactions.map(row => row.amountCents), [26000, 10000, 5000]);

    await f.navigate('Ziele & Rücklagen');
    requireField(f.view, 'Name').value = 'Jahresversicherung';
    requireField(f.view, 'Jahreskosten / Zielbetrag').value = '600,00';
    await requireField(f.view, 'Jahreskosten / Zielbetrag').fire('input');
    requireField(f.view, 'Fälligkeitsdatum').value = later;
    await click(f.view, 'Ziel anlegen');
    assert.equal(f.app.store.getData().goals.length, 1);
    requireField(f.view, 'Zuweisung in Euro').value = '50,00';
    await requireField(f.view, 'Zuweisung in Euro').fire('input');
    await click(f.view, 'Monatszuweisung speichern');
    assert.equal(f.app.store.getData().goals[0].assignments[0].assignedCents, 5000);

    await f.navigate('Prognose');
    requireField(f.view, 'Fälligkeit').value = date;
    requireField(f.view, 'Betrag in Euro').value = '12,50';
    await requireField(f.view, 'Betrag in Euro').fire('input');
    requireField(f.view, 'Konto').value = IDs.account;
    requireField(f.view, 'Kategorie').value = IDs.food;
    requireField(f.view, 'Zielzuordnung').value = f.app.store.getData().goals[0].id;
    const form = find(f.view, 'form', () => true); assert.ok(form);
    await form.fire('submit'); await settle();
    assert.equal(f.app.store.getData().plans.events.length, 1);
    assert.match(f.view.textContent, /Fälligkeitskalender · 30 Tage/);
    assert.match(f.view.textContent, /Gesamt: 677,50/);
    const actualChoice = find(f.view, 'select', node => node.attributes['aria-label']?.startsWith('Ist-Buchung'));
    assert.ok(actualChoice); actualChoice.value = IDs.expense;
    const matchedAmount = requireField(f.view, 'Teilbetrag in Euro');
    matchedAmount.value = '5,00';
    await matchedAmount.fire('input');
    await click(f.view, 'Mit Ist abgleichen');
    assert.equal(f.app.store.getData().plans.links[0].transactionId, IDs.expense);
    assert.equal(f.app.store.getData().plans.links[0].amountCents, 500);
    assert.match(f.view.textContent, /Ist-Abgleich: synthetic-expense · zugeordnet 5,00 € · offen 7,50 €/);
    assert.match(f.view.textContent, /Gesamt: 682,50/);
    const beforeScenario = f.app.store.getData();
    const saves = f.calls.filter(call => call.operation === 'saveState').length;
    requireField(f.view, 'Plan- oder Regeltermin').value = beforeScenario.plans.events[0].id;
    requireField(f.view, 'Probebetrag in Euro').value = '50,00';
    requireField(f.view, 'Probetermin').value = later;
    await click(f.view, 'Szenario berechnen');
    assert.match(f.view.textContent, /Nur Vorschau:/);
    assert.deepEqual(f.app.store.getData(), beforeScenario);
    assert.equal(f.calls.filter(call => call.operation === 'saveState').length, saves);
    await click(f.view, 'Probe zurücksetzen');
    assert.doesNotMatch(f.view.textContent, /Nur Vorschau:/);
    await click(f.view, '90 Tage');
    assert.match(f.view.textContent, /Fälligkeitskalender · 90 Tage/);
    assert.match(f.view.textContent, /Gesamt: 682,50/);

    await f.navigate('Umschläge');
    requireField(f.view, 'Synthetische Bank').checked = true;
    await click(f.view, 'Umschläge aktivieren');
    assert.deepEqual(f.app.store.getData().envelopes.settings.fundingAccountIds, [IDs.account]);
    requireField(f.view, 'Neuer Umschlag').value = 'Lebensmittel';
    requireField(f.view, 'Zielbezug (optional)').value = f.app.store.getData().goals[0].id;
    await click(f.view, 'Umschlag anlegen');
    assert.equal(f.app.store.getData().envelopes.buckets[0].goalId, f.app.store.getData().goals[0].id);
    requireField(f.view, 'Umschlag').value = f.app.store.getData().envelopes.buckets[0].id;
    requireField(f.view, 'Eurobetrag').value = '60,00';
    await requireField(f.view, 'Eurobetrag').fire('input');
    await click(f.view, 'Jetzt zuweisen');
    assert.equal(f.app.store.getData().envelopes.allocations[0].amountCents, 6000);
    assert.match(f.view.textContent, /Noch unzugewiesen[\s\S]*630,00/);
    await f.navigate('Ziele & Rücklagen');
    assert.match(f.view.textContent, /Durch Umschlag für dieses Ziel nachgewiesen[\s\S]*60,00/);
    assert.match(f.view.textContent, /Virtuell zugewiesen[\s\S]*50,00/);

    await f.navigate('Buchungen & Zuordnung');
    const expenseCards = () => descendants(f.view).filter(node => node.tagName === 'article' && node.dataset.transactionId);
    assert.deepEqual(expenseCards().map(node => node.dataset.transactionId).sort(), [IDs.expense, IDs.otherExpense].sort());
    assert.doesNotMatch(f.view.textContent, /Einnahme\s*\+50,00/);
    await click(f.view, 'Einnahmen');
    assert.deepEqual(expenseCards().map(node => node.dataset.transactionId), [IDs.received]);
    assert.match(f.view.textContent, /50,00/);
    await click(f.view, 'Alle');
    assert.deepEqual(expenseCards().map(node => node.dataset.transactionId).sort(), [IDs.expense, IDs.otherExpense, IDs.received].sort());
    await click(f.view, 'Ausgaben');
    assert.deepEqual(expenseCards().map(node => node.dataset.transactionId).sort(), [IDs.expense, IDs.otherExpense].sort());

    const targetCardBefore = expenseCards().find(node => node.dataset.transactionId === IDs.expense);
    assert.ok(targetCardBefore, 'Buchungskarte für synthetic-expense');
    await click(targetCardBefore, 'Zuordnen');
    const targetCardEditing = expenseCards().find(node => node.dataset.transactionId === IDs.expense);
    const inlineForm = find(targetCardEditing, 'form', () => true);
    assert.ok(inlineForm, 'Inline-Editor für Einzelzuordnung');
    const costField = requireField(inlineForm, 'Kostenart');
    costField.value = 'variable';
    await costField.fire('change');
    const scopeField = requireField(inlineForm, 'Bereich');
    scopeField.value = 'private';
    await scopeField.fire('change');
    const merchantField = requireField(inlineForm, 'Geschäft');
    merchantField.value = 'BioMarkt Synthetik';
    await merchantField.fire('input');
    const locationField = requireField(inlineForm, 'Ort');
    locationField.value = 'Musterstadt';
    await locationField.fire('input');
    const tagsField = requireField(inlineForm, 'Freie Tags (kommagetrennt)');
    tagsField.value = 'Wocheneinkauf, Bio';
    await tagsField.fire('input');
    const savesBeforeAnnotation = f.calls.filter(call => call.operation === 'saveState').length;
    await click(inlineForm, 'Zuordnung speichern');
    assert.equal(f.calls.filter(call => call.operation === 'saveState').length, savesBeforeAnnotation + 1);
    const expectedAnnotations = [{
      transactionId: IDs.expense,
      costType: 'variable',
      scope: 'private',
      merchant: 'BioMarkt Synthetik',
      location: 'Musterstadt',
      tags: ['Wocheneinkauf', 'Bio'],
    }];
    assert.deepEqual(f.app.store.getData().annotations, expectedAnnotations);
    assert.deepEqual(f.disk.annotations, expectedAnnotations);
    assert.equal(JSON.stringify(f.app.store.getData().ledger), originalLedgerJson);
    assert.equal(JSON.stringify(f.disk.ledger), originalLedgerJson);
    assert.match(f.view.textContent, /BioMarkt Synthetik/);
    assert.match(f.view.textContent, /Musterstadt/);
    assert.match(f.view.textContent, /#Wocheneinkauf/);

    await f.navigate('Auswertungen');
    assert.match(f.view.textContent, /Ausgaben nach Bereich/);
    assert.match(f.view.textContent, /Ausgaben nach Geschäft, Ort & Art/);
    assert.match(f.view.textContent, /BioMarkt Synthetik/);
    assert.match(f.view.textContent, /Musterstadt/);
    assert.ok(descendants(f.view).some(node => node.tagName === 'svg'));

    await f.navigate('Erstattungen');
    const refundForm = find(f.view, 'form', () => true); assert.ok(refundForm);
    const selects = descendants(refundForm).filter(node => node.tagName === 'select');
    selects[0].value = IDs.received; selects[1].value = IDs.expense;
    requireField(refundForm, 'Teilbetrag in Euro').value = '12,50';
    await requireField(refundForm, 'Teilbetrag in Euro').fire('input');
    await refundForm.fire('submit'); await settle();
    assert.equal(f.app.store.getData().refunds[0].amountCents, 1250);
    assert.deepEqual(f.app.store.getData().ledger, originalLedger);
    assert.deepEqual(f.disk.ledger, originalLedger);

    await f.navigate('Einstellungen');
    await click(f.view, 'Desktop-Backup als JSON exportieren');
    const exported = f.calls.find(call => call.operation === 'exportBackup');
    assert.deepEqual(exported.payload.data.ledger, originalLedger);
    assert.deepEqual(mobile, sourceValues);
    assert.doesNotMatch(JSON.stringify({ disk: f.disk, exported: exported.payload }), /"(?:token|password|secret|authorization)"\s*:/i);
    await f.app.reload(); await settle();
    assert.deepEqual(f.app.store.getData(), f.disk);
    assert.deepEqual(f.app.store.getData().ledger, originalLedger);
  } finally { f.close(); }
});

test('invalid input and native save failure leave last confirmed root in place', async () => {
  const f = fixture();
  try {
    await settle(); await click(f.view, 'Backup importieren'); await f.navigate('Monatsbudget');
    const baseline = f.app.store.getData();
    const saves = f.calls.filter(call => call.operation === 'saveState').length;
    requireField(f.view, 'Gesamtlimit in Euro').value = '100,00';
    requireField(f.view, 'Lebensmittel · Limit').value = '101,00';
    await click(f.view, 'Monatsplan speichern');
    assert.equal(f.calls.filter(call => call.operation === 'saveState').length, saves);
    assert.deepEqual(f.app.store.getData(), baseline);
    f.failSave = true;
    requireField(f.view, 'Gesamtlimit in Euro').value = '500,00';
    requireField(f.view, 'Lebensmittel · Limit').value = '300,00';
    await click(f.view, 'Monatsplan speichern');
    assert.deepEqual(f.app.store.getData(), baseline);
    assert.deepEqual(f.disk, baseline);
    assert.match(f.ids.get('storage-status').textContent, /Speichern fehlgeschlagen/);
  } finally { f.close(); }
});
