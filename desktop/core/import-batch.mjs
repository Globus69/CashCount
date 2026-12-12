import { normalizeDesktopData } from './model.mjs';
import { sha256Hex } from './hash.mjs';

// Die Felder, die der Import in eine Buchung geschrieben hat. Sie bilden den
// Fingerabdruck der Buchung: aendert sich eines davon, wurde die Buchung nach
// dem Import bearbeitet und der Import darf sie nicht mehr loeschen.
const HASH_FIELDS = [
  'id', 'date', 'type', 'amountCents', 'accountId', 'categoryId', 'recurringId',
  'note', 'fromAccountId', 'toAccountId',
];

/** Der Fingerabdruck einer importierten Buchung. Ohne das Feld `import`. */
export async function importRecordHash(record) {
  const parts = [];
  for (const field of HASH_FIELDS) {
    const value = record?.[field];
    if (value === undefined || value === null) continue;
    parts.push(`${field}=${String(value)}`);
  }
  return sha256Hex(parts.join('|'));
}

const batchOf = record => record?.import?.batchId;
const createdBy = record => record?.createdFrom;

/** Die Imports im Bestand, der neueste zuerst. */
export function importBatches(data) {
  const root = data ?? {};
  const transactions = root.ledger?.transactions ?? [];
  const transfers = root.ledger?.transfers ?? [];
  const rules = root.importRules ?? [];
  const recurring = root.ledger?.recurring ?? [];
  const categories = root.ledger?.categories ?? [];
  const batches = new Map();
  const entry = batchId => {
    if (!batches.has(batchId)) {
      batches.set(batchId, {
        batchId, source: null, transactions: 0, transfers: 0, rules: 0, recurring: 0,
        categories: 0, firstDate: null, lastDate: null, importedAt: null, edited: false,
      });
    }
    return batches.get(batchId);
  };
  for (const record of transactions) {
    const batchId = batchOf(record);
    if (!batchId) continue;
    const item = entry(batchId);
    item.transactions += 1;
    item.source = record.import?.source ?? item.source;
    item.importedAt = record.import?.importedAt ?? item.importedAt;
    if (record.date) {
      if (!item.firstDate || record.date < item.firstDate) item.firstDate = record.date;
      if (!item.lastDate || record.date > item.lastDate) item.lastDate = record.date;
    }
  }
  for (const record of transfers) {
    const batchId = batchOf(record);
    if (!batchId) continue;
    const item = entry(batchId);
    item.transfers += 1;
    item.source = record.import?.source ?? item.source;
    item.importedAt = record.import?.importedAt ?? item.importedAt;
    if (record.date) {
      if (!item.firstDate || record.date < item.firstDate) item.firstDate = record.date;
      if (!item.lastDate || record.date > item.lastDate) item.lastDate = record.date;
    }
  }
  for (const rule of rules) {
    const batchId = createdBy(rule);
    if (!batchId) continue;
    entry(batchId).rules += 1;
  }
  for (const rule of recurring) {
    const batchId = createdBy(rule);
    if (!batchId) continue;
    entry(batchId).recurring += 1;
  }
  for (const category of categories) {
    const batchId = createdBy(category);
    if (!batchId) continue;
    entry(batchId).categories += 1;
  }
  return [...batches.values()].sort((a, b) => String(b.importedAt ?? '').localeCompare(String(a.importedAt ?? '')));
}

/**
 * Nimmt einen Import als Ganzes zurueck.
 *
 * Entfernt die Buchungen, Umbuchungen, Regeln, Vertraege und die vom Import
 * angelegte Kategorie. Der Vorgang ist **ein** atomarer Schreibvorgang auf
 * den Bestand.
 *
 * Wurde eine Buchung des Imports nach dem Import bearbeitet, wird der
 * Rueckgang **verweigert**: die Aenderung des Nutzers darf nicht still
 * verschwinden. Der Fehler nennt die betroffenen Buchungen.
 */
export async function undoImport(data, batchId) {
  const batch = String(batchId ?? '').trim();
  if (!batch) throw new Error('Der Import braucht eine Batch-Id.');
  const root = normalizeDesktopData(data);

  const transactions = root.ledger.transactions.filter(record => batchOf(record) === batch);
  const transfers = root.ledger.transfers.filter(record => batchOf(record) === batch);
  const rules = root.importRules.filter(rule => createdBy(rule) === batch);
  const recurring = root.ledger.recurring.filter(rule => createdBy(rule) === batch);
  const categories = root.ledger.categories.filter(category => createdBy(category) === batch);

  if (!transactions.length && !transfers.length && !rules.length && !recurring.length && !categories.length) {
    throw new Error('Zu diesem Import gibt es im Bestand nichts mehr zurueckzunehmen.');
  }

  // Geaenderte Buchungen blockieren den Rueckgang.
  const edited = [];
  for (const record of [...transactions, ...transfers]) {
    const stored = record?.import?.recordHash;
    if (typeof stored !== 'string' || !stored) {
      edited.push({ id: record.id, date: record.date ?? null, note: record.note ?? '', reason: 'nicht pruefbar' });
      continue;
    }
    const actual = await importRecordHash(record);
    if (actual !== stored) {
      edited.push({ id: record.id, date: record.date ?? null, note: record.note ?? '', reason: 'geaendert' });
    }
  }
  if (edited.length) {
    const error = new Error(
      `${edited.length} Buchung${edited.length === 1 ? '' : 'en'} aus diesem Import wurden nach dem Import geaendert. `
      + 'Der Import bleibt bestehen, damit keine Aenderung verloren geht.',
    );
    error.code = 'IMPORT_EDITED';
    error.edited = edited;
    throw error;
  }

  // Erstattungen verweisen auf Buchungen: sie bleiben erhalten und blockieren den Rueckgang.
  const transactionIds = new Set(transactions.map(record => record.id));
  const transferIds = new Set(transfers.map(record => record.id));
  const refunds = root.refunds.filter(refund => (
    transactionIds.has(refund.expenseTransactionId) || transactionIds.has(refund.refundTransactionId)
  ));
  if (refunds.length) {
    const error = new Error(
      `${refunds.length} Erstattung${refunds.length === 1 ? '' : 'en'} verweist auf eine Buchung dieses Imports. `
      + 'Bitte die Erstattung zuerst aufloesen.',
    );
    error.code = 'IMPORT_REFUNDED';
    error.refunds = refunds.map(refund => refund.id);
    throw error;
  }

  // Planeigaben auf die Buchung loesen: sie waeren sonst ungueltig.
  const links = root.plans.links.filter(link => (
    (link.transactionId && transactionIds.has(link.transactionId))
    || (link.transferId && transferIds.has(link.transferId))
  ));
  if (links.length && root.plans.events.some(event => recurring.some(rule => rule.id === event.recurringId))) {
    const error = new Error('Ein Vertrag dieses Imports wird noch in der Planung benutzt.');
    error.code = 'IMPORT_IN_USE';
    throw error;
  }

  root.ledger.transactions = root.ledger.transactions.filter(record => batchOf(record) !== batch);
  root.ledger.transfers = root.ledger.transfers.filter(record => batchOf(record) !== batch);
  root.importRules = root.importRules.filter(rule => createdBy(rule) !== batch);
  root.plans.links = root.plans.links.filter(link => !links.includes(link));
  root.refunds = root.refunds.filter(refund => !refunds.includes(refund));
  root.annotations = (root.annotations ?? []).filter(annotation => !transactionIds.has(annotation.transactionId));

  // Vertraege des Imports: die Planung verweist auf sie und waere sonst ungueltig.
  if (recurring.length) {
    const recurringIds = new Set(recurring.map(rule => rule.id));
    // occurrenceDate verlangt einen Vertrag (Validator): mit loesen, auch an den Links.
    const detached = new Set();
    root.plans.events = root.plans.events.map(event => {
      if (!(event.recurringId && recurringIds.has(event.recurringId))) return event;
      detached.add(event.id);
      // Der Validator kennt occurrenceDate nur als Datum oder fehlend - nicht null.
      const { occurrenceDate: _occurrence, ...rest } = event;
      return { ...rest, recurringId: null };
    });
    root.plans.links = root.plans.links.map(link => (
      detached.has(link.eventId) && link.occurrenceDate != null
        ? (({ occurrenceDate: _occurrence, ...rest }) => rest)(link)
        : link
    ));
    root.ledger.recurring = root.ledger.recurring.filter(rule => createdBy(rule) !== batch);
  }

  // Die Kategorie des Imports nur entfernen, wenn sie sonst niemand braucht.
  if (categories.length) {
    const categoryIds = new Set(categories.map(category => category.id));
    const used = new Set([
      ...root.ledger.transactions.map(record => record.categoryId),
      ...root.ledger.recurring.map(rule => rule.categoryId),
      ...root.envelopes.buckets.flatMap(bucket => bucket.categoryIds ?? []),
      ...root.budget.months.flatMap(month => (month.categoryLimits ?? []).map(limit => limit.categoryId)),
      ...root.budget.templates.flatMap(template => (template.categoryLimits ?? []).map(limit => limit.categoryId)),
      ...root.budget.allocations.map(allocation => allocation.categoryId),
      ...root.goals.map(goal => goal.categoryId),
      ...root.plans.events.map(event => event.categoryId),
    ]);
    // Kategorien mit Unterkategorien bleiben stehen.
    const parents = new Set(root.ledger.categories.map(category => category.parentId).filter(Boolean));
    root.ledger.categories = root.ledger.categories.filter(category => !(
      categoryIds.has(category.id) && !used.has(category.id) && !parents.has(category.id)
    ));
  }

  const next = normalizeDesktopData(root);
  return {
    batchId: batch,
    removed: {
      transactions: transactions.length,
      transfers: transfers.length,
      rules: rules.length,
      recurring: recurring.length,
      categories: categories.length,
      links: links.length,
    },
    data: next,
  };
}
