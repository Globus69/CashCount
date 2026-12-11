import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { parseCsv } from '../core/statements/csv.mjs';
import { parseDecimalCents } from '../core/statements/money.mjs';
import { parseStatementDay } from '../core/statements/dates.mjs';
import {
  normalizeToken, mapColumns, routeOfType, stateOfState,
} from '../core/statements/normalize.mjs';
import {
  revolutAdapter, detectStatement, StatementError, defineAdapter, resolveColumns,
} from '../core/statements/index.mjs';

const fixture = name => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

// --- CSV-Leser ---------------------------------------------------------

test('CSV-Leser entfernt ein BOM und toleriert CRLF und LF', () => {
  const rows = parseCsv('\uFEFFa,b\r\nc,d\n');
  assert.deepEqual(rows, [['a', 'b'], ['c', 'd']]);
});

test('CSV-Leser liest Felder, nicht Zeilen: Komma und Zeilenumbruch im Feld', () => {
  const rows = parseCsv('a,"x,y",c\n"z\nw",b,2\n');
  assert.deepEqual(rows, [['a', 'x,y', 'c'], ['z\nw', 'b', '2']]);
});

test('CSV-Leser behandelt ein doppeltes Anfuehrungszeichen als escapes Zeichen', () => {
  const rows = parseCsv('"Muster ""Sonder""",1\n');
  assert.equal(rows[0][0], 'Muster "Sonder"');
});

test('CSV-Leser entfernt Leerzeilen am Dateiende', () => {
  assert.deepEqual(parseCsv('a,b\n\n'), [['a', 'b']]);
});

test('CSV-Leser erlaubt ein anderes Trennzeichen', () => {
  assert.deepEqual(parseCsv('a;b\n', { delimiter: ';' }), [['a', 'b']]);
});

test('CSV-Leser meldet ein nicht geschlossenes Anfuehrungszeichen', () => {
  assert.throws(() => parseCsv('"offen,1\n'), error => (
    error instanceof StatementError && error.code === 'CSV_QUOTE'
  ));
});

test('CSV-Leser begrenzt die Zeilenzahl', () => {
  assert.throws(() => parseCsv('a\nb\nc\n', { maxRows: 2 }), error => (
    error instanceof StatementError && error.code === 'CSV_TOO_MANY_ROWS'
  ));
});

// --- Betraege ----------------------------------------------------------

test('Betragsparser liest englische Dezimalpunkte als Cent-Integer', () => {
  assert.equal(parseDecimalCents('12.34'), 1234);
  assert.equal(parseDecimalCents('-12.34'), -1234);
  assert.equal(parseDecimalCents('12'), 1200);
  assert.equal(parseDecimalCents('0.5'), 50);
  assert.equal(parseDecimalCents(' 4.90 '), 490);
});

test('Betragsparser weist Tausendertrennung und drei Nachkommastellen ab', () => {
  for (const wrong of ['1.234', '1,234.56', '12.345', '1 234,56', 'EUR 12.34', '']) {
    assert.throws(() => parseDecimalCents(wrong), error => (
      error instanceof StatementError
      && (error.code === 'AMOUNT_FORMAT' || error.code === 'AMOUNT_EMPTY')
    ), `sollte abweisen: ${wrong}`);
  }
});

// --- Datum --------------------------------------------------------------

test('Datumsparser reduziert Zeitstempel auf den Kalendertag', () => {
  assert.equal(parseStatementDay('2026-04-29 09:46:36'), '2026-04-29');
  assert.equal(parseStatementDay('2026-04-29'), '2026-04-29');
  assert.equal(parseStatementDay('29.04.2026'), '2026-04-29');
  assert.equal(parseStatementDay('29/04/2026'), '2026-04-29');
  assert.equal(parseStatementDay(''), null);
});

test('Datumsparser lehnt ungueltige Kalendertage ab', () => {
  assert.equal(parseStatementDay('2026-02-30'), null);
  assert.equal(parseStatementDay('32.01.2026'), null);
  assert.equal(parseStatementDay('99.99.9999'), null);
  assert.equal(parseStatementDay('irgendwas'), null);
});

// --- Normalisierung -----------------------------------------------------

test('Normalisierung erzeugt schluesselartige Token', () => {
  assert.equal(normalizeToken('Gebühr'), 'gebuhr');
  assert.equal(normalizeToken('Rückerstattung'), 'ruckerstattung');
  assert.equal(normalizeToken('Überweisung'), 'uberweisung');
  assert.equal(normalizeToken('Währung'), 'wahrung');
  assert.equal(normalizeToken('Straße'), 'strasse');
  assert.equal(normalizeToken('Card Payment'), 'cardpayment');
});

test('Spaltenzuordnung erkennt die deutsche und die englische Kopfzeile', () => {
  const de = mapColumns([
    'Art', 'Produkt', 'Datum des Beginns', 'Datum des Abschlusses',
    'Beschreibung', 'Betrag', 'Gebühr', 'Währung', 'Status', 'Kontostand',
  ]);
  assert.deepEqual(de, {
    type: 0, product: 1, started: 2, completed: 3, description: 4,
    amount: 5, fee: 6, currency: 7, state: 8, balance: 9,
  });

  const en = mapColumns([
    'Type', 'Product', 'Started Date', 'Completed Date', 'Description',
    'Amount', 'Fee', 'Currency', 'State', 'Balance',
  ]);
  assert.deepEqual(en, {
    type: 0, product: 1, started: 2, completed: 3, description: 4,
    amount: 5, fee: 6, currency: 7, state: 8, balance: 9,
  });
});

test('Transaktionstypen werden unabhaengig von der Sprache zugeordnet', () => {
  assert.equal(routeOfType('Kartenbezahlung').route, 'expense');
  assert.equal(routeOfType('Geldautomat:').route, 'expense');
  assert.equal(routeOfType('Belastung').route, 'expense');
  assert.equal(routeOfType('Rev Zahlung').route, 'expense');
  assert.equal(routeOfType('Card Payment').route, 'expense');
  assert.equal(routeOfType('Direct Debit').route, 'expense');
  assert.equal(routeOfType('Rückerstattung').route, 'income');
  assert.equal(routeOfType('Card Refund').route, 'income');
  assert.equal(routeOfType('Einzahlung').route, 'topup');
  assert.equal(routeOfType('Topup').route, 'topup');
  assert.equal(routeOfType('Transfer').route, 'transfer');
  assert.equal(routeOfType('Umtausch').route, 'exchange');
  assert.equal(routeOfType('Exchange').route, 'exchange');
  assert.equal(routeOfType('Fee').route, 'fee');
  assert.equal(routeOfType('Gebühr').route, 'fee');
  assert.equal(routeOfType('Unbekannt').route, null);
});

test('Status wird auf die Buchbarkeit abgebildet', () => {
  assert.equal(stateOfState('ABGESCHLOSSEN').state, 'completed');
  assert.equal(stateOfState('COMPLETED').state, 'completed');
  assert.equal(stateOfState('STORNIERT').state, 'reverted');
  assert.equal(stateOfState('PENDING').state, 'pending');
  assert.equal(stateOfState('Vorerstige').state, null);
});

// --- Adapter ------------------------------------------------------------

test('Der Adapter erkennt die deutsche und die englische Revolut-Datei', () => {
  assert.equal(detectStatement(fixture('revolut-de.csv')).adapter.id, 'revolut');
  assert.equal(detectStatement(fixture('revolut-en.csv')).adapter.id, 'revolut');
});

test('Der Adapter lehnt eine fremde Datei ab', () => {
  assert.throws(() => detectStatement('Foo,Bar\n1,2\n'), error => (
    error instanceof StatementError && error.code === 'ADAPTER_UNKNOWN'
  ));
});

test('Ein Adapter ohne parse()-Funktion wird abgewiesen', () => {
  assert.throws(() => defineAdapter({ id: 'x' }), error => (
    error instanceof StatementError && error.code === 'ADAPTER_PARSE'
  ));
});

test('resolveColumns meldet fehlende Pflichtspalten', () => {
  assert.throws(() => resolveColumns(['Art', 'Beschreibung'], ['type', 'amount']), error => (
    error instanceof StatementError && error.code === 'COLUMNS_MISSING'
  ));
});

test('Die deutsche Datei wird vollstaendig und rueckwaertsbuchaeig gelesen', () => {
  const result = revolutAdapter.parse(fixture('revolut-de.csv'));
  assert.equal(result.adapter, 'revolut');
  assert.equal(result.rows.length, 13);
  assert.equal(result.stats.total, 13);
  assert.deepEqual([...result.currencies].sort(), ['EUR', 'USD']);

  const topup = result.rows[0];
  assert.equal(topup.route, 'topup');
  assert.equal(topup.bookable, false);
  assert.equal(topup.amountCents, 50000);

  const card = result.rows[1];
  assert.equal(card.route, 'expense');
  assert.equal(card.bookable, true);
  assert.equal(card.bookingType, 'expense');
  assert.equal(card.bookingAmountCents, 490);
  // Buchungsdatum ist das Abschlussdatum, nicht das Begleitdatum.
  assert.equal(card.startedAt, '2026-01-07');
  assert.equal(card.date, '2026-01-08');
  assert.equal(card.currency, 'EUR');

  const transfer = result.rows[3];
  assert.equal(transfer.route, 'transfer');
  assert.equal(transfer.bookable, false);

  // Geldautomat: 50,00 Ausgabe plus 1,00 Gebuehr als eigene Buchung.
  const atm = result.rows[5];
  assert.equal(atm.feeCents, 100);
  assert.equal(atm.feeTreatment, 'separate');
  assert.equal(atm.bookingAmountCents, 5000);
  assert.equal(atm.separateFeeCents, 100);

  // Belastung: der Betrag ist 0, die Gebuehr ist die eigentliche Buchung.
  const debit = result.rows[6];
  assert.equal(debit.amountCents, 0);
  assert.equal(debit.feeCents, 1200);
  assert.equal(debit.feeTreatment, 'separate');
  assert.equal(debit.bookingAmountCents, 1200);
  assert.equal(debit.separateFeeCents, 0);
  assert.equal(debit.bookable, true);

  const refund = result.rows[7];
  assert.equal(refund.route, 'income');
  assert.equal(refund.bookingType, 'income');
  assert.equal(refund.bookingAmountCents, 990);

  // Stornierte Zeile: sichtbar in der Vorschau, aber nie gebucht.
  const reverted = result.rows[8];
  assert.equal(reverted.state, 'reverted');
  assert.equal(reverted.bookable, false);
  // rowIndex ist die Zeilennummer in der Datei: Zeile 1 ist die Kopfzeile.
  assert.ok(result.warnings.some(w => w.code === 'STATE_NOT_COMPLETED' && w.rowIndex === 10));

  // Leeres Abschlussdatum: Rueckfall auf das Begleitdatum.
  const noCompletion = result.rows[10];
  assert.equal(noCompletion.completedAt, null);
  assert.equal(noCompletion.date, '2026-01-21');
  assert.equal(noCompletion.bookable, true);

  // Waehrungswechsel: der Kontostand laeuft je Waehrung.
  const usd = result.rows[11];
  assert.equal(usd.currency, 'USD');
  assert.equal(usd.balanceCents, 10000);
  const usdFee = result.rows[12];
  assert.equal(usdFee.feeCents, 4);
  assert.equal(usdFee.feeTreatment, 'separate');
  assert.equal(usdFee.separateFeeCents, 4);

  assert.ok(result.warnings.some(w => w.code === 'MULTIPLE_CURRENCIES'));
});

test('Die englische Datei nutzt dieselben Routen', () => {
  const result = revolutAdapter.parse(fixture('revolut-en.csv'));
  assert.equal(result.rows.length, 8);
  assert.equal(result.rows[0].route, 'topup');
  assert.equal(result.rows[1].route, 'expense');
  assert.equal(result.rows[2].route, 'expense');
  assert.equal(result.rows[2].feeTreatment, 'separate');
  assert.equal(result.rows[3].route, 'fee');
  assert.equal(result.rows[4].route, 'exchange');
  assert.equal(result.rows[5].route, 'income');
  assert.equal(result.rows[6].route, 'expense');
  assert.equal(result.rows[7].state, 'pending');
  assert.equal(result.rows[7].bookable, false);
});

test('Sonderzeichen in Beschreibungen ueberstehen den Leser', () => {
  const result = revolutAdapter.parse(fixture('revolut-sonderzeichen.csv'));
  assert.equal(result.rows.length, 3);
  assert.equal(result.rows[0].description, 'Musterladen, Berlin Mitte');
  assert.equal(result.rows[1].description, 'Musterbuch "Sonder"\nmit Zeilenumbruch');
  assert.equal(result.rows[1].bookingAmountCents, 500);
  assert.equal(result.rows[2].bookingAmountCents, 401);
});

test('Eine Datei ohne Zeilen liefert keine Buchungen', () => {
  const result = revolutAdapter.parse(fixture('revolut-kopf.csv'));
  assert.equal(result.rows.length, 0);
  assert.equal(result.stats.total, 0);
});

test('Defekte Zeilen erzeugen Warnungen und keinen Abbruch', () => {
  const result = revolutAdapter.parse(fixture('revolut-defekt.csv'));
  const codes = result.warnings.map(w => w.code);
  assert.ok(codes.includes('AMOUNT_FORMAT'));
  assert.ok(codes.includes('MISSING_DATE'));
  assert.ok(codes.includes('UNKNOWN_TYPE'));
  assert.ok(codes.includes('CURRENCY_INVALID'));
  assert.equal(result.rows.length, 4);
  assert.equal(result.rows[0].amountCents, null);
  assert.equal(result.rows[0].bookable, false);
  assert.equal(result.rows[1].date, null);
  assert.equal(result.rows[1].bookable, false);
  assert.equal(result.rows[2].route, 'unknown');
  assert.equal(result.rows[2].bookable, false);
});

test('Die Gebuehrbehandlung bleibt offen, wenn der Kontostand nicht passt', () => {
  const text = [
    'Art,Produkt,Datum des Beginns,Datum des Abschlusses,Beschreibung,Betrag,Gebühr,Währung,Status,Kontostand',
    'Geldautomat:,Giro,2026-01-13 19:00:00,2026-01-13 19:00:05,Bargeldauszahlung,-50.00,1.00,EUR,ABGESCHLOSSEN,999.00',
  ].join('\n');
  const result = revolutAdapter.parse(text);
  assert.equal(result.rows[0].feeTreatment, 'unknown');
  assert.ok(result.warnings.some(w => w.code === 'FEE_TREATMENT_UNCERTAIN'));
});

// --- Waehrungstausch: die Paarbildung (F7/R1) -----------------------------

test('Ein Waehrungstausch wird aus zwei Zeilen mit demselben Zeitstempel gebildet', () => {
  const text = fixture('revolut-umtausch.csv');
  const detected = detectStatement(text);
  const parsed = revolutAdapter.parse(text, { rows: detected.rows });
  assert.equal(parsed.exchangePairs.length, 2, 'zwei eindeutige Paare, eines mehrdeutig');
  const pair = parsed.exchangePairs[0];
  assert.equal(pair.timestamp, '2026-04-29 09:46:36');
  assert.deepEqual(pair.exchange, {
    fromAmountCents: 244500, fromCurrency: 'USD',
    toAmountCents: 208706, toCurrency: 'EUR',
  });
  const withExchange = parsed.rows.filter(row => row.exchange);
  assert.equal(withExchange.length, 4, 'die Zeilen beider Paare tragen die Angabe');
  assert.deepEqual(withExchange[0].exchange, pair.exchange);
  assert.deepEqual(withExchange[1].exchange, pair.exchange);
});

test('Ein mehrdeutiger Waehrungstausch wird gemeldet und nicht geraten', () => {
  const text = fixture('revolut-umtausch.csv');
  const detected = detectStatement(text);
  const parsed = revolutAdapter.parse(text, { rows: detected.rows });
  const ambiguous = parsed.warnings.filter(warning => warning.code === 'EXCHANGE_AMBIGUOUS');
  assert.equal(ambiguous.length, 1);
  assert.match(ambiguous[0].message, /3 Umtauschzeilen/);
  const atTime = parsed.rows.filter(row => row.completedAtTime === '2026-11-01 10:00:00');
  assert.equal(atTime.length, 3);
  assert.ok(atTime.every(row => row.exchange === undefined), 'ohne eindeutiges Paar keine Angabe');
});

test('Die Waehrungen einer Datei werden nicht umgerechnet (F9)', () => {
  const text = fixture('revolut-umtausch.csv');
  const detected = detectStatement(text);
  const parsed = revolutAdapter.parse(text, { rows: detected.rows });
  assert.deepEqual(parsed.currencies.sort(), ['EUR', 'GBP', 'USD']);
  const warning = parsed.warnings.find(entry => entry.code === 'MULTIPLE_CURRENCIES');
  assert.ok(warning, 'die Datei meldet ihre Waehrungen');
  assert.match(warning.message, /nicht umgerechnet/);
  assert.doesNotMatch(warning.message, /eigenes Konto/);
});

test('Der Adapter liefert den Zeitstempel des Abschlusses fuer die Paarbildung', () => {
  const text = fixture('revolut-umtausch.csv');
  const detected = detectStatement(text);
  const parsed = revolutAdapter.parse(text, { rows: detected.rows });
  assert.equal(parsed.rows[0].completedAtTime, '2026-04-29 09:46:36');
  assert.equal(parsed.rows[0].date, '2026-04-29');
});
