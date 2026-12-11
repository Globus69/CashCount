import { assertSafeCents, isCalendarDay, normalizeDesktopData } from './model.mjs';
import { upsertTransactionAnnotation } from './expenses.mjs';

/** Exact German euro input; decimal dots and German grouping are accepted. */
export function parseEuroCents(raw) {
  if (typeof raw !== 'string') throw new Error('Bitte einen Eurobetrag eingeben.');
  let text = raw.trim();
  if (text.length > 40) throw new Error('Der Eurobetrag ist zu groß.');
  const sign = text.startsWith('-') ? -1n : 1n;
  text = text.replace(/^[+-]/, '');
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(text)) text = text.replaceAll('.', '');
  const match = /^(\d+)(?:[,.](\d{1,2}))?$/.exec(text);
  if (!match) throw new Error('Bitte einen Eurobetrag mit höchstens zwei Nachkommastellen eingeben.');
  return assertSafeCents(Number(sign * (BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0')))), 'Eurobetrag');
}

export function euroText(cents) {
  const value = BigInt(assertSafeCents(cents));
  const abs = value < 0n ? -value : value;
  return `${value < 0n ? '-' : ''}${new Intl.NumberFormat('de-DE').format(abs / 100n)},${String(abs % 100n).padStart(2, '0')} €`;
}

export function entryCategories(data, type) {
  const parents = new Set(data.ledger.categories.map(row => row.parentId).filter(Boolean));
  return data.ledger.categories.filter(row => !row.archived && !parents.has(row.id) && (row.type === type || row.type === 'both'));
}

/** One confirmed entry, with optional annotation, in a single immutable root. */
export function recordEntry(data, entry, annotation = null) {
  let next = normalizeDesktopData(data);
  if (!['expense', 'income', 'transfer'].includes(entry.type)) throw new Error('Bitte eine gültige Buchungsart wählen.');
  if (!isCalendarDay(entry.date)) throw new Error('Bitte ein gültiges Buchungsdatum wählen.');
  assertSafeCents(entry.amountCents, 'Betrag', { positive: true });
  if (next.ledger.transactions.some(row => row.id === entry.id) || next.ledger.transfers.some(row => row.id === entry.id)) {
    throw new Error('Diese Buchung wurde bereits gespeichert.');
  }
  const accountIds = entry.type === 'transfer' ? [entry.fromAccountId, entry.toAccountId] : [entry.accountId];
  for (const id of accountIds) {
    const account = next.ledger.accounts.find(row => row.id === id && !row.archived);
    if (!account) throw new Error('Bitte ein aktives Konto wählen.');
    const calibration = next.budget.calibrations?.find(row => row.accountId === id);
    if (calibration && entry.date < calibration.date) throw new Error(`Die Aufzeichnungen für ${account.name} beginnen am ${calibration.date}. Bitte das Datum oder die Kalibrierung prüfen.`);
  }
  if (entry.note != null && (typeof entry.note !== 'string' || entry.note.trim().length > 500)) throw new Error('Die Notiz darf höchstens 500 Zeichen enthalten.');
  const row = { id: entry.id, date: entry.date, amountCents: entry.amountCents, note: entry.note?.trim() ?? '' };
  if (entry.createdAt !== undefined) {
    if (typeof entry.createdAt !== 'string' || !Number.isFinite(Date.parse(entry.createdAt))) throw new Error('Ungültiger Erstellungszeitpunkt.');
    row.createdAt = entry.createdAt;
  }
  if (entry.type === 'transfer') {
    if (entry.fromAccountId === entry.toAccountId) throw new Error('Für eine Umbuchung zwei verschiedene Konten wählen.');
    next.ledger.transfers.push({ ...row, fromAccountId: entry.fromAccountId, toAccountId: entry.toAccountId });
  } else {
    if (!entryCategories(next, entry.type).some(row => row.id === entry.categoryId)) throw new Error('Bitte eine passende aktive Blattkategorie wählen.');
    next.ledger.transactions.push({ ...row, type: entry.type, accountId: entry.accountId, categoryId: entry.categoryId, recurringId: null });
  }
  next = normalizeDesktopData(next);
  if (annotation && entry.type !== 'transfer') next = upsertTransactionAnnotation(next, entry.id, annotation);
  return next;
}

export function addEntryCategory(data, { id, name, type }) {
  const next = normalizeDesktopData(data);
  const clean = typeof name === 'string' ? name.trim() : '';
  if (!clean || clean.length > 120) throw new Error('Bitte einen Kategorienamen mit 1 bis 120 Zeichen eingeben.');
  if (!['expense', 'income'].includes(type)) throw new Error('Kategorie nur für Ausgaben oder Einnahmen anlegen.');
  if (next.ledger.categories.some(row => row.name.trim().toLocaleLowerCase('de') === clean.toLocaleLowerCase('de'))) throw new Error('Eine Kategorie mit diesem Namen ist bereits vorhanden.');
  if (next.ledger.categories.some(row => row.id === id)) throw new Error('Diese Kategorie existiert bereits.');
  next.ledger.categories.push({ id, name: clean, type });
  return normalizeDesktopData(next);
}

/**
 * Einer gebuchten Buchung wird eine andere Kategorie zugewiesen. Die Kategorie
 * muss vorhanden, aktiv und passend zur Buchungsart sein; die Buchung bleibt
 * sonst unveraendert.
 */
export function assignTransactionCategory(data, { transactionId, categoryId }) {
  const next = normalizeDesktopData(data);
  const transaction = next.ledger.transactions.find(row => row.id === transactionId);
  if (!transaction) throw new Error('Diese Buchung existiert nicht.');
  const category = next.ledger.categories.find(row => row.id === categoryId);
  if (!category) throw new Error('Bitte eine vorhandene Kategorie wählen.');
  if (category.archived) throw new Error('Diese Kategorie ist archiviert.');
  if (category.type !== transaction.type && category.type !== 'both') throw new Error('Diese Kategorie passt nicht zur Buchungsart.');
  transaction.categoryId = categoryId;
  return normalizeDesktopData(next);
}

/**
 * Eine Kategorie wird nur umbenannt: ihre ID bleibt erhalten, damit Buchungen,
 * Importregeln und Kategorielimits ihre Verweise behalten.
 */
export function renameEntryCategory(data, { id, name }) {
  const next = normalizeDesktopData(data);
  const clean = typeof name === 'string' ? name.trim() : '';
  if (!clean || clean.length > 120) throw new Error('Bitte einen Kategorienamen mit 1 bis 120 Zeichen eingeben.');
  const category = next.ledger.categories.find(row => row.id === id);
  if (!category) throw new Error('Diese Kategorie existiert nicht.');
  if (next.ledger.categories.some(row => row.id !== id && row.name.trim().toLocaleLowerCase('de') === clean.toLocaleLowerCase('de')))
    throw new Error('Eine Kategorie mit diesem Namen ist bereits vorhanden.');
  category.name = clean;
  return normalizeDesktopData(next);
}
