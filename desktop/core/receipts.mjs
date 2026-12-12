// Belege: Erfassung, Pruefung, Buchung, Rueckgang und Auswertung.
//
// Grundsaetze:
// - Ein Beleg wird je Kategorie (und gleicher Zusatzmerkmale) gebucht: eine Buchung
//   pro Gruppe; die Positionen bleiben im Beleg und tragen die transactionId ihrer
//   Gruppenbuchung. Alte Einzelbuchungen (eine je Position, mit product) bleiben gueltig.
// - Nichts wird ohne Pruefbildschirm gebucht: der Aufrufer legt die Buchung an,
//   der Core prueft sie (Konto, Kategorie, Kalibrierung, Duplikat).
// - Die Kategorie einer Position und die Buchung einer Position sind Provenienz:
//   sie werden nicht auf Existenz geprueft, damit ein spaeter geloeschter
//   Bestand den Beleg nicht entwirft (Muster importRules).
// - Geldbetrage sind stets sichere ganze Centbetrage.

import { addCents, isCalendarDay, normalizeDesktopData, RECEIPT_DIRECTIONS, RECEIPT_SOURCES } from './model.mjs';
import { sha256Hex } from './hash.mjs';
import { isCoicopCode, purposeOf } from './coicop.mjs';

const MAX_STORE = 120;
const MAX_PRODUCT = 120;
const MAX_ORIGINAL = 200;
const MAX_PHOTO_NAME = 200;
const MAX_ADDRESS = 200;
const MAX_RECEIPT_NUMBER = 60;
const PAYMENT_METHODS = ['cash', 'card', 'other'];
const POSITION_UNITS = ['piece', 'kg', 'g', 'l', 'ml'];

const isBlank = value => value === undefined || value === null || (typeof value === 'string' && !value.trim());

/**
 * Die optionalen Belegangaben (Uhrzeit, Anschrift, Zahlart, Belegnummer, MwSt.,
 * Rabatt, Pfand). Fehlt eine Angabe, wird das Feld weggelassen; ein ungueltiger
 * Wert bricht mit einer verstaendlichen Meldung ab. Mit `clear` entfernt eine
 * leere Angabe ein vorhandenes Feld (Bearbeiten).
 */
const applyReceiptExtras = (target, source, clear = false) => {
  const set = (key, produce) => {
    if (source?.[key] === undefined) return;
    if (isBlank(source[key])) { if (clear) delete target[key]; return; }
    target[key] = produce(source[key]);
  };
  set('time', value => {
    if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim())) fail('Die Uhrzeit muss im Format HH:MM zwischen 00:00 und 23:59 stehen.');
    return value.trim();
  });
  set('address', value => {
    const text = trimmed(value, MAX_ADDRESS);
    if (!text) fail('Die Anschrift darf hoechstens ' + MAX_ADDRESS + ' Zeichen lang sein.');
    return text;
  });
  set('paymentMethod', value => {
    if (!PAYMENT_METHODS.includes(value)) fail('Die Zahlart muss Bar, Karte oder Sonstige sein.');
    return value;
  });
  set('receiptNumber', value => {
    const text = trimmed(value, MAX_RECEIPT_NUMBER);
    if (!text) fail('Die Belegnummer darf hoechstens ' + MAX_RECEIPT_NUMBER + ' Zeichen lang sein.');
    return text;
  });
  set('vatCents', value => checkCents(value, 'Die enthaltene MwSt.'));
  set('discountCents', value => checkCents(value, 'Der Rabatt'));
  set('depositCents', value => checkCents(value, 'Das Pfand'));
};

const fail = message => { throw new Error(message); };

const newId = () => {
  const source = globalThis.crypto;
  if (source && typeof source.randomUUID === 'function') return source.randomUUID();
  return 'receipt-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
};

const trimmed = (value, max) => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > max) return '';
  return text;
};

const checkCents = (value, label, positive = false) => {
  if (!Number.isSafeInteger(value)) fail(label + ' muss ein ganzer Centbetrag sein.');
  if (positive && value <= 0) fail(label + ' muss groesser als null sein.');
  if (!positive && value < 0) fail(label + ' darf nicht negativ sein.');
  return value;
};

/** Alle Belege des Bestands, der neueste zuerst. */
export function receiptList(data) {
  const receipts = Array.isArray(data?.receipts) ? data.receipts : [];
  return [...receipts].sort((a, b) => String(b.date).localeCompare(String(a.date))
    || String(a.store).localeCompare(String(b.store), 'de'));
}

export function findReceipt(data, receiptId) {
  return (data?.receipts ?? []).find(row => row.id === receiptId) ?? null;
}

/**
 * Die Summenpruefung des Belegs: die Summe der Positionen gegen die Belegsumme.
 * Eine Abweichung ist kein Fehler (Rundung, Rabatt, Gutschrift) - sie wird
 * dem Nutzer im Pruefbildschirm gezeigt.
 */
export function receiptCheck(receipt) {
  const positions = Array.isArray(receipt?.positions) ? receipt.positions : [];
  const positionsCents = positions.reduce((sum, position) => addCents(sum, Number(position?.amountCents) || 0), 0);
  const totalCents = Number(receipt?.totalCents) || 0;
  const differenceCents = positionsCents - totalCents;
  return { positionsCents, totalCents, differenceCents, balanced: differenceCents === 0 };
}

/** Die Positionen eines Belegs, deren Buchung noch im Bestand liegt. */
export function receiptBookings(data, receipt) {
  const existing = new Set((data?.ledger?.transactions ?? []).map(row => row.id));
  return (receipt?.positions ?? []).filter(position => position.transactionId && existing.has(position.transactionId));
}

export function isReceiptBooked(data, receipt) {
  return receiptBookings(data, receipt).length > 0;
}

const normalizePosition = (position, index) => {
  const where = 'Position ' + (index + 1);
  if (!position || typeof position !== 'object' || Array.isArray(position)) fail(where + ' ist unvollstaendig.');
  const product = trimmed(position.product, MAX_PRODUCT);
  if (!product) fail(where + ' braucht einen Produktnamen.');
  const amountCents = checkCents(position.amountCents, where + ': Betrag', true);
  const out = { id: typeof position.id === 'string' && position.id.trim() ? position.id.trim() : newId(), product, amountCents };
  const originalName = trimmed(position.originalName, MAX_ORIGINAL);
  if (originalName) out.originalName = originalName;
  if (typeof position.language === 'string' && /^[a-z]{2,5}$/.test(position.language.trim())) out.language = position.language.trim();
  if (position.qty !== undefined && position.qty !== null) {
    const qty = Number(position.qty);
    if (!Number.isFinite(qty) || qty <= 0 || qty > 10000 || Math.abs(qty * 1000 - Math.round(qty * 1000)) > 1e-6)
      fail(where + ': Menge muss eine positive Zahl mit hoechstens drei Nachkommastellen sein.');
    out.qty = qty;
  }
  if (position.unitPriceCents !== undefined && position.unitPriceCents !== null)
    out.unitPriceCents = checkCents(position.unitPriceCents, where + ': Einzelpreis');
  if (typeof position.categoryId === 'string' && position.categoryId.trim()) out.categoryId = position.categoryId.trim();
  if (Array.isArray(position.categoryIds) && position.categoryIds.length) out.categoryIds = [...new Set(position.categoryIds.filter(Boolean))];
  if (position.confidence !== undefined && position.confidence !== null) {
    const confidence = Number(position.confidence);
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) fail(where + ': Konfidenz muss zwischen 0 und 1 liegen.');
    out.confidence = confidence;
  }
  if (!isBlank(position.unit)) {
    if (!POSITION_UNITS.includes(position.unit)) fail(where + ': Einheit muss Stueck, kg, g, l oder ml sein.');
    out.unit = position.unit;
  }
  if (!isBlank(position.vatRatePercent)) {
    const rate = position.vatRatePercent;
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > 100 || Math.abs(rate * 100 - Math.round(rate * 100)) > 1e-6)
      fail(where + ': Der MwSt.-Satz muss zwischen 0 und 100 liegen, mit hoechstens zwei Nachkommastellen.');
    out.vatRatePercent = rate;
  }
  if (!isBlank(position.discountCents)) out.discountCents = checkCents(position.discountCents, where + ': Rabatt');
  if (position.isDeposit !== undefined && position.isDeposit !== null) {
    if (typeof position.isDeposit !== 'boolean') fail(where + ': Pfand muss ja oder nein sein.');
    if (position.isDeposit) out.isDeposit = true;
  }
  if (!isBlank(position.coicop)) {
    if (!isCoicopCode(position.coicop)) fail(where + ': Der Zweck muss ein Code von 01 bis 13 sein.');
    out.coicop = position.coicop;
  }
  return out;
};

/**
 * Legt einen Beleg mit seinen Positionen an. Die Positionen werden nicht
 * gebucht - das Buchen ist ein eigener, bestaetigter Schritt.
 */
export function createReceipt(data, input) {
  const root = normalizeDesktopData(data);
  const date = input?.date;
  if (!isCalendarDay(date)) fail('Bitte ein gueltiges Belegdatum waehlen.');
  const store = trimmed(input?.store, MAX_STORE);
  if (!store) fail('Bitte den Laden des Belegs angeben.');
  const totalCents = checkCents(input?.totalCents, 'Die Belegsumme');
  const source = RECEIPT_SOURCES.includes(input?.source) ? input.source : 'manual';
  // Die Buchungsart: eine Eingangsrechnung ist eine Ausgabe, eine Ausgangsrechnung
  // eine Einnahme. Fehlt die Angabe, ist es eine Ausgabe (der Normalfall).
  const direction = RECEIPT_DIRECTIONS.includes(input?.direction) ? input.direction : 'expense';
  const positions = Array.isArray(input?.positions) ? input.positions : [];
  if (!positions.length) fail('Ein Beleg braucht mindestens eine Position.');
  if (positions.length > 200) fail('Ein Beleg darf hoechstens 200 Positionen haben.');
  const receipt = {
    id: typeof input?.id === 'string' && input.id.trim() ? input.id.trim() : newId(),
    date, store, currency: 'EUR', totalCents, source, direction,
    positions: positions.map((position, index) => normalizePosition(position, index)),
  };
  const photoFileName = trimmed(input?.photoFileName, MAX_PHOTO_NAME);
  if (photoFileName) receipt.photoFileName = photoFileName;
  applyReceiptExtras(receipt, input);
  root.receipts.push(receipt);
  return normalizeDesktopData(root);
}

/** Aendert die Kopfdaten und die Positionen eines Belegs. Gebuchte Belege bleiben unveraendert. */
export function updateReceipt(data, receiptId, patch) {
  const root = normalizeDesktopData(data);
  const receipt = root.receipts.find(row => row.id === receiptId);
  if (!receipt) fail('Dieser Beleg existiert nicht.');
  if (isReceiptBooked(root, receipt)) fail('Ein gebuchter Beleg laesst sich nicht mehr aendern.');
  if (patch?.date !== undefined) {
    if (!isCalendarDay(patch.date)) fail('Bitte ein gueltiges Belegdatum waehlen.');
    receipt.date = patch.date;
  }
  if (patch?.store !== undefined) {
    const store = trimmed(patch.store, MAX_STORE);
    if (!store) fail('Bitte den Laden des Belegs angeben.');
    receipt.store = store;
  }
  if (patch?.totalCents !== undefined) receipt.totalCents = checkCents(patch.totalCents, 'Die Belegsumme');
  if (patch?.source !== undefined && RECEIPT_SOURCES.includes(patch.source)) receipt.source = patch.source;
  if (patch?.direction !== undefined && RECEIPT_DIRECTIONS.includes(patch.direction)) receipt.direction = patch.direction;
  applyReceiptExtras(receipt, patch, true);
  if (patch?.positions !== undefined) {
    const positions = Array.isArray(patch.positions) ? patch.positions : [];
    if (!positions.length) fail('Ein Beleg braucht mindestens eine Position.');
    receipt.positions = positions.map((position, index) => normalizePosition(position, index));
  }
  return normalizeDesktopData(root);
}

/** Entfernt einen Beleg. Gebuchte Belege bleiben bestehen, damit keine Buchung verschwindet. */
export function removeReceipt(data, receiptId) {
  const root = normalizeDesktopData(data);
  const receipt = root.receipts.find(row => row.id === receiptId);
  if (!receipt) fail('Dieser Beleg existiert nicht.');
  if (isReceiptBooked(root, receipt)) fail('Der Beleg ist gebucht. Bitte zuerst die Buchung zuruecknehmen.');
  root.receipts = root.receipts.filter(row => row.id !== receiptId);
  return normalizeDesktopData(root);
}

/**
 * Der Fingerabdruck eines Belegs: Tag, Laden, Summe und die Betraege der
 * Positionen. Zwei Belege mit demselben Fingerabdruck sind derselbe Einkauf.
 */
export async function receiptFingerprint(receipt) {
  const amounts = (receipt?.positions ?? [])
    .map(position => String(position?.amountCents ?? ''))
    .sort()
    .join(',');
  const parts = [
    String(receipt?.date ?? ''),
    String(receipt?.store ?? '').trim().toLowerCase(),
    String(receipt?.totalCents ?? ''),
    amounts,
  ];
  return sha256Hex('receipt|' + parts.join('|'));
}

/**
 * Bucht einen Beleg: je Kategorie (und gleicher Zusatzmerkmale) entsteht eine
 * Buchung mit der Summe ihrer Positionen. Die Positionen bleiben im Beleg und
 * tragen die transactionId ihrer Gruppenbuchung. Die Buchungen tragen die
 * Belegprovenienz, damit sie spaeter als Ganzes zurueckgenommen werden koennen.
 */
export async function bookReceipt(data, receiptId, options = {}) {
  const { accountId, idFactory = newId, bookedAt = null } = options;
  const root = normalizeDesktopData(data);
  const receipt = root.receipts.find(row => row.id === receiptId);
  if (!receipt) fail('Dieser Beleg existiert nicht.');
  if (isReceiptBooked(root, receipt)) fail('Dieser Beleg ist bereits gebucht.');
  const account = root.ledger.accounts.find(row => row.id === accountId && !row.archived);
  if (!account) fail('Bitte ein aktives Konto waehlen.');
  const calibration = (root.budget.calibrations ?? []).find(row => row.accountId === accountId);
  if (calibration && receipt.date < calibration.date)
    fail('Die Aufzeichnungen fuer ' + account.name + ' beginnen am ' + calibration.date + '. Bitte das Datum pruefen.');

  // Die Buchungsart entscheidet, ob Ausgaben oder Einnahmen entstehen: eine
  // Eingangsrechnung ist eine Ausgabe, eine Ausgangsrechnung eine Einnahme.
  const direction = receipt.direction === 'income' ? 'income' : 'expense';
  const directionLabel = direction === 'income' ? 'Einnahme' : 'Ausgabe';
  for (const position of receipt.positions) {
    const category = root.ledger.categories.find(row => row.id === position.categoryId);
    if (!category) fail('Fuer die Position "' + position.product + '" fehlt die Kategorie. Bitte im Pruefbildschirm zuweisen.');
    if (category.archived) fail('Die Kategorie "' + category.name + '" der Position "' + position.product + '" ist archiviert.');
    if (category.type !== direction && category.type !== 'both')
      fail('Die Kategorie "' + category.name + '" der Position "' + position.product + '" passt nicht zu einer ' + directionLabel + '.');
    const hasChildren = root.ledger.categories.some(row => row.parentId === category.id);
    if (hasChildren) fail('Fuer die Position "' + position.product + '" bitte eine Blatt-Kategorie waehlen.');
  }

  // Dublettenschutz: derselbe Einkauf darf nicht zweimal gebucht werden.
  const fingerprint = await receiptFingerprint(receipt);
  for (const other of root.receipts) {
    if (other.id === receipt.id) continue;
    if (other.fingerprint === fingerprint && isReceiptBooked(root, other))
      fail('Dieser Beleg ist bereits gebucht: gleicher Laden, gleicher Tag und gleiche Summe.');
  }

  // Gruppen nach Kategorie und sortierten Zusatzmerkmalen, in der Reihenfolge des ersten Auftretens.
  const flagsOf = position => [...new Set((position.categoryIds ?? []).filter(flag => flag && flag !== position.categoryId))].sort();
  const groups = new Map();
  for (const position of receipt.positions) {
    const flags = flagsOf(position);
    const key = JSON.stringify([position.categoryId, flags]);
    if (!groups.has(key)) groups.set(key, { categoryId: position.categoryId, flags, positions: [] });
    groups.get(key).positions.push(position);
  }
  const bookings = [...groups.values()].map(group => {
    const single = group.positions.length === 1 ? group.positions[0] : null;
    const record = {
      id: idFactory(), date: receipt.date, type: direction,
      amountCents: group.positions.reduce((sum, position) => addCents(sum, position.amountCents), 0),
      accountId, categoryId: group.categoryId, recurringId: null,
      note: single ? single.product : receipt.store + ' \u00b7 ' + group.positions.length + ' Positionen',
      receiptId: receipt.id, store: receipt.store,
    };
    if (single) record.product = single.product;
    if (group.flags.length) record.categoryIds = group.flags;
    return { positionIds: new Set(group.positions.map(position => position.id)), record };
  });

  root.ledger.transactions.push(...bookings.map(entry => entry.record));
  receipt.positions = receipt.positions.map(position => {
    const entry = bookings.find(item => item.positionIds.has(position.id));
    return entry ? { ...position, transactionId: entry.record.id } : position;
  });
  receipt.fingerprint = fingerprint;
  receipt.accountId = accountId;
  receipt.bookedAt = bookedAt ?? new Date().toISOString();

  return { data: normalizeDesktopData(root), bookings: bookings.map(entry => entry.record) };
}

/**
 * Nimmt die Buchung eines Belegs als Ganzes zurueck. Die Buchungen und ihre
 * Zuordnungen verschwinden, der Beleg selbst bleibt (unverbucht) bestehen.
 */
export function undoReceiptBooking(data, receiptId) {
  const root = normalizeDesktopData(data);
  const receipt = root.receipts.find(row => row.id === receiptId);
  if (!receipt) fail('Dieser Beleg existiert nicht.');
  const transactions = root.ledger.transactions.filter(row => row.receiptId === receiptId);
  if (!transactions.length) fail('Zu diesem Beleg gibt es keine Buchungen zurueckzunehmen.');
  const ids = new Set(transactions.map(row => row.id));
  const refunds = root.refunds.filter(refund => ids.has(refund.expenseTransactionId) || ids.has(refund.refundTransactionId));
  if (refunds.length) {
    const error = new Error(refunds.length + ' Erstattung' + (refunds.length === 1 ? '' : 'en')
      + ' verweist auf eine Buchung dieses Belegs. Bitte die Erstattung zuerst aufloesen.');
    error.code = 'RECEIPT_REFUNDED';
    error.refunds = refunds.map(refund => refund.id);
    throw error;
  }
  root.ledger.transactions = root.ledger.transactions.filter(row => row.receiptId !== receiptId);
  root.annotations = (root.annotations ?? []).filter(annotation => !ids.has(annotation.transactionId));
  root.plans.links = root.plans.links.filter(link => !(link.transactionId && ids.has(link.transactionId)));
  receipt.positions = receipt.positions.map(position => {
    const copy = { ...position };
    delete copy.transactionId;
    return copy;
  });
  delete receipt.bookedAt;
  return { data: normalizeDesktopData(root), removed: transactions.length };
}

/**
 * Lernt die Zuordnung: aus frueher gebuchten Belegpositionen mit gleichem
 * Produkt (und alten Einzelbuchungen mit product) wird die haeufigste
 * Kategorie vorgeschlagen. Der Vorschlag wird nie gespeichert.
 *
 * `type` ist die Buchungsart des Belegs ('expense' oder 'income'). Es zaehlen
 * nur Belege und Buchungen derselben Art: eine Ausgabe lernt keine Einnahme-Kategorie.
 */
export function suggestReceiptCategory(data, product, type = 'expense') {
  const key = String(product ?? '').trim().toLowerCase();
  if (!key) return null;
  const wanted = type === 'income' ? 'income' : 'expense';
  const categoryTypes = new Map((data?.ledger?.categories ?? []).map(row => [row.id, row.type]));
  const fits = categoryId => {
    const categoryType = categoryTypes.get(categoryId);
    return categoryType === wanted || categoryType === 'both';
  };
  const transactions = data?.ledger?.transactions ?? [];
  const existing = new Set(transactions.map(row => row.id));
  const samples = [];
  // Belegpositionen: Kategorie und Merkmale der Position, solange ihre Buchung besteht.
  for (const receipt of data?.receipts ?? []) {
    if ((receipt.direction === 'income' ? 'income' : 'expense') !== wanted) continue;
    for (const position of receipt.positions ?? []) {
      if (!position.transactionId || !existing.has(position.transactionId)) continue;
      if (String(position.product ?? '').trim().toLowerCase() !== key) continue;
      samples.push({ categoryId: position.categoryId, categoryIds: position.categoryIds });
    }
  }
  // Alte Einzelbuchungen (eine Buchung je Position) zaehlen weiter mit, sofern keine Belegposition sie schon abdeckt.
  const covered = new Set((data?.receipts ?? []).flatMap(receipt => (receipt.positions ?? [])
    .filter(position => position.transactionId).map(position => position.transactionId + '|' + position.product)));
  for (const row of transactions) {
    if (row.type !== wanted || typeof row.product !== 'string' || row.product.trim().toLowerCase() !== key) continue;
    if (covered.has(row.id + '|' + row.product)) continue;
    samples.push({ categoryId: row.categoryId, categoryIds: row.categoryIds });
  }
  const matches = samples.filter(sample => sample.categoryId && fits(sample.categoryId));
  if (!matches.length) return null;
  const counts = new Map();
  for (const row of matches) {
    const entry = counts.get(row.categoryId) ?? { categoryId: row.categoryId, count: 0, categoryIds: [] };
    entry.count += 1;
    if (Array.isArray(row.categoryIds) && row.categoryIds.length) entry.categoryIds = [...row.categoryIds];
    counts.set(row.categoryId, entry);
  }
  const best = [...counts.values()].sort((a, b) => b.count - a.count)[0];
  return { categoryId: best.categoryId, count: best.count, categoryIds: best.categoryIds };
}

/**
 * Die erste nicht archivierte Blatt-Kategorie passender Art (Reihenfolge `order`),
 * deren Zweck (eigene Angabe oder die der Eltern) der COICOP-Code ist.
 * Ungueltiger Code oder keine passende Kategorie: null.
 */
export function categoryForPurpose(data, coicop, type = 'expense') {
  if (!isCoicopCode(coicop)) return null;
  const wanted = type === 'income' ? 'income' : 'expense';
  const categories = data?.ledger?.categories ?? [];
  const parents = new Set(categories.map(row => row.parentId).filter(Boolean));
  const candidates = categories
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => !row.archived && !parents.has(row.id) && (row.type === wanted || row.type === 'both')
      && purposeOf(row.id, categories) === coicop)
    .sort((a, b) => (a.row.order ?? Infinity) - (b.row.order ?? Infinity) || a.index - b.index);
  return candidates[0]?.row.id ?? null;
}

/** Die Monate, in denen Belege liegen. */
export function receiptMonths(data) {
  const months = new Set((data?.receipts ?? []).map(receipt => String(receipt.date).slice(0, 7)).filter(Boolean));
  return [...months].sort((a, b) => b.localeCompare(a));
}

/**
 * Die Auswertung der Belege als reine Funktion: Kosten je Beleg, je Produkt
 * und je Kategorie. Ohne Monat werden alle Belege ausgewertet.
 */
export function summarizeReceipts(data, options = {}) {
  const { month = null } = options;
  const transactions = data?.ledger?.transactions ?? [];
  const receipts = (data?.receipts ?? [])
    .filter(receipt => !month || String(receipt.date).slice(0, 7) === month)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const categories = new Map((data?.ledger?.categories ?? []).map(row => [row.id, row.name]));

  const perReceipt = receipts.map(receipt => {
    const bookings = transactions.filter(row => row.receiptId === receipt.id);
    const bookedCents = bookings.reduce((sum, row) => addCents(sum, row.amountCents), 0);
    const check = receiptCheck(receipt);
    return {
      id: receipt.id, date: receipt.date, store: receipt.store, source: receipt.source,
      direction: receipt.direction === 'income' ? 'income' : 'expense',
      totalCents: receipt.totalCents, bookedCents, positions: receipt.positions.length,
      bookings: bookings.length, booked: bookings.length > 0,
      balanced: check.balanced, differenceCents: check.differenceCents,
    };
  });

  const booked = transactions.filter(row => row.receiptId && (!month || String(row.date).slice(0, 7) === month));
  const productMap = new Map();
  const categoryMap = new Map();
  const bump = (map, key, init, cents) => {
    const entry = map.get(key) ?? { ...init, amountCents: 0, count: 0 };
    entry.amountCents = addCents(entry.amountCents, cents);
    entry.count += 1;
    map.set(key, entry);
  };
  // Produkte aus den Belegpositionen gebuchter Belege; alte Einzelbuchungen ohne passende Position nach row.product.
  const bookedIds = new Set(booked.map(row => row.id));
  const covered = new Set();
  for (const receipt of data?.receipts ?? []) {
    for (const position of receipt.positions ?? []) {
      if (!position.transactionId || !bookedIds.has(position.transactionId)) continue;
      covered.add(position.transactionId);
      const product = String(position.product ?? '').trim() || 'Ohne Produkt';
      bump(productMap, product, { product, type: receipt.direction === 'income' ? 'income' : 'expense' }, position.amountCents);
    }
  }
  for (const row of booked) {
    if (!covered.has(row.id)) {
      const product = typeof row.product === 'string' && row.product.trim() ? row.product.trim() : 'Ohne Produkt';
      bump(productMap, product, { product, type: row.type }, row.amountCents);
    }
    bump(categoryMap, row.categoryId, { categoryId: row.categoryId, name: categories.get(row.categoryId) ?? row.categoryId, type: row.type }, row.amountCents);
  }

  const byAmount = (a, b) => b.amountCents - a.amountCents || a.name.localeCompare(b.name, 'de');
  return {
    month,
    receipts: perReceipt,
    products: [...productMap.values()].sort((a, b) => byAmount({ ...a, name: a.product }, { ...b, name: b.product })),
    categories: [...categoryMap.values()].sort(byAmount),
    totals: {
      receipts: receipts.length,
      booked: perReceipt.filter(receipt => receipt.booked).length,
      bookings: booked.length,
      // Ausgaben und Einnahmen getrennt: eine Summe ueber beide waere irrefuehrend.
      amountCents: booked.reduce((sum, row) => addCents(sum, row.amountCents), 0),
      expenseCents: booked.filter(row => row.type !== 'income').reduce((sum, row) => addCents(sum, row.amountCents), 0),
      incomeCents: booked.filter(row => row.type === 'income').reduce((sum, row) => addCents(sum, row.amountCents), 0),
    },
  };
}
