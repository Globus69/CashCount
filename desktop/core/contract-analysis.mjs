import { matchesPattern, normalizeDescription, transactionText } from './import-rules.mjs';
import { detectRecurringPatterns, KIND_LABELS, patternsWithoutContract } from './recurring-detection.mjs';

// Auswertung der wiederkehrenden Zahlungen (Auftrag P7).
//
// Alle Funktionen sind **reine Funktionen**: sie rechnen, sie schreiben nicht.
// Die Auswertung liest Vertrage und Buchungen und liefert Zahlen und Listen.
//
// Bezug: `ledger.recurring[]` (Vertraege) und `ledger.transactions[]` (Buchungen).
// Ein Vertrag findet seine Buchungen ueber `transactions[].recurringId` und,
// wenn gesetzt, ueber `recurring[].match.patterns` (normalisierter Text).

/** Termine je Jahr - die Grundlage fuer Monats- und Jahresraten. */
export const CONTRACT_OCCURRENCES = Object.freeze({
  daily: 365, weekly: 52, monthly: 12, quarterly: 4, halfyearly: 2, yearly: 1,
});

const MONTH_STEPS = Object.freeze({ monthly: 1, quarterly: 3, halfyearly: 6, yearly: 12 });

const isDay = value => {
  if (typeof value !== 'string' || value.length !== 10) return false;
  if (value.charAt(4) !== '-' || value.charAt(7) !== '-') return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
};

const pad = value => String(value).padStart(2, '0');
const dayNumber = date => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / 86400000;
const fromDayNumber = value => {
  const date = new Date(value * 86400000);
  return date.getUTCFullYear() + '-' + pad(date.getUTCMonth() + 1) + '-' + pad(date.getUTCDate());
};
const addDays = (date, count) => fromDayNumber(dayNumber(date) + count);
const daysBetween = (from, to) => dayNumber(to) - dayNumber(from);
const dayOfMonth = date => Number(date.slice(8, 10));
const monthIndex = date => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const weekdayOf = date => new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)))).getUTCDay();
const dueInMonth = (index, anchor) => {
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const day = Math.min(Math.max(anchor, 1), daysInMonth(year, month));
  return String(year).padStart(4, '0') + '-' + pad(month) + '-' + pad(day);
};

const amountOf = contract => {
  const amount = Number(contract?.amountCents);
  return Number.isSafeInteger(amount) && amount > 0 ? amount : 0;
};

/** Termine je Jahr eines Vertrags. */
export function contractOccurrences(contract) {
  return CONTRACT_OCCURRENCES[contract?.interval] ?? 0;
}

/** Die Monatsrate eines Vertrags (Jahresrate / 12). */
export function contractMonthlyCents(contract) {
  const occurrences = contractOccurrences(contract);
  if (!occurrences) return 0;
  return Math.round((amountOf(contract) * occurrences) / 12);
}

/** Die Jahresrate eines Vertrags. */
export function contractYearlyCents(contract) {
  return amountOf(contract) * contractOccurrences(contract);
}

/** Die erwarteten Termine eines Vertrags zwischen zwei Tagen (ohne `from`). */
export function occurrencesBetween(contract, from, to) {
  const list = [];
  if (!contract || !isDay(from) || !isDay(to) || from > to) return list;
  const startDate = contract.startDate;
  if (!isDay(startDate)) return list;
  const interval = contract.interval ?? 'monthly';
  const endDate = isDay(contract.endDate) ? contract.endDate : null;
  const anchor = Number.isInteger(contract.anchorDay) ? contract.anchorDay : dayOfMonth(startDate);
  const push = date => {
    if (date <= from || date > to) return;
    if (date < startDate) return;
    if (endDate && date > endDate) return;
    list.push(date);
  };
  if (interval === 'daily') {
    let cursor = from < startDate ? startDate : addDays(from, 1);
    while (cursor <= to && list.length < 400) { push(cursor); cursor = addDays(cursor, 1); }
    return list;
  }
  if (interval === 'weekly') {
    const anchorWeekday = Number.isInteger(contract.anchorDay) ? contract.anchorDay : weekdayOf(startDate);
    let cursor = from < startDate ? startDate : addDays(from, 1);
    while (cursor <= to && list.length < 400) {
      if (weekdayOf(cursor) === anchorWeekday) push(cursor);
      cursor = addDays(cursor, 1);
    }
    return list;
  }
  const step = MONTH_STEPS[interval];
  if (!step) return list;
  const startIndex = monthIndex(startDate);
  for (let index = startIndex; index <= monthIndex(to); index += 1) {
    if ((index - startIndex) % step !== 0) continue;
    push(dueInMonth(index, anchor));
    if (list.length > 400) break;
  }
  return list;
}

/** Der naechste Termin eines Vertrags nach einem Tag. */
export function nextOccurrence(contract, from) {
  if (!isDay(from)) return null;
  const list = occurrencesBetween(contract, from, addDays(from, 800));
  return list.length ? list[0] : null;
}

/** Gehoert die Buchung zum Vertrag? */
export function bookingMatches(contract, transaction) {
  if (!contract || !transaction) return false;
  if (typeof transaction.recurringId === 'string' && transaction.recurringId === contract.id) return true;
  const patterns = contract?.match?.patterns;
  if (!Array.isArray(patterns) || patterns.length === 0) return false;
  if (contract.type && transaction.type && contract.type !== transaction.type) return false;
  const accountId = contract?.match?.accountId;
  if (typeof accountId === 'string' && accountId && transaction.accountId && transaction.accountId !== accountId) return false;
  const key = normalizeDescription(transactionText(transaction));
  if (!key) return false;
  return patterns.some(pattern => matchesPattern(key, pattern));
}

/** Die Buchungen, die zu einem Vertrag gehoeren. */
export function bookingsOf(contract, transactions) {
  return (Array.isArray(transactions) ? transactions : [])
    .filter(transaction => bookingMatches(contract, transaction))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

const isActiveContract = contract => contract && contract.active !== false && (contract.status ?? 'active') !== 'ended';

/**
 * Die Fixkosten: Monats- und Jahresrate je Art und insgesamt.
 * Nur aktive Vertraege zaehlen; Einnahmevertraege stehen getrennt daneben.
 */
export function fixedCosts(contracts) {
  const list = (Array.isArray(contracts) ? contracts : []).filter(isActiveContract);
  const byKind = new Map();
  let monthlyCents = 0;
  let yearlyCents = 0;
  let incomeMonthlyCents = 0;
  let incomeYearlyCents = 0;
  for (const contract of list) {
    const month = contractMonthlyCents(contract);
    const year = contractYearlyCents(contract);
    if (contract.type === 'income') {
      incomeMonthlyCents += month;
      incomeYearlyCents += year;
      continue;
    }
    monthlyCents += month;
    yearlyCents += year;
    const kind = contract.kind ?? 'other';
    if (!byKind.has(kind)) byKind.set(kind, { kind, label: KIND_LABELS[kind] ?? kind, contracts: 0, monthlyCents: 0, yearlyCents: 0 });
    const entry = byKind.get(kind);
    entry.contracts += 1;
    entry.monthlyCents += month;
    entry.yearlyCents += year;
  }
  return {
    monthlyCents,
    yearlyCents,
    incomeMonthlyCents,
    incomeYearlyCents,
    contracts: list.length,
    byKind: [...byKind.values()].sort((a, b) => b.monthlyCents - a.monthlyCents || a.kind.localeCompare(b.kind)),
  };
}

/** Die Versicherungsuebersicht: Anbieter, Art, Jahresbeitrag, naechste Faelligkeit, Kuendigungsfrist. */
export function insuranceOverview(contracts, options = {}) {
  const asOf = isDay(options.asOf) ? options.asOf : null;
  return (Array.isArray(contracts) ? contracts : [])
    .filter(contract => contract && contract.kind === 'insurance')
    .map(contract => {
      const notice = Number(contract?.attributes?.noticePeriod);
      const noticeDays = Number.isFinite(notice) && notice >= 0 ? Math.round(notice) : null;
      const nextDue = asOf ? nextOccurrence(contract, asOf) : null;
      const deadline = nextDue && noticeDays !== null ? addDays(nextDue, -noticeDays) : null;
      return {
        id: contract.id,
        provider: contract.provider ?? null,
        subtype: contract.subtype ?? null,
        amountCents: amountOf(contract),
        yearlyCents: contractYearlyCents(contract),
        nextDue,
        noticePeriodDays: noticeDays,
        noticeDeadline: deadline,
        status: contract.status ?? 'active',
        active: contract.active !== false,
      };
    })
    .sort((a, b) => String(a.provider ?? '').localeCompare(String(b.provider ?? '')));
}

/** Die Preisaenderungen aus dem Betragsverlauf der Vertraege. */
export function priceChanges(contracts) {
  const changes = [];
  for (const contract of (Array.isArray(contracts) ? contracts : [])) {
    for (const entry of contract?.amountHistory ?? []) {
      if (!entry || !isDay(entry.date)) continue;
      const from = Number(entry.fromCents);
      const to = Number(entry.toCents);
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to)) continue;
      const delta = to - from;
      changes.push({
        contractId: contract.id,
        provider: contract.provider ?? null,
        kind: contract.kind ?? null,
        date: entry.date,
        fromCents: from,
        toCents: to,
        deltaCents: delta,
        percent: from === 0 ? null : Math.round((delta / from) * 1000) / 10,
      });
    }
  }
  return changes.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Ausgebliebene Zahlungen: erwartete Termine ohne Buchung.
 *
 * `overdue` sind Termine, die vor dem Stichtag faellig waren und zu denen keine
 * Buchung existiert; `upcoming` ist der naechste erwartete Termin.
 */
export function missingPayments(contracts, transactions, options = {}) {
  const asOf = isDay(options.asOf) ? options.asOf : null;
  const lookback = Number.isSafeInteger(options.lookbackDays) ? options.lookbackDays : 400;
  const list = (Array.isArray(contracts) ? contracts : []).filter(isActiveContract);
  const overdue = [];
  const upcoming = [];
  for (const contract of list) {
    if (!asOf) continue;
    const tolerance = Number.isSafeInteger(contract.toleranceDays) ? contract.toleranceDays : 3;
    const bookings = bookingsOf(contract, transactions);
    const from = addDays(asOf, -lookback);
    const expected = occurrencesBetween(contract, from, asOf);
    for (const date of expected) {
      const covered = bookings.some(booking => Math.abs(daysBetween(booking.date, date)) <= tolerance);
      if (!covered) {
        overdue.push({
          contractId: contract.id,
          provider: contract.provider ?? null,
          kind: contract.kind ?? null,
          date,
          amountCents: amountOf(contract),
          daysLate: daysBetween(date, asOf),
        });
      }
    }
    const next = nextOccurrence(contract, asOf);
    if (next) {
      const covered = bookings.some(booking => Math.abs(daysBetween(booking.date, next)) <= tolerance);
      if (!covered) {
        upcoming.push({
          contractId: contract.id,
          provider: contract.provider ?? null,
          kind: contract.kind ?? null,
          date: next,
          amountCents: amountOf(contract),
        });
      }
    }
  }
  return { overdue, upcoming };
}

/** Die regelmaessigen Ausgaben, fuer die es noch keinen Vertrag gibt. */
export function unassignedRegularExpenses(transactions, options = {}) {
  const patterns = detectRecurringPatterns(transactions, {
    annotations: options.annotations ?? [],
    minMatches: options.minMatches,
    yearlyMinMatches: options.yearlyMinMatches,
  });
  const open = patternsWithoutContract(patterns, options.contracts ?? []);
  return open.filter(pattern => pattern.direction === 'expense');
}

/** Die fertige Uebersicht fuer die Oberflaeche. */
export function contractOverview(data, options = {}) {
  const contracts = Array.isArray(data?.ledger?.recurring) ? data.ledger.recurring : [];
  const transactions = Array.isArray(data?.ledger?.transactions) ? data.ledger.transactions : [];
  const annotations = Array.isArray(data?.annotations) ? data.annotations : [];
  const asOf = isDay(options.asOf) ? options.asOf : null;
  const patterns = detectRecurringPatterns(transactions, { annotations });
  return {
    contracts,
    costs: fixedCosts(contracts),
    insurance: insuranceOverview(contracts, { asOf }),
    changes: priceChanges(contracts),
    payments: missingPayments(contracts, transactions, { asOf }),
    suggestions: patternsWithoutContract(patterns, contracts),
    unassigned: unassignedRegularExpenses(transactions, { annotations, contracts }),
  };
}
