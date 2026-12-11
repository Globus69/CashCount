import { sha256Hex } from './hash.mjs';
import { stripDiacritics } from './statements/normalize.mjs';

// Doppelte und moegliche Duplikate beim Import erkennen.
//
// Wichtig: Die Normalisierung der Beschreibung ist ab hier fix. Sie geht in
// den Fingerprint ein, und ein spaeterer Aenderungsalgorithmus wuerde alle
// bereits gespeicherten Fingerprints entwerten.
//
// Der Fingerprint enthaelt bewusst NICHT den Kontostand: der Kontostand
// laeuft ueber den Exportzeitraum und verschiebt sich, sobald ein spaeterer
// Export ein anderes Zeitfenster abdeckt. Ein Fingerprint mit Kontostand
// waere damit ueber Exportgrenzen hinweg unbrauchbar - genau die Faelle, die
// hier erkannt werden sollen, wuerden durchrutschen. Der Kontostand wird
// stattdessen genutzt, um innerhalb einer Datei zwei Zeilen mit gleichem
// Fingerprint zu unterscheiden: gleicher Kontostand bedeutet derselbe
// Vorgang, unterschiedlicher Kontostand bedeutet zwei verschiedene Vorgaenge.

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

export async function importFingerprint(row) {
  return sha256Hex([
    String(row?.date ?? ''),
    String(row?.amountCents ?? 0),
    String(row?.currency ?? '').toUpperCase(),
    normalizeDescription(row?.description),
  ].join('|'));
}

// Zusaetzlicher Fingerprint mit Kontostand. Er wird nur innerhalb einer
// Datei zum Unterscheiden zweier Zeilen mit gleichem Inhalt benutzt und
// nicht dauerhaft gespeichert.
export async function importFileFingerprint(row) {
  return sha256Hex([
    String(row?.date ?? ''),
    String(row?.amountCents ?? 0),
    String(row?.currency ?? '').toUpperCase(),
    normalizeDescription(row?.description),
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

// Prueft je Zeile gegen den Bestand und gegen die uebrigen Zeilen der Datei.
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
    fingerprint: await importFingerprint(row),
    fileFingerprint: await importFileFingerprint(row),
  })));

  const known = new Map();
  for (const transaction of transactions) {
    const value = transaction?.import?.fingerprint;
    if (typeof value === 'string' && value && !known.has(value)) known.set(value, transaction);
  }

  const results = [];
  const seen = new Map();

  for (let index = 0; index < list.length; index += 1) {
    const row = list[index];
    const { fingerprint, fileFingerprint } = prints[index];
    const amount = Math.abs(Number(row?.amountCents ?? 0));
    const day = dayNumber(row?.date);
    const direction = directionOfRow(row);
    let status = 'new';
    let match = null;

    const existing = known.get(fingerprint);
    if (existing) {
      status = 'duplicate';
      match = { source: 'ledger', transactionId: existing.id, reason: 'gleicher Fingerprint' };
    } else {
      const earlier = seen.get(fingerprint);
      if (earlier) {
        const earlierBalance = earlier.balanceCents;
        const balance = row?.balanceCents ?? null;
        if (earlierBalance !== null && balance !== null) {
          if (earlierBalance === balance) {
            status = 'duplicate';
            match = {
              source: 'file',
              rowIndex: earlier.index,
              reason: 'derselbe Vorgang zweimal in der Datei',
            };
          }
        } else {
          status = 'possible';
          match = {
            source: 'file',
            rowIndex: earlier.index,
            reason: 'gleicher Inhalt, aber der Kontostand fehlt zum Vergleich',
          };
        }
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
    }

    if (!seen.has(fingerprint)) {
      seen.set(fingerprint, { index, balanceCents: row?.balanceCents ?? null });
    }
    results.push({ index, fingerprint, fileFingerprint, status, match, scoped: accountId !== null });
  }

  return results;
}
