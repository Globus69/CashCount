import { sha256Hex } from './hash.mjs';
import { germanize, stripDiacritics } from './statements/normalize.mjs';
import { RULE_TARGETS } from './model.mjs';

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
  let value = germanize(text);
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
    transfers = [],
    accountId = null,
    toleranceDays = DUPLICATE_TOLERANCE_DAYS,
  } = options;
  const list = Array.isArray(rows) ? rows : [];
  const transferList = Array.isArray(transfers) ? transfers : [];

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

  // Bekannte Fingerprints aus Buchungen und Umbuchungen. Die Anzahl je
  // Fingerprint dient der Toleranz fuer alte Importe, die nur den Basis-Fingerprint
  // ohne Suffix #n gespeichert haben.
  const known = new Map();
  const knownCounts = new Map();
  for (const record of [...transactions, ...transferList]) {
    const value = record?.import?.fingerprint;
    if (typeof value !== 'string' || !value) continue;
    if (!known.has(value)) known.set(value, record);
    knownCounts.set(value, (knownCounts.get(value) ?? 0) + 1);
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

    let existing = known.get(fingerprint);
    // Alte Importe haben bei Kollisionen nur den Basis-Fingerprint gespeichert:
    // die n-te gleiche Zeile gilt als bekannt, wenn der Basis-Fingerprint
    // mindestens n-mal vorkommt.
    if (!existing && colliding && occurrence <= (knownCounts.get(prints[index].base) ?? 0)) {
      existing = known.get(prints[index].base);
    }
    if (existing) {
      status = 'duplicate';
      match = {
        source: 'ledger',
        transactionId: existing.id,
        reason: 'gleicher Fingerprint',
      };
      if (transferList.includes(existing)) match.transferId = existing.id;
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
      const transferCandidate = candidate ? null : transferList.find(transfer => (
        transfer
        && typeof transfer.id === 'string'
        && Math.abs(Number(transfer.amountCents ?? 0)) === amount
        && (transfer.fromAccountId === accountId || transfer.toAccountId === accountId)
        && dayNumber(transfer.date) !== null
        && Math.abs(dayNumber(transfer.date) - day) <= toleranceDays
      ));
      if (candidate) {
        status = 'possible';
        match = {
          source: 'ledger',
          transactionId: candidate.id,
          reason: 'gleicher Betrag und gleiches Konto, Datum innerhalb der Toleranz',
        };
      } else if (transferCandidate) {
        status = 'possible';
        match = {
          source: 'ledger',
          transactionId: transferCandidate.id,
          transferId: transferCandidate.id,
          reason: 'gleicher Betrag, eigene Umbuchung am Konto, Datum innerhalb der Toleranz',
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
  let value = germanize(pattern);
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
  // Die Flags werden je Kategorie mitgezaehlt: der Vorschlag traegt die Flag-
  // Kombination, die bei derselben Beschreibung am haeufigsten war.
  const flagCounts = new Map();
  for (const transaction of transactions) {
    if (!transaction || typeof transaction.id !== 'string') continue;
    if (directionOfTransaction(transaction) !== direction) continue;
    if (!transaction.categoryId) continue;
    const candidates = [transactionText(transaction), merchants.get(transaction.id) ?? ''];
    if (!candidates.some(text => normalizeDescription(text) === key)) continue;
    counts.set(transaction.categoryId, (counts.get(transaction.categoryId) ?? 0) + 1);
    const flags = Array.isArray(transaction.categoryIds) ? transaction.categoryIds.filter(Boolean) : [];
    const flagKey = [...flags].sort().join('|');
    const perCategory = flagCounts.get(transaction.categoryId) ?? new Map();
    perCategory.set(flagKey, (perCategory.get(flagKey) ?? 0) + 1);
    flagCounts.set(transaction.categoryId, perCategory);
  }
  if (counts.size === 0) return null;
  let best = null;
  for (const [categoryId, count] of counts) {
    if (!best || count > best.count) best = { categoryId, count };
  }
  const perCategory = flagCounts.get(best.categoryId);
  let bestFlags = null;
  if (perCategory) {
    for (const [flagKey, count] of perCategory) {
      if (!bestFlags || count > bestFlags.count) bestFlags = { flagKey, count };
    }
  }
  const categoryIds = bestFlags ? bestFlags.flagKey.split('|').filter(Boolean) : [];
  return { categoryId: best.categoryId, count: best.count, categoryIds };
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
  if (options.target) {
    if (!RULE_TARGETS.includes(options.target)) throw new Error('Unbekanntes Regelziel.');
    rule.target = options.target;
  }
  if (options.categoryId) rule.categoryId = options.categoryId;
  if (Array.isArray(options.categoryIds) && options.categoryIds.length) rule.categoryIds = [...options.categoryIds];
  if (options.accountId) rule.accountId = options.accountId;
  if (options.counterAccountId) rule.counterAccountId = options.counterAccountId;
  if (options.recurringId) rule.recurringId = options.recurringId;
  if (options.batchId) rule.createdFrom = options.batchId;
  return rule;
}

// Ordnet jeder Zeile eine Regel oder einen Vorschlag zu. Eine Regel hat Vorrang
// vor dem Vorschlag; eine Regel ohne Kategorie faellt auf den Vorschlag zurueck.
// Das Regelziel (transfer, expense, income, ignore) bestimmt die Klasse.
export function applyRules(rows, options = {}) {
  const { rules = [], transactions = [], accountId = null, annotations = [], counterAccounts = [] } = options;
  const list = Array.isArray(rows) ? rows : [];
  return list.map(row => {
    const rule = matchRule(rules, row);
    const mark = classifyRow(row, { rules, counterAccounts });
    if (mark.class === 'ignore') {
      return {
        rule,
        source: 'rule',
        class: mark.class,
        target: mark.target,
        categoryId: null,
        accountId: rule?.accountId ?? accountId,
        counterAccountId: null,
        recurringId: null,
        ignore: true,
        suggestion: null,
        reason: mark.reason,
      };
    }
    const suggestion = rule?.categoryId ? null : suggestCategory(row, transactions, { annotations });
    return {
      rule,
      source: rule ? 'rule' : (suggestion ? 'suggestion' : 'none'),
      class: mark.class,
      target: mark.target,
      categoryId: rule?.categoryId ?? suggestion?.categoryId ?? null,
      categoryIds: rule?.categoryIds ?? suggestion?.categoryIds ?? [],
      accountId: rule?.accountId ?? accountId,
      counterAccountId: rule?.counterAccountId ?? mark.counterAccountId ?? null,
      recurringId: rule?.recurringId ?? null,
      ignore: false,
      suggestion,
      reason: mark.reason,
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
  // Der Fingerabdruck der geschriebenen Buchung: er zeigt spaeter, ob nach
  // dem Import etwas geaendert wurde.
  if (options.recordHash) provenance.recordHash = String(options.recordHash);
  return provenance;
}

// --- Klassifikation der Zeilen (P4) -------------------------------------

// Die Klassen, in die eine Zeile nach der Einordnung faellt.
export const ROW_CLASSES = Object.freeze(['own', 'outgoing', 'incoming', 'exchange', 'unclear', 'ignore']);

// Die Kategorie fuer Gebuehren. Sie wird beim ersten Import automatisch
// angelegt (Entscheidung F4) - ohne Rueckfrage.
export const FEE_CATEGORY_NAME = 'Bankgeb\u00fchren';

// Beschreibungen ohne Empfaenger: der Vorgang traegt keinen Namen. Solche
// Zeilen kann die Einordnung nicht entscheiden - sie landen in der Vorschau.
export const UNCLEAR_DESCRIPTIONS = Object.freeze([
  'nicht verfuegbar',
  'release',
  'released',
  'payment',
  'transfer',
  'transaction',
  'card payment',
  'cash withdrawal',
  'unknown',
]);

// Marker fuer eigene Konten, Pockets und Vaults. Sie stehen in der
// Beschreibung selbst; ein fremder Empfaenger traegt sie nicht.
export const OWN_ACCOUNT_MARKERS = Object.freeze([
  'auf anlagekonto',
  'sparkonto',
  'savings',
  'pocket',
  'vault',
  'depot',
]);

// Gehoert die Zeile auf ein eigenes Konto?
export function isOwnAccount(row) {
  const raw = String(row?.description ?? '').trim();
  // Die Aufladung der eigenen Karte ("Einzahlung von *5024").
  if (/^einzahlung von \*/i.test(raw)) return true;
  const key = normalizeDescription(raw);
  return OWN_ACCOUNT_MARKERS.some(marker => key.includes(marker));
}

// Die Klasse einer Zeile. Eine passende Regel entscheidet zuerst; ohne Regel
// entscheiden Typ und Vorzeichen.
export function classifyRow(row, options = {}) {
  const { rules = [], counterAccounts = [] } = options;
  const rule = matchRule(rules, row);
  const target = typeof rule?.target === 'string' ? rule.target : null;

  if (target === 'ignore') {
    return { class: 'ignore', target, rule, reason: 'Regel: Zeile wird nicht gebucht.' };
  }
  if (target === 'transfer') {
    const counterAccountId = rule?.counterAccountId ?? null;
    const known = counterAccountId !== null && counterAccounts.includes(counterAccountId);
    return {
      class: known ? 'own' : 'unclear',
      target,
      rule,
      counterAccountId,
      reason: known
        ? 'Regel: Umbuchung auf ein eigenes Konto.'
        : 'Regel: Umbuchung - das Gegenkonto fehlt in CashCount.',
    };
  }
  if (target === 'expense') {
    return { class: 'outgoing', target, rule, reason: 'Regel: Ausgabe.' };
  }
  if (target === 'income') {
    return { class: 'incoming', target, rule, reason: 'Regel: Einnahme.' };
  }

  if (row?.route === 'exchange') {
    return { class: 'exchange', target: null, rule: null, reason: 'Waehrungstausch - nicht buchen.' };
  }
  if (row?.route === 'fee') {
    return { class: 'outgoing', target: 'expense', rule: null, reason: 'Gebuehr.' };
  }
  if (row?.route === 'expense') {
    return { class: 'outgoing', target: 'expense', rule: null, reason: 'Ausgabe.' };
  }
  if (row?.route === 'income') {
    return { class: 'incoming', target: 'income', rule: null, reason: 'Einnahme.' };
  }
  if (row?.route === 'transfer' || row?.route === 'topup') {
    if (isOwnAccount(row)) {
      return {
        class: 'own',
        target: 'transfer',
        rule: null,
        counterAccountId: null,
        reason: 'Eigenes Konto (Pocket, Vault oder Aufladung).',
      };
    }
    const key = normalizeDescription(row?.description);
    if (UNCLEAR_DESCRIPTIONS.includes(key)) {
      return { class: 'unclear', target: null, rule: null, reason: 'Beschreibung ohne Empfaenger - nicht zuordenbar.' };
    }
    const amount = Number(row?.amountCents ?? 0);
    if (amount === 0) {
      return { class: 'unclear', target: null, rule: null, reason: 'Betrag 0 - nicht zuordenbar.' };
    }
    return amount < 0
      ? { class: 'outgoing', target: 'expense', rule: null, reason: 'Ausgehend.' }
      : { class: 'incoming', target: 'income', rule: null, reason: 'Eingehend.' };
  }
  return { class: 'unclear', target: null, rule: null, reason: 'Typ nicht buchbar.' };
}

// Die Klasse jeder Zeile.
export function classifyRows(rows, options = {}) {
  const list = Array.isArray(rows) ? rows : [];
  return list.map(row => classifyRow(row, options));
}

// Die Vorschau: je Klasse Anzahl und Summe, je Waehrung getrennt. So kann
// die Einordnung vor dem Import geprueft werden.
export function summarizeClasses(rows, classifications) {
  const list = Array.isArray(rows) ? rows : [];
  const marks = Array.isArray(classifications) ? classifications : [];
  const buckets = new Map();
  for (const klass of ROW_CLASSES) buckets.set(klass, { class: klass, count: 0, amounts: {}, feeCents: {} });
  list.forEach((row, index) => {
    const klass = marks[index]?.class ?? 'unclear';
    const bucket = buckets.get(klass) ?? buckets.get('unclear');
    bucket.count += 1;
    const currency = String(row?.currency ?? '').toUpperCase();
    bucket.amounts[currency] = (bucket.amounts[currency] ?? 0) + Number(row?.amountCents ?? 0);
    const fee = Number(row?.feeCents ?? 0);
    if (fee > 0) bucket.feeCents[currency] = (bucket.feeCents[currency] ?? 0) + fee;
  });
  return [...buckets.values()];
}

// Die Muster der Zeilen, die keiner Regel folgen. Sie sind die Arbeitsliste
// fuer die Einordnung: der Nutzer stuft ein Muster ein, daraus wird eine Regel.
export function patternWorklist(rows, classifications) {
  const list = Array.isArray(rows) ? rows : [];
  const marks = Array.isArray(classifications) ? classifications : [];
  const groups = new Map();
  list.forEach((row, index) => {
    const mark = marks[index];
    const pattern = normalizeDescription(row?.description);
    if (!pattern) return;
    const key = pattern;
    if (!groups.has(key)) {
      groups.set(key, { pattern, description: String(row?.description ?? ''), count: 0, classes: new Set(), amounts: {} });
    }
    const group = groups.get(key);
    group.count += 1;
    group.classes.add(mark?.class ?? 'unclear');
    const currency = String(row?.currency ?? '').toUpperCase();
    group.amounts[currency] = (group.amounts[currency] ?? 0) + Number(row?.amountCents ?? 0);
  });
  return [...groups.values()]
    .map(group => ({ ...group, classes: [...group.classes] }))
    .sort((a, b) => b.count - a.count || a.pattern.localeCompare(b.pattern, 'de'));
}

// Die Gebuehrbuchung einer Zeile. Eine Gebuehr auf der Umtauschzeile wird
// trotzdem als Ausgabe gebucht - die Zeile selbst nicht.
export function separateFeeBooking(row, options = {}) {
  // Nur eine **zusaetzliche** Gebuehr erzeugt eine eigene Buchung. Traegt die
  // Zeile die Gebuehr selbst (Betrag 0, Betrag steckt in der Gebuehrenspalte),
  // ist die Gebuehr die Buchung und keine zusaetzliche.
  const fee = Number(row?.separateFeeCents ?? 0);
  if (!Number.isSafeInteger(fee) || fee <= 0) return null;
  return {
    type: 'expense',
    amountCents: fee,
    currency: String(row?.currency ?? '').toUpperCase(),
    categoryId: options.categoryId ?? null,
    date: row?.date ?? null,
    note: `Bankgebuehr: ${String(row?.description ?? '').trim()}`.slice(0, 500),
  };
}

// Die Kategorie fuer Gebuehren. Fehlt sie, wird sie beim ersten Import
// automatisch angelegt (Entscheidung F4). Die Id kommt von aussen.
export function ensureFeeCategory(categories, options = {}) {
  const list = Array.isArray(categories) ? categories : [];
  const name = String(options.name ?? FEE_CATEGORY_NAME).trim();
  const existing = list.find(category => (
    category && typeof category.name === 'string'
    && category.name.trim().toLowerCase() === name.toLowerCase()
  ));
  if (existing) return { category: existing, created: false, categories: list };
  const id = String(options.id ?? '').trim();
  if (!id) throw new Error('Die Gebuehrenkategorie braucht eine Id.');
  const category = { id, name, type: 'expense', parentId: null };
  // Die Kategorie merkt sich ihren Import: dann kann sie mit dem Import
  // zusammen zurueckgenommen werden.
  if (options.createdFrom) category.createdFrom = String(options.createdFrom);
  return { category, created: true, categories: [...list, category] };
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
