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

// --- Zuordnung: Regeln und Vorschlaege (P3) ------------------------------

// Normalisiert ein Regelmuster. Es wird wie eine Beschreibung normalisiert
// (Kleinschreibung, ohne Umlaute, ohne Ziffern), aber der Platzhalter "*"
// bleibt erhalten: er steht fuer eine beliebige Zeichenfolge.
export function normalizePattern(pattern) {
  let value = String(pattern ?? '');
  value = stripDiacritics(value).toLowerCase();
  value = value.replace(/\d+/g, ' ');
  value = value.replace(/[^a-z0-9.*&+ ]+/g, ' ');
  return value.replace(/\s+/g, ' ').trim();
}

// Prueft ein Muster gegen einen normalisierten Text. Das Muster muss den Text
// vollstaendig treffen; "*" steht fuer eine beliebige Zeichenfolge. Ohne
// Verankerung wuerde "abo" auch in "tabort" greifen.
export function matchesPattern(normalized, pattern) {
  const text = String(normalized ?? '').trim();
  const raw = normalizePattern(pattern);
  if (!text || !raw) return false;
  // Alle Metazeichen ausser "*" ausschalten, dann "*" zum Platzhalter machen.
  // Der Leerraum vor "*" wird mit verschluckt: "einzahlung von *" trifft auch
  // den Text "einzahlung von".
  const source = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s*\\\*/g, '.*');
  return new RegExp('^' + source + '$', 'i').test(text);
}

// Die passende Regel. Die juengste Regel gewinnt: gesucht wird von hinten.
export function matchRule(rules, row) {
  const key = normalizeDescription(row?.description);
  if (!key) return null;
  const list = Array.isArray(rules) ? rules : [];
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const rule = list[index];
    if (!rule || typeof rule.pattern !== 'string') continue;
    if (matchesPattern(key, rule.pattern)) return rule;
  }
  return null;
}

// Der Text einer bestehenden Buchung: bei importierten die Originalbeschreibung,
// sonst die Notiz.
export function transactionText(transaction) {
  return transaction?.import?.rawDescription ?? transaction?.note ?? '';
}

// Vorschlag aus bisherigen Buchungen: die haeufigste Kategorie zu derselben
// normalisierten Beschreibung und derselben Richtung. Beruecksichtigt werden
// die Originalbeschreibung importierter Buchungen, die Notiz und der als
// Geschaeft hinterlegte Name.
export function suggestCategory(row, transactions = [], options = {}) {
  const key = normalizeDescription(row?.description);
  if (!key) return null;
  const direction = directionOfRow(row);
  const merchants = new Map();
  for (const annotation of (Array.isArray(options.annotations) ? options.annotations : [])) {
    if (annotation && typeof annotation.transactionId === 'string' && typeof annotation.merchant === 'string') {
      merchants.set(annotation.transactionId, annotation.merchant);
    }
  }
  const counts = new Map();
  for (const transaction of transactions) {
    if (!transaction || typeof transaction.id !== 'string') continue;
    if (directionOfTransaction(transaction) !== direction) continue;
    if (!transaction.categoryId) continue;
    const candidates = [transactionText(transaction), merchants.get(transaction.id) ?? ''];
    if (!candidates.some(text => normalizeDescription(text) === key)) continue;
    counts.set(transaction.categoryId, (counts.get(transaction.categoryId) ?? 0) + 1);
  }
  if (counts.size === 0) return null;
  let best = null;
  for (const [categoryId, count] of counts) {
    if (!best || count > best.count) best = { categoryId, count };
  }
  return best;
}

// Erzeugt eine Regel. Das Muster wird normalisiert gespeichert; die ID
// kommt von aussen (der Core ratet keine IDs). Kategorie, Konto und Vertrag
// werden bewusst NICHT auf Existenz geprueft: eine geloeschte Kategorie macht
// die Regel wirkungslos, aber nicht ungueltig.
export function createRule(options = {}) {
  const pattern = normalizePattern(options.pattern);
  if (!pattern) {
    throw new Error('Eine Regel braucht ein Muster.');
  }
  if (typeof options.id !== 'string' || !options.id.trim()) {
    throw new Error('Eine Regel braucht eine Id.');
  }
  const rule = { id: options.id, pattern };
  if (options.categoryId) rule.categoryId = options.categoryId;
  if (options.accountId) rule.accountId = options.accountId;
  if (options.recurringId) rule.recurringId = options.recurringId;
  if (options.ignore === true) rule.ignore = true;
  if (options.batchId) rule.createdFrom = options.batchId;
  return rule;
}

// Ordnet jeder Zeile eine Regel oder einen Vorschlag zu. Eine Regel hat Vorrang
// vor dem Vorschlag; eine Regel ohne Kategorie faellt auf den Vorschlag zurueck.
export function applyRules(rows, options = {}) {
  const { rules = [], transactions = [], accountId = null, annotations = [] } = options;
  const list = Array.isArray(rows) ? rows : [];
  return list.map(row => {
    const rule = matchRule(rules, row);
    if (rule && rule.ignore === true) {
      return {
        rule,
        source: 'rule',
        categoryId: null,
        accountId: rule.accountId ?? accountId,
        recurringId: null,
        ignore: true,
        suggestion: null,
      };
    }
    const suggestion = rule?.categoryId ? null : suggestCategory(row, transactions, { annotations });
    if (rule) {
      return {
        rule,
        source: 'rule',
        categoryId: rule.categoryId ?? suggestion?.categoryId ?? null,
        accountId: rule.accountId ?? accountId,
        recurringId: rule.recurringId ?? null,
        ignore: false,
        suggestion,
      };
    }
    return {
      rule: null,
      source: suggestion ? 'suggestion' : 'none',
      categoryId: suggestion?.categoryId ?? null,
      accountId,
      recurringId: null,
      ignore: false,
      suggestion,
    };
  });
}

// Die Provenienz einer importierten Buchung. Sie reist mit der Buchung ins
// Ledger, damit der naechste Import denselben Vorgang wiedererkennt. Der
// Kontostand gehoert dazu, aber nicht in den Fingerprint.
export function importProvenance(row, options = {}) {
  const batchId = String(options.batchId ?? '').trim();
  if (!batchId) throw new Error('Ein Import braucht eine Batch-Id.');
  const fingerprint = String(options.fingerprint ?? '').trim();
  if (!fingerprint) throw new Error('Ein Import braucht einen Fingerprint.');
  const provenance = {
    source: String(options.source ?? 'revolut'),
    batchId,
    fingerprint,
    rawDescription: String(row?.description ?? '').slice(0, 500),
  };
  if (row?.completedAt) provenance.completedAt = row.completedAt;
  if (options.importedAt) provenance.importedAt = String(options.importedAt);
  if (Number.isSafeInteger(row?.balanceCents)) provenance.balanceCents = row.balanceCents;
  return provenance;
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
