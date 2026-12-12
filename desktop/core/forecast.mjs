// Pure, local-date cash-flow planning. Balances supplied here are already booked
// as of `asOf`; this module never materializes a recurring transaction.

import { isActiveContract } from './recurring-math.mjs';

const MAX = Number.MAX_SAFE_INTEGER;

function cents(value, label) {
  if (!Number.isSafeInteger(value) || Math.abs(value) > MAX) {
    throw new RangeError(`${label} must be a safe integer number of cents`);
  }
  return value;
}

function add(a, b) { return cents(a + b, 'cent sum'); }

function dateParts(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw new RangeError(`invalid local ISO date: ${iso}`);
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) throw new RangeError(`invalid local ISO date: ${iso}`);
  return [y, m, d];
}

function leap(y) { return y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0); }
function daysInMonth(y, m) { return [31, leap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]; }
function format(y, m, d) { return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; }

// Gregorian civil day number; no Date object, UTC conversion or process time zone.
function ordinal(iso) {
  let [y, m, d] = dateParts(iso);
  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  return era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
}

function fromOrdinal(z) {
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  let y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  y += m <= 2 ? 1 : 0;
  return format(y, m, d);
}

function nonempty(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${label} must be a nonempty string`);
  return value;
}

function eventShape(item, id, date) {
  const type = item.type;
  if (!['income', 'expense', 'transfer'].includes(type)) throw new TypeError(`invalid event type: ${type}`);
  const amountCents = cents(item.amountCents, 'event amount');
  if (amountCents <= 0) throw new RangeError('event amount must be positive');
  const event = { id, planId: item.id, date, type, amountCents, purposeId: item.purposeId ?? item.goalId ?? null,
    accountId: item.accountId ?? null, fromAccountId: item.fromAccountId ?? null,
    toAccountId: item.toAccountId ?? null, recurringId: item.recurringId ?? null,
    occurrenceDate: item.occurrenceDate ?? null };
  if (type === 'transfer') {
    nonempty(event.fromAccountId, 'fromAccountId');
    nonempty(event.toAccountId, 'toAccountId');
    if (event.fromAccountId === event.toAccountId) throw new RangeError('transfer accounts must differ');
  } else nonempty(event.accountId, 'accountId');
  return event;
}

/** Expand one-time plan entries and active daily/weekly/monthly rules.
 * Monthly days 29–31 clamp to the final day of shorter months. A manual item
 * with recurringId + occurrenceDate replaces that rule occurrence, even if its
 * displayed due date is moved. No fuzzy matching is performed.
 */
export function expandPlanEvents({ asOf, days = 30, planEntries = [], recurringRules = [] }) {
  const start = ordinal(asOf);
  if (!Number.isInteger(days) || days < 1 || days > 3660) throw new RangeError('days must be 1..3660');
  const end = start + days - 1; // Start day is inclusive.
  const events = [];
  const replaced = new Set();
  for (const p of planEntries) {
    if (p.active === false) continue;
    const id = nonempty(p.id, 'plan id');
    const due = nonempty(p.date, 'plan date');
    const dueDay = ordinal(due);
    if (p.recurringId) {
      const occurrence = p.occurrenceDate ?? due;
      ordinal(occurrence);
      const key = `${p.recurringId}\u0000${occurrence}`;
      if (replaced.has(key)) throw new RangeError(`duplicate manual occurrence: ${key}`);
      replaced.add(key);
    }
    if (dueDay < start || dueDay > end) continue;
    events.push(eventShape(p, id, due));
  }
  for (const rule of recurringRules) {
    if (!isActiveContract(rule)) continue;
    const id = nonempty(rule.id, 'recurring id');
    const first = Math.max(start, ordinal(rule.startDate));
    const last = rule.endDate ? Math.min(end, ordinal(rule.endDate)) : end;
    if (last < first) continue;
    if (!['daily', 'weekly', 'monthly', 'quarterly', 'halfyearly', 'yearly'].includes(rule.interval)) throw new TypeError(`invalid interval: ${rule.interval}`);
    const [, startMonth, startDateDay] = dateParts(rule.startDate);
    const anchor = rule.anchorDay ?? (rule.interval === 'weekly'
      ? ((ordinal(rule.startDate) - ordinal('1970-01-01') + 4) % 7 + 7) % 7
      : startDateDay);
    if (rule.interval === 'weekly' && (!Number.isInteger(anchor) || anchor < 0 || anchor > 6)) throw new RangeError('weekly anchorDay must be 0..6');
    if (rule.interval === 'monthly' && (!Number.isInteger(anchor) || anchor < 1 || anchor > 31)) throw new RangeError('monthly anchorDay must be 1..31');
    if ((rule.interval === 'quarterly' || rule.interval === 'halfyearly') && (!Number.isInteger(anchor) || anchor < 1 || anchor > 31)) throw new RangeError(`${rule.interval} anchorDay must be 1..31`);
    for (let day = first; day <= last; day++) {
      const date = fromOrdinal(day);
      const [y, m, d] = dateParts(date);
      // 1970-01-01 is Thursday, ordinal 719468 in this scale.
      const weekday = ((day - ordinal('1970-01-01') + 4) % 7 + 7) % 7;
      if (rule.interval === 'weekly' && weekday !== anchor) continue;
      if (rule.interval === 'monthly' && d !== Math.min(anchor, daysInMonth(y, m))) continue;
      // Quartalsweise und halbjaehrlich: der Anker faellt in jeden 3. bzw. 6. Monat
      // ab dem Startmonat.
      if (rule.interval === 'quarterly' || rule.interval === 'halfyearly') {
        const step = rule.interval === 'quarterly' ? 3 : 6;
        if (((m - startMonth + 12) % 12) % step !== 0) continue;
        if (d !== Math.min(anchor, daysInMonth(y, m))) continue;
      }
      if (rule.interval === 'yearly' && (m !== startMonth || d !== Math.min(startDateDay, daysInMonth(y, m)))) continue;
      if (replaced.has(`${id}\u0000${date}`)) continue;
      events.push(eventShape(rule, `${id}@${date}`, date));
      events[events.length - 1].planId = null;
      events[events.length - 1].recurringId = id;
      events[events.length - 1].occurrenceDate = date;
    }
  }
  const ids = new Set();
  for (const e of events) {
    if (ids.has(e.id)) throw new RangeError(`duplicate plan event id: ${e.id}`);
    ids.add(e.id);
  }
  return events.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

function applyScenario(events, scenario) {
  if (!scenario) return events;
  const changes = scenario.changes ?? [];
  const byId = new Map(events.map((e) => [e.id, e]));
  const seen = new Set();
  for (const change of changes) {
    const id = nonempty(change.eventId, 'scenario eventId');
    if (seen.has(id)) throw new RangeError(`duplicate scenario change: ${id}`);
    seen.add(id);
    const current = byId.get(id);
    if (!current) throw new RangeError(`unknown scenario event: ${id}`);
    if (change.remove === true) { byId.delete(id); continue; }
    const copy = { ...current };
    if (change.amountCents !== undefined) {
      copy.amountCents = cents(change.amountCents, 'scenario amount');
      if (copy.amountCents <= 0) throw new RangeError('scenario amount must be positive');
    }
    if (change.date !== undefined) { ordinal(change.date); copy.date = change.date; }
    byId.set(id, copy);
  }
  for (const extra of scenario.additions ?? []) {
    const id = nonempty(extra.id, 'scenario addition id');
    if (byId.has(id)) throw new RangeError(`duplicate scenario event: ${id}`);
    ordinal(extra.date);
    byId.set(id, eventShape(extra, id, extra.date));
  }
  return [...byId.values()];
}

function matchesFor(event, booked) {
  if (booked.matchedPlanId != null) return booked.matchedPlanId === event.id || booked.matchedPlanId === event.planId;
  if (booked.recurringId == null || event.recurringId == null || booked.recurringId !== event.recurringId) return false;
  // A moved posting must carry the original occurrence date explicitly.
  return (booked.occurrenceDate ?? booked.date) === (event.occurrenceDate ?? event.date);
}

/** Return day-end balances and lowest expected balance, without changing input.
 * `accounts` are [{id,balanceCents}] at the booked as-of date. `booked`
 * contains transactions/transfers already reflected in those balances and only
 * reduces matched open plan amounts. An explicit matchedAmountCents reduces
 * only that portion of the plan; the full actual remains in the opening balance.
 * Partial actuals reduce the remaining
 * planned amount; excess actual is already in the starting balance. A moved
 * actual matches by matchedPlanId or recurringId + explicit occurrenceDate.
 */
export function forecast({ asOf, days = 30, accounts = [], planEntries = [], recurringRules = [], booked = [], scenario = null }) {
  const start = ordinal(asOf);
  if (!Number.isInteger(days) || days < 1 || days > 3660) throw new RangeError('days must be 1..3660');
  const end = start + days - 1;
  const balances = new Map();
  for (const a of accounts) {
    const id = nonempty(a.id, 'account id');
    if (balances.has(id)) throw new RangeError(`duplicate account: ${id}`);
    balances.set(id, cents(a.balanceCents, 'account balance'));
  }
  let events = applyScenario(expandPlanEvents({ asOf, days, planEntries, recurringRules }), scenario)
    .filter((e) => { const day = ordinal(e.date); return day >= start && day <= end; })
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  for (const e of events) {
    for (const id of e.type === 'transfer' ? [e.fromAccountId, e.toAccountId] : [e.accountId]) {
      if (!balances.has(id)) throw new RangeError(`unknown event account: ${id}`);
    }
  }
  const consumed = new Set();
  const openEvents = events.map((e) => {
    let bookedCents = 0;
    for (const b of booked) {
      if (!matchesFor(e, b)) continue;
      if (consumed.has(b)) throw new RangeError(`actual matches multiple plan events: ${b.id}`);
      consumed.add(b);
      if (b.type !== e.type) throw new RangeError(`matched actual type differs: ${e.id}`);
      const relevant = e.type === 'transfer'
        ? b.fromAccountId === e.fromAccountId && b.toAccountId === e.toAccountId
        : b.accountId === e.accountId;
      if (!relevant) throw new RangeError(`matched actual accounts differ: ${e.id}`);
      const amount = cents(b.amountCents, 'booked amount');
      if (amount <= 0) throw new RangeError('booked amount must be positive');
      const matchedAmount = cents(b.matchedAmountCents ?? amount, 'matched amount');
      if (matchedAmount <= 0 || matchedAmount > amount) throw new RangeError('matched amount must be positive and no greater than booked amount');
      bookedCents = add(bookedCents, matchedAmount);
    }
    return { ...e, bookedCents, openCents: Math.max(0, e.amountCents - bookedCents) };
  });
  const rows = [];
  const lowestByAccount = Object.fromEntries([...balances].map(([id, value]) => [id, { date: asOf, balanceCents: value }]));
  let total = [...balances.values()].reduce(add, 0);
  let lowestTotal = { date: asOf, balanceCents: total };
  for (let day = start; day <= end; day++) {
    const date = fromOrdinal(day);
    const due = openEvents.filter((e) => e.date === date);
    for (const e of due) {
      const amount = e.openCents;
      if (e.type === 'income') balances.set(e.accountId, add(balances.get(e.accountId), amount));
      else if (e.type === 'expense') balances.set(e.accountId, add(balances.get(e.accountId), -amount));
      else {
        balances.set(e.fromAccountId, add(balances.get(e.fromAccountId), -amount));
        balances.set(e.toAccountId, add(balances.get(e.toAccountId), amount));
      }
    }
    total = [...balances.values()].reduce(add, 0);
    for (const [id, value] of balances) if (value < lowestByAccount[id].balanceCents) lowestByAccount[id] = { date, balanceCents: value };
    if (total < lowestTotal.balanceCents) lowestTotal = { date, balanceCents: total };
    rows.push({ date, accounts: Object.fromEntries(balances), totalCents: total,
      events: due.map(({ id, type, openCents, bookedCents, purposeId }) => ({ id, type, openCents, bookedCents, purposeId })) });
  }
  return { asOf, through: fromOrdinal(end), days, estimate: true, rows, openEvents,
    lowestByAccount, lowestTotal, ending: rows.at(-1) };
}

/** Optional estimate after chosen reserves; never a statement of cash coverage.
 * Forecast already includes open expenses. For each purpose, only the part of
 * its reserve exceeding those forecast expenses is additionally subtracted.
 */
export function estimateFreeToUse(result, reserves = []) {
  const reserved = new Map();
  for (const r of reserves) {
    const id = nonempty(r.purposeId, 'reserve purposeId');
    const amount = cents(r.amountCents, 'reserve amount');
    if (amount < 0) throw new RangeError('reserve amount must be nonnegative');
    reserved.set(id, add(reserved.get(id) ?? 0, amount));
  }
  const planned = new Map();
  for (const e of result.openEvents) if (e.type === 'expense' && e.purposeId)
    planned.set(e.purposeId, add(planned.get(e.purposeId) ?? 0, e.openCents));
  let additionalReserveCents = 0;
  for (const [id, amount] of reserved) additionalReserveCents = add(additionalReserveCents, Math.max(0, amount - (planned.get(id) ?? 0)));
  return { through: result.through, estimatedCents: add(result.ending.totalCents, -additionalReserveCents),
    additionalReserveCents, estimate: true };
}

/** Adapter for CONTRACT.md v1 data. Ledger entries through asOf form the
 * actual starting balances. Link IDs explicitly identify booked counterparts.
 * The caller may supply transient occurrenceDate on a plan event to identify
 * the original rule occurrence when manually moving its due date.
 */
export function forecastDesktop(data, { asOf, days = 30, scenario = null } = {}) {
  ordinal(asOf);
  const ledger = data.ledger;
  const balances = new Map(ledger.accounts.map((a) => [a.id, cents(a.startBalanceCents, 'start balance')]));
  const booked = [];
  for (const t of ledger.transactions) {
    ordinal(t.date);
    if (t.date > asOf) continue;
    const amount = cents(t.amountCents, 'transaction amount');
    balances.set(t.accountId, add(balances.get(t.accountId), t.type === 'income' ? amount : -amount));
    booked.push({ ...t });
  }
  for (const t of ledger.transfers) {
    ordinal(t.date);
    if (t.date > asOf) continue;
    const amount = cents(t.amountCents, 'transfer amount');
    const toAmount = t.toAmountCents == null ? amount : cents(t.toAmountCents, 'transfer toAmount');
    balances.set(t.fromAccountId, add(balances.get(t.fromAccountId), -amount));
    // Mehrwaehrung: das Zielkonto traegt den umgerechneten Betrag (wie model.mjs).
    balances.set(t.toAccountId, add(balances.get(t.toAccountId), toAmount));
    booked.push({ ...t, type: 'transfer' });
  }
  const byId = new Map(booked.map((entry) => [entry.id, entry]));
  const linkedActuals = new Set();
  const linkedEvents = new Set();
  for (const link of data.plans.links) {
    if (linkedEvents.has(link.eventId)) throw new RangeError(`plan linked twice: ${link.eventId}`);
    linkedEvents.add(link.eventId);
    const targetId = link.transactionId ?? link.transferId;
    if (linkedActuals.has(targetId)) throw new RangeError(`actual linked twice: ${targetId}`);
    linkedActuals.add(targetId);
    const target = byId.get(targetId);
    if (target) {
      target.matchedPlanId = link.eventId;
      if (link.amountCents != null) target.matchedAmountCents = link.amountCents;
      if (link.occurrenceDate != null) target.occurrenceDate = link.occurrenceDate;
    }
  }
  return forecast({ asOf, days, accounts: [...balances].map(([id, balanceCents]) => ({ id, balanceCents })),
    planEntries: data.plans.events, recurringRules: ledger.recurring, booked, scenario });
}
