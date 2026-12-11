import { sha256Hex } from './hash.mjs';
import { stripDiacritics } from './statements/normalize.mjs';

// Doppelte und moegliche Duplikate beim Import erkennen.
//
// Der Fingerprint enthaelt den **Begleitzeitstempel mit Sekunden**, den Typ,
// das Produkt, die Waehrung, den Betrag in Cent und die normalisierte
// Beschreibung. Er enthaelt bewusst **nicht** den Kontostand: der
// Kontostand laeuft ueber den Exportzeitraum und verschiebt sich, sobald ein
// spaeterer Export ein anderes Zeitfenster abdeckt. Ein Fingerprint mit
// Kontostand waere damit ueber Exportgrenzen hinweg unbrauchbar - genau die
// Faelle, die hier erkannt werden sollen, wuerden durchrutschen.
//
// Innerhalb **einer** Datei kann derselbe Fingerprint mehrfach vorkommen:
// zwei echte Vorgaenge in derselben Sekunde. Sie werden nicht verworfen,
// sondern bekommen eine laufende Nummer ("#1", "#2"). Die Nummern sind
// dateibezogen und damit bei einem erneuten Import derselben Datei stabil.
//
// Fehlt der Zeitstempel (Formatabweichung), faellt der Fingerprint auf das
// Datum zurueck und die Zeile wird als "Duplikatpruefung unsicher" gemeldet.
//
// Wichtig: Die Normalisierung der Beschreibung ist ab hier fix. Sie geht in
// den Fingerprint ein, und ein spaeterer Aenderungsalgorithmus wuerde alle
// bereits gespeicherten Fingerprints entwerten.

export const DUPLICATE_TOLERANCE_DAYS = 2;

// Normalisiert eine Beschreibung auf einen Regelschluessel:
// Kleinschreibung, ohne Umlaute, ohne Ziffern, ohne Karten- und Ortsangaben.
export function normalizeDescription(text) {
  let value = String(text ?? '');
  // Kartenmasken, Orts- und Referenzangaben nach einem Sternchen entfernen
  // (Beispiel: "Einzahlung von *5024", "Booking.com*AMSTERDAM").
  value = value.replace(/\*[^\s]+/g, ' ');
  // Ziffern und damit Karten-, Beleg- und Referenznummern entfernen.
  value = value.replace(/\d+/g, ' ');
  value = stripDiacritics(value).toLowerCase();
  value = value.replace(/[^a-z0-9.*&+]+/g, ' ');
  return value.replace(/\s+/g, ' ').trim();
}

// Der Fingerprint einer Zeile. Ohne Zeitstempel wird das Datum verwendet.
export async function importFingerprint(row) {
  return sha256Hex(fingerprintKey(row));
}

export function fingerprintKey(row) {
  return [
    String(row?.startedAtTime ?? row?.date ?? ''),
    String(row?.typeRaw ?? '').trim(),
    String(row?.product ?? '').trim(),
    String(row?.currency ?? '').toUpperCase(),
    String(row?.amountCents ?? 0),
    normalizeDescription(row?.description),
  ].join('|');
}

// Zusaetzlicher Fingerprint mit Kontostand. Er dient nur als Hinweis bei
// unklaren Treffern und wird nicht dauerhaft gespeichert.
export async function importFileFingerprint(row) {
  return sha256Hex([
    fingerprintKey(row),
    String(row?.balanceCents ?? ''),
  ].join('|'));
}

function dayNumber(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''));
  if (!match) return null;
  return Math.floor(Date.UTC(+match[1], +match[2] - 1, +match[3]) / 86400000);
}

const directionOfRow = row => (
  row?.route
    ? (row.route === 'income' ? 'income' : 'expense')
    : (Number(row?.amountCents ?? 0) < 0 ? 'expense' : 'income')
);

const directionOfTransaction = transaction => (
  transaction?.type === 'income' ? 'income' : 'expense'
);

// Prueft je Zeile gegen den Bestand.
//
// status: 'new'      - nichts gefunden
//         'duplicate'- derselbe Vorgang existiert bereits
//         'possible' - moeglicherweise derselbe Vorgang, der Nutzer entscheidet
export async function findDuplicates(rows, options = {}) {
  const {
    transactions = [],
    accountId = null,
    toleranceDays = DUPLICATE_TOLERANCE_DAYS,
  } = options;
  const list = Array.isArray(rows) ? rows : [];

  const prints = await Promise.all(list.map(async row => ({
    base: await importFingerprint(row),
    fileFingerprint: await importFileFingerprint(row),
    timeMissing: !row?.startedAtTime,
  })));

  // Laufende Nummer je Basis-Fingerprint. Mehrere Zeilen mit gleichem
  // Fingerprint in einer Datei sind verschiedene Vorgaenge in derselben
  // Sekunde und werden nicht verworfen.
  const totals = new Map();
  for (const entry of prints) totals.set(entry.base, (totals.get(entry.base) ?? 0) + 1);
  const counters = new Map();
  for (const entry of prints) {
    const occurrence = (counters.get(entry.base) ?? 0) + 1;
    counters.set(entry.base, occurrence);
    entry.occurrence = occurrence;
    entry.colliding = totals.get(entry.base) > 1;
    entry.fingerprint = entry.colliding ? `${entry.base}#${occurrence}` : entry.base;
  }

  const known = new Map();
  for (const transaction of transactions) {
    const value = transaction?.import?.fingerprint;
    if (typeof value === 'string' && value && !known.has(value)) known.set(value, transaction);
  }

  const results = [];
  for (let index = 0; index < list.length; index += 1) {
    const row = list[index];
    const { fingerprint, fileFingerprint, timeMissing, occurrence, colliding } = prints[index];
    const amount = Math.abs(Number(row?.amountCents ?? 0));
    const day = dayNumber(row?.date);
    const direction = directionOfRow(row);
    let status = 'new';
    let match = null;

    const existing = known.get(fingerprint);
    if (existing) {
      status = 'duplicate';
      match = {
        source: 'ledger',
        transactionId: existing.id,
        reason: 'gleicher Fingerprint',
      };
    } else if (accountId !== null && day !== null) {
      const candidate = transactions.find(transaction => (
        transaction
        && typeof transaction.id === 'string'
        && Math.abs(Number(transaction.amountCents ?? 0)) === amount
        && transaction.accountId === accountId
        && directionOfTransaction(transaction) === direction
        && dayNumber(transaction.date) !== null
        && Math.abs(dayNumber(transaction.date) - day) <= toleranceDays
      ));
      if (candidate) {
        status = 'possible';
        match = {
          source: 'ledger',
          transactionId: candidate.id,
          reason: 'gleicher Betrag und gleiches Konto, Datum innerhalb der Toleranz',
        };
      }
    }

    // Der Kontostand ist nur ein Hinweis bei unklaren Treffern.
    const hint = match ? balanceHint(match.transactionId, transactions, row) : null;

    results.push({
      index,
      fingerprint,
      fileFingerprint,
      occurrence,
      colliding,
      uncertain: timeMissing,
      status,
      match,
      hint,
      scoped: accountId !== null,
    });
  }

  return results;
}

// Vergleicht den gespeicherten Kontostand mit dem der Datei. Ein
// abweichender Kontostand ist kein Fehler, aber ein Hinweis, dass der
// Treffer zusaetzlich angesehen werden sollte.
function balanceHint(transactionId, transactions, row) {
  const stored = transactions.find(transaction => transaction?.id === transactionId);
  const storedBalance = stored?.import?.balanceCents;
  const current = row?.balanceCents;
  if (storedBalance === undefined || storedBalance === null) return null;
  if (current === undefined || current === null) return null;
  return storedBalance === current ? null : 'Der Kontostand weicht vom gespeicherten Vorgang ab.';
}
