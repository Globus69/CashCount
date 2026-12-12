import { isCalendarDay, normalizeDesktopData } from './model.mjs';
import { importRecordHash } from './import-batch.mjs';
import {
  applyRules, classifyRows, ensureFeeCategory, findDuplicates, importFingerprint,
  importProvenance, separateFeeBooking, summarizeClasses, FEE_CATEGORY_NAME,
} from './import-rules.mjs';

const MAX_NOTE = 500;

const defaultIdFactory = () => {
  const source = globalThis.crypto;
  if (source && typeof source.randomUUID === 'function') return source.randomUUID();
  throw new Error('Fuer den Import werden eindeutige IDs benoetigt.');
};

const noteOf = row => String(row?.description ?? '').trim().slice(0, MAX_NOTE);

// Der Text eines Waehrungstauschs in der Vorschau: "2.445,00 USD -> 2.087,06 EUR".
const amountText = cents => `${(Number(cents ?? 0) / 100).toFixed(2)}`;
const exchangeReason = row => {
  const exchange = row?.exchange;
  if (!exchange) return 'Waehrungstausch - nicht gebucht';
  return `Waehrungstausch: ${amountText(exchange.fromAmountCents)} ${exchange.fromCurrency} -> `
    + `${amountText(exchange.toAmountCents)} ${exchange.toCurrency} - nicht gebucht`;
};

const hasFeeCategory = categories => categories.some(category => (
  category && typeof category.name === 'string'
  && category.name.trim().toLowerCase() === FEE_CATEGORY_NAME.toLowerCase()
));

/**
 * Der Buchungsplan: aus den Zeilen einer Kontodatei entstehen die Buchungen, die
 * tatsaechlich in das Ledger geschrieben werden.
 *
 * Grundsaetze:
 * - Ohne Kategorie, ohne Zielkonto oder mit abweichendem Status entsteht keine
 *   Buchung; die Zeile bleibt in der Vorschau.
 * - Ein Duplikat wird nicht gebucht, ein moegliches Duplikat wird gebucht und
 *   in der Vorschau gemeldet.
 * - Eine Gebuehr wird als eigene Ausgabe gebucht - auch auf einer Umtauschzeile,
 *   die selbst nicht gebucht wird.
 * - Jede Buchung traegt ihre Import-Provenienz (Quelle, Batch, Fingerprint), damit
 *   derselbe Import beim naechsten Mal wiedererkannt wird.
 */
export async function buildImportPlan(options = {}) {
  const {
    rows = [],
    rules = [],
    transactions = [],
    transfers = [],
    annotations = [],
    accounts = [],
    categories = [],
    accountId = null,
    batchId = '',
    importedAt = '',
    feeCategoryId = null,
    idFactory = defaultIdFactory,
    skipRows = [],
  } = options;

  const list = Array.isArray(rows) ? rows : [];
  if (!accountId) throw new Error('Fuer den Import muss ein Konto gewaehlt werden.');
  if (!accounts.some(account => account?.id === accountId)) {
    throw new Error('Das gewaehlte Konto existiert nicht.');
  }
  const batch = String(batchId ?? '').trim();
  if (!batch) throw new Error('Der Import braucht eine Batch-Id.');

  const counterAccounts = accounts.map(account => account?.id).filter(Boolean);
  const marks = classifyRows(list, { rules, counterAccounts });
  const assignments = applyRules(list, { rules, transactions, annotations, accountId, counterAccounts });
  const duplicates = await findDuplicates(list, { transactions, transfers, accountId });
  // Bereits gebuchte Gebueren duerfen im zweiten Durchlauf nicht erneut entstehen.
  const knownFingerprints = new Set([...transactions, ...(Array.isArray(transfers) ? transfers : [])]
    .map(transaction => transaction?.import?.fingerprint)
    .filter(value => typeof value === 'string' && value));
  const skipped = new Set(Array.isArray(skipRows) ? skipRows : []);

  // Die Gebuehrenkategorie wird nur gebraucht, wenn eine Gebuehr gebucht wird.
  const feeNeeded = list.some((row, index) => {
    if (skipped.has(index)) return false;
    const mark = marks[index];
    const booked = mark.class === 'outgoing' || mark.class === 'incoming' || mark.class === 'own';
    return Boolean(separateFeeBooking(row, {})) && (booked || mark.class === 'exchange');
  });
  let feeCategory = null;
  let nextCategories = categories;
  if (feeNeeded) {
    if (!feeCategoryId && !hasFeeCategory(categories)) {
      throw new Error('Fuer die Gebuehrenbuchung braucht es die ID der Kategorie "Bankgebuehren".');
    }
    const ensured = ensureFeeCategory(categories, { id: feeCategoryId, createdFrom: batch });
    feeCategory = ensured.category;
    nextCategories = ensured.categories;
  }

  const bookings = [];
  const skippedRows = [];
  const feeRows = [];

  for (const [index, row] of list.entries()) {
    const mark = marks[index];
    const assignment = assignments[index];
    const duplicate = duplicates[index];
    if (skipped.has(index)) { skippedRows.push({ index, reason: 'abgewaehlt' }); continue; }
    if (row?.state !== 'completed') { skippedRows.push({ index, reason: 'nicht abgeschlossen' }); continue; }
    if (!isCalendarDay(row?.date)) { skippedRows.push({ index, reason: 'kein gueltiges Datum' }); continue; }
    if (duplicate?.status === 'duplicate') { skippedRows.push({ index, reason: 'bereits importiert' }); continue; }

    // Der gebuchte Betrag ist der Adapter-Betrag: bei Zeilen mit Betrag 0 steckt
    // die Buchung in der Gebuehrenspalte.
    const adapterAmount = Number(row?.bookingAmountCents ?? 0);
    const amount = adapterAmount > 0 ? adapterAmount : Math.abs(Number(row?.amountCents ?? 0));
    const note = noteOf(row);
    // Der Fingerprint aus der Duplikaterkennung (bei Kollisionen mit Suffix #n).
    const fingerprint = duplicate?.fingerprint ?? await importFingerprint(row);
    const provenance = importProvenance(row, { batchId: batch, fingerprint, importedAt });
    let booked = false;

    // Betrag 0 oder widerspruechliches Vorzeichen: nie still buchen. (row.bookable
    // des Adapters gilt nur fuer dessen eigene Routen, nicht fuer Umbuchungen/Regeln.)
    const bookedClass = mark.class === 'own' || mark.class === 'outgoing' || mark.class === 'incoming';
    if (bookedClass) {
      if (!(amount > 0)) { skippedRows.push({ index, reason: 'Betrag 0 - nicht gebucht' }); continue; }
      const signed = Number(row?.amountCents ?? 0);
      if (!(adapterAmount > 0) && ((mark.class === 'outgoing' && signed > 0) || (mark.class === 'incoming' && signed < 0))) {
        skippedRows.push({ index, reason: 'Vorzeichen unklar - nicht gebucht' });
        continue;
      }
    }

    if (mark.class === 'own') {
      const counter = assignment.counterAccountId;
      if (!counter || counter === accountId) {
        skippedRows.push({ index, reason: 'kein Gegenkonto' });
        continue;
      }
      const outgoing = Number(row?.amountCents ?? 0) < 0;
      const record = {
        id: idFactory(), date: row.date, amountCents: amount, note,
        fromAccountId: outgoing ? accountId : counter,
        toAccountId: outgoing ? counter : accountId,
      };
      record.import = { ...provenance, recordHash: await importRecordHash(record) };
      bookings.push({
        kind: 'transfer', rowIndex: index, class: 'own', duplicate: duplicate?.status === 'possible',
        record,
      });
      booked = true;
    } else if (mark.class === 'outgoing' || mark.class === 'incoming') {
      const categoryId = assignment.categoryId;
      if (!categoryId) { skippedRows.push({ index, reason: 'keine Kategorie' }); continue; }
      const record = {
        id: idFactory(), date: row.date,
        type: mark.class === 'incoming' ? 'income' : 'expense',
        amountCents: amount, accountId, categoryId, recurringId: null, note,
      };
      // Flags: weitere Kategorien derselben Buchung (z. B. Lebensmittel und
      // Urlaub in einem Einkauf). Die Hauptkategorie bleibt categoryId.
      const flags = (assignment.categoryIds ?? []).filter(flag => flag && flag !== categoryId);
      if (flags.length) record.categoryIds = [...new Set(flags)];
      record.import = { ...provenance, recordHash: await importRecordHash(record) };
      bookings.push({
        kind: 'transaction', rowIndex: index, class: mark.class,
        duplicate: duplicate?.status === 'possible',
        record,
      });
      booked = true;
    } else if (mark.class === 'exchange') {
      // Der Waehrungstausch wird nicht gebucht (F7). Die Vorschau nennt aber
      // beide Seiten, wenn die Datei sie als Paar ausweist.
      skippedRows.push({ index, reason: exchangeReason(row) });
    } else if (mark.class === 'ignore') {
      skippedRows.push({ index, reason: 'Regel ignoriert die Zeile' });
    } else {
      skippedRows.push({ index, reason: mark.reason });
      continue;
    }

    // Die Gebuehr wird auch auf einer Umtauschzeile gebucht.
    const fee = separateFeeBooking(row, { categoryId: feeCategory?.id ?? null });
    if (fee && (booked || mark.class === 'exchange')) {
      const feeFingerprint = await importFingerprint({ ...row, amountCents: fee.amountCents });
      // Die Zeile selbst wird nicht gebucht (Umtausch), ihre Gebuehr schon:
      // im zweiten Durchlauf darf sie nicht erneut gebucht werden.
      if (knownFingerprints.has(feeFingerprint)) {
        skippedRows.push({ index, reason: 'Gebuehr bereits gebucht' });
        continue;
      }
      const record = {
        id: idFactory(), date: row.date, type: 'expense', amountCents: fee.amountCents,
        accountId, categoryId: fee.categoryId, recurringId: null, note: fee.note,
      };
      record.import = {
        ...importProvenance(row, { batchId: batch, fingerprint: feeFingerprint, importedAt }),
        recordHash: await importRecordHash(record),
      };
      bookings.push({
        kind: 'transaction', rowIndex: index, class: 'fee', duplicate: false,
        record,
      });
      feeRows.push(index);
    }
  }

  const possible = duplicates.filter(entry => entry.status === 'possible');
  return {
    batchId: batch,
    bookings,
    categories: nextCategories,
    rules: Array.isArray(rules) ? rules : [],
    skippedRows,
    feeRows,
    stats: {
      rows: list.length,
      classes: summarizeClasses(list, marks),
      bookings: bookings.length,
      skipped: skippedRows.length,
      duplicates: duplicates.filter(entry => entry.status === 'duplicate').length,
      possibleDuplicates: possible.length,
      fees: feeRows.length,
    },
  };
}

/** Schreibt den Buchungsplan in den Bestand. Der Plan traegt Kategorien und Regeln mit. */
export function applyImportPlan(data, plan) {
  const next = normalizeDesktopData(data);
  if (Array.isArray(plan?.categories)) next.ledger.categories = plan.categories;
  if (Array.isArray(plan?.rules)) next.importRules = plan.rules;
  for (const booking of plan?.bookings ?? []) {
    if (booking.kind === 'transfer') next.ledger.transfers.push(booking.record);
    else next.ledger.transactions.push(booking.record);
  }
  return normalizeDesktopData(next);
}
