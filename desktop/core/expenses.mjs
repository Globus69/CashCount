import {
  ModelValidationError,
  addCents,
  assertSafeCents,
  monthOfDay,
  normalizeDesktopData,
} from './model.mjs';

export const COST_TYPES = Object.freeze(['fixed', 'variable', 'one_off']);
export const COST_TYPE_LABELS = Object.freeze({
  fixed: 'Fix',
  variable: 'Variabel',
  one_off: 'Einmalig',
});

export const SCOPES = Object.freeze(['private', 'business']);
export const SCOPE_LABELS = Object.freeze({
  private: 'Privat',
  business: 'Beruflich',
});

const VALID_FLOWS = new Set(['expense', 'income', 'all']);
const VALID_SORTS = new Set(['date_desc', 'date_asc', 'amount_desc', 'amount_asc']);
const VALID_GROUP_BY = new Set([
  'none',
  'merchant',
  'location',
  'category',
  'account',
  'costType',
  'scope',
]);

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const foldText = (value) => value.trim().toLowerCase();

const nonEmptyTrimmed = (value) => (typeof value === 'string' ? value.trim() : '');

function cloneAnnotation(annotation) {
  if (!annotation) return null;
  const copy = { ...annotation };
  if (Array.isArray(annotation.tags)) {
    copy.tags = [...annotation.tags];
  }
  return copy;
}

/** Vereint Schlagworte der Buchung (iPhone) und der Notiz (Mac); Dubletten ohne Gross/Klein, erste Schreibweise gewinnt. */
function mergeTags(...lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      if (typeof raw !== 'string') continue;
      const tag = raw.trim();
      const key = tag.toLocaleLowerCase('de-DE');
      if (!tag || seen.has(key)) continue;
      seen.add(key);
      out.push(tag);
    }
  }
  return out;
}

/** Shared iOS place is a display default; explicit desktop annotation wins. Tags of tx and annotation are merged. */
export function annotationForTransaction(tx, annotation) {
  const placeName = typeof tx.place?.name === 'string' ? tx.place.name.trim() : '';
  const txTags = mergeTags(tx.tags);
  if (!placeName && txTags.length === 0) return cloneAnnotation(annotation);
  const result = { transactionId: tx.id, ...cloneAnnotation(annotation) };
  if (placeName) {
    result.merchant = annotation?.merchant ?? placeName;
    result.location = annotation?.location ?? placeName;
  }
  if (txTags.length > 0) result.tags = mergeTags(tx.tags, annotation?.tags);
  return result;
}

function hasClassification(annotation) {
  if (!annotation) return false;
  if (nonEmptyTrimmed(annotation.costType)) return true;
  if (nonEmptyTrimmed(annotation.scope)) return true;
  if (nonEmptyTrimmed(annotation.merchant)) return true;
  if (nonEmptyTrimmed(annotation.location)) return true;
  if (Array.isArray(annotation.tags) && annotation.tags.some((t) => nonEmptyTrimmed(t).length > 0)) {
    return true;
  }
  return false;
}

function resolveCategory(categoryId, categoriesById) {
  const cat = categoriesById.get(categoryId);
  if (!cat) {
    return { categoryName: 'Gelöschte Kategorie', categoryPath: 'Gelöschte Kategorie' };
  }
  const parts = [cat.name];
  const seen = new Set([cat.id]);
  let parentId = cat.parentId;
  while (parentId != null && categoriesById.has(parentId) && !seen.has(parentId)) {
    const parent = categoriesById.get(parentId);
    parts.unshift(parent.name);
    seen.add(parent.id);
    parentId = parent.parentId;
  }
  return {
    categoryName: cat.name,
    categoryPath: parts.join(' / '),
  };
}

/**
 * Enrich every ledger transaction with account/category/envelope/plan/refund
 * context and desktop annotation metadata without mutating `canonicalRoot`.
 */
export function enrichTransactions(canonicalRoot) {
  if (!canonicalRoot || typeof canonicalRoot !== 'object' || !canonicalRoot.ledger) {
    throw new TypeError('canonicalRoot with ledger is required');
  }
  const ledger = canonicalRoot.ledger;
  const accounts = Array.isArray(ledger.accounts) ? ledger.accounts : [];
  const categories = Array.isArray(ledger.categories) ? ledger.categories : [];
  const transactions = Array.isArray(ledger.transactions) ? ledger.transactions : [];
  const annotations = Array.isArray(canonicalRoot.annotations) ? canonicalRoot.annotations : [];
  const buckets = Array.isArray(canonicalRoot.envelopes?.buckets) ? canonicalRoot.envelopes.buckets : [];
  const planEvents = Array.isArray(canonicalRoot.plans?.events) ? canonicalRoot.plans.events : [];
  const planLinksRaw = Array.isArray(canonicalRoot.plans?.links) ? canonicalRoot.plans.links : [];
  const refundLinksRaw = Array.isArray(canonicalRoot.refunds) ? canonicalRoot.refunds : [];

  const accountsById = new Map(accounts.map((a) => [a.id, a]));
  const categoriesById = new Map(categories.map((c) => [c.id, c]));
  const annotationsByTxId = new Map(annotations.map((a) => [a.transactionId, a]));

  const envelopeByCategoryId = new Map();
  for (const bucket of buckets) {
    if (!Array.isArray(bucket.categoryIds)) continue;
    for (const catId of bucket.categoryIds) {
      envelopeByCategoryId.set(catId, { id: bucket.id, name: bucket.name });
    }
  }

  const eventsById = new Map(planEvents.map((e) => [e.id, e]));
  const planLinksByTxId = new Map();
  for (const link of planLinksRaw) {
    if (link.transactionId == null) continue;
    let list = planLinksByTxId.get(link.transactionId);
    if (!list) {
      list = [];
      planLinksByTxId.set(link.transactionId, list);
    }
    list.push(link);
  }

  const refundsByExpenseId = new Map();
  const refundsByIncomeId = new Map();
  for (const r of refundLinksRaw) {
    let expList = refundsByExpenseId.get(r.expenseTransactionId);
    if (!expList) {
      expList = [];
      refundsByExpenseId.set(r.expenseTransactionId, expList);
    }
    expList.push(r);

    let incList = refundsByIncomeId.get(r.refundTransactionId);
    if (!incList) {
      incList = [];
      refundsByIncomeId.set(r.refundTransactionId, incList);
    }
    incList.push(r);
  }

  return transactions.map((tx) => {
    const amountCents = assertSafeCents(tx.amountCents, 'transaction.amountCents', { positive: true });
    const month = monthOfDay(tx.date);
    const accountName = accountsById.get(tx.accountId)?.name ?? 'Unbekanntes Konto';
    const { categoryName, categoryPath } = resolveCategory(tx.categoryId, categoriesById);
    const note = typeof tx.note === 'string' ? tx.note : '';
    const recurringId = tx.recurringId ?? null;
    const isRecurring = Boolean(tx.recurringId);
    const annotation = annotationForTransaction(tx, annotationsByTxId.get(tx.id) ?? null);
    const isUnclassified = !hasClassification(annotation);

    const envMatch = envelopeByCategoryId.get(tx.categoryId) ?? null;
    const envelope = envMatch ? { id: envMatch.id, name: envMatch.name } : null;

    const txPlanLinks = (planLinksByTxId.get(tx.id) ?? []).map((link) => {
      const event = eventsById.get(link.eventId) ?? null;
      return {
        linkId: link.id,
        eventId: link.eventId,
        eventDate: event?.date ?? null,
        eventAmountCents: event?.amountCents ?? null,
        linkedAmountCents: link.amountCents ?? amountCents,
        eventNote: typeof event?.note === 'string' ? event.note : '',
        occurrenceDate: link.occurrenceDate ?? event?.occurrenceDate ?? null,
      };
    });

    let refunds;
    if (tx.type === 'expense') {
      const links = (refundsByExpenseId.get(tx.id) ?? []).map((r) => ({
        id: r.id,
        expenseTransactionId: r.expenseTransactionId,
        refundTransactionId: r.refundTransactionId,
        amountCents: assertSafeCents(r.amountCents, 'refund.amountCents', { positive: true }),
      }));
      let refundedCents = 0;
      for (const r of links) refundedCents = addCents(refundedCents, r.amountCents);
      refunds = {
        refundedCents,
        netCents: addCents(amountCents, -refundedCents),
        allocatedAsRefundCents: 0,
        links,
      };
    } else {
      const links = (refundsByIncomeId.get(tx.id) ?? []).map((r) => ({
        id: r.id,
        expenseTransactionId: r.expenseTransactionId,
        refundTransactionId: r.refundTransactionId,
        amountCents: assertSafeCents(r.amountCents, 'refund.amountCents', { positive: true }),
      }));
      let allocatedAsRefundCents = 0;
      for (const r of links) allocatedAsRefundCents = addCents(allocatedAsRefundCents, r.amountCents);
      refunds = {
        refundedCents: 0,
        netCents: amountCents,
        allocatedAsRefundCents,
        links,
      };
    }

    return {
      id: tx.id,
      date: tx.date,
      month,
      type: tx.type,
      amountCents,
      accountId: tx.accountId,
      accountName,
      categoryId: tx.categoryId,
      categoryName,
      categoryPath,
      note,
      recurringId,
      isRecurring,
      annotation,
      isUnclassified,
      envelope,
      planLinks: txPlanLinks,
      refunds,
    };
  });
}

function matchesSearch(item, needle) {
  const fields = [
    item.note,
    item.annotation?.note,
    item.annotation?.merchant,
    item.annotation?.location,
    item.categoryName,
    item.categoryPath,
    item.accountName,
    item.envelope?.name,
  ];
  if (Array.isArray(item.annotation?.tags)) {
    for (const tag of item.annotation.tags) fields.push(tag);
  }
  for (const field of fields) {
    if (typeof field === 'string' && field.length > 0 && field.toLowerCase().includes(needle)) {
      return true;
    }
  }
  return false;
}

/**
 * Filter and deterministically sort enriched transactions without mutating input.
 */
export function filterTransactions(enriched, filter = {}) {
  if (!Array.isArray(enriched)) throw new TypeError('enriched must be an array');
  const f = filter ?? {};

  const flow = f.flow === undefined || f.flow === null || f.flow === '' ? 'expense' : f.flow;
  if (!VALID_FLOWS.has(flow)) throw new RangeError(`Ungültiger flow-Filter: ${flow}`);

  const sortBy = f.sortBy === undefined || f.sortBy === null || f.sortBy === '' ? 'date_desc' : f.sortBy;
  if (!VALID_SORTS.has(sortBy)) throw new RangeError(`Ungültiger sortBy-Wert: ${sortBy}`);

  const month = nonEmptyTrimmed(f.month);
  const fromDate = nonEmptyTrimmed(f.fromDate);
  const toDate = nonEmptyTrimmed(f.toDate);
  const searchNeedle = nonEmptyTrimmed(f.search).toLowerCase();
  const categoryId = nonEmptyTrimmed(f.categoryId);
  const accountId = nonEmptyTrimmed(f.accountId);
  const envelopeId = nonEmptyTrimmed(f.envelopeId);
  const costType = nonEmptyTrimmed(f.costType);
  const scope = nonEmptyTrimmed(f.scope);
  const merchantFolded = nonEmptyTrimmed(f.merchant).toLowerCase();
  const locationFolded = nonEmptyTrimmed(f.location).toLowerCase();
  const tagFolded = nonEmptyTrimmed(f.tag).toLowerCase();
  const unclassifiedOnly = f.unclassifiedOnly === true;

  const filtered = enriched.filter((item) => {
    if (flow !== 'all' && item.type !== flow) return false;
    if (month && item.month !== month) return false;
    if (fromDate && item.date < fromDate) return false;
    if (toDate && item.date > toDate) return false;
    if (categoryId && item.categoryId !== categoryId) return false;
    if (accountId && item.accountId !== accountId) return false;
    if (envelopeId && item.envelope?.id !== envelopeId) return false;

    if (costType) {
      const actual = nonEmptyTrimmed(item.annotation?.costType);
      if (costType === 'none') {
        if (actual) return false;
      } else if (actual !== costType) {
        return false;
      }
    }

    if (scope) {
      const actual = nonEmptyTrimmed(item.annotation?.scope);
      if (scope === 'none') {
        if (actual) return false;
      } else if (actual !== scope) {
        return false;
      }
    }

    if (merchantFolded) {
      const actual = nonEmptyTrimmed(item.annotation?.merchant).toLowerCase();
      if (actual !== merchantFolded) return false;
    }

    if (locationFolded) {
      const actual = nonEmptyTrimmed(item.annotation?.location).toLowerCase();
      if (actual !== locationFolded) return false;
    }

    if (tagFolded) {
      const tags = Array.isArray(item.annotation?.tags) ? item.annotation.tags : [];
      if (!tags.some((t) => nonEmptyTrimmed(t).toLowerCase() === tagFolded)) return false;
    }

    if (unclassifiedOnly && !item.isUnclassified) return false;

    if (searchNeedle && !matchesSearch(item, searchNeedle)) return false;

    return true;
  });

  return filtered.sort((a, b) => {
    if (sortBy === 'date_desc') {
      return cmpStr(b.date, a.date) || cmpStr(a.id, b.id);
    }
    if (sortBy === 'date_asc') {
      return cmpStr(a.date, b.date) || cmpStr(a.id, b.id);
    }
    if (sortBy === 'amount_desc') {
      return (b.amountCents - a.amountCents) || cmpStr(b.date, a.date) || cmpStr(a.id, b.id);
    }
    return (a.amountCents - b.amountCents) || cmpStr(b.date, a.date) || cmpStr(a.id, b.id);
  });
}

function buildGroupMetrics(items) {
  let expenseCount = 0;
  let incomeCount = 0;
  let grossExpenseCents = 0;
  let refundedCents = 0;
  let incomeCents = 0;

  for (const item of items) {
    if (item.type === 'expense') {
      expenseCount++;
      grossExpenseCents = addCents(grossExpenseCents, item.amountCents);
      refundedCents = addCents(refundedCents, item.refunds?.refundedCents ?? 0);
    } else if (item.type === 'income') {
      incomeCount++;
      incomeCents = addCents(incomeCents, item.amountCents);
    }
  }

  return {
    count: items.length,
    expenseCount,
    incomeCount,
    grossExpenseCents,
    refundedCents,
    netExpenseCents: addCents(grossExpenseCents, -refundedCents),
    incomeCents,
  };
}

function pickPreferredSpelling(variantsMap) {
  let bestLabel = '';
  let bestCount = -1;
  for (const [spelling, count] of variantsMap) {
    if (count > bestCount) {
      bestCount = count;
      bestLabel = spelling;
    }
  }
  return bestLabel;
}

function groupDescriptor(item, groupBy) {
  if (groupBy === 'merchant') {
    const raw = nonEmptyTrimmed(item.annotation?.merchant);
    if (!raw) return { bucketId: 'missing', key: '__none__', label: 'Ohne Geschäft', isMissing: true, spelling: null };
    const folded = raw.toLowerCase();
    return { bucketId: `val:${folded}`, key: folded, label: raw, isMissing: false, spelling: raw };
  }
  if (groupBy === 'location') {
    const raw = nonEmptyTrimmed(item.annotation?.location);
    if (!raw) return { bucketId: 'missing', key: '__none__', label: 'Ohne Ort', isMissing: true, spelling: null };
    const folded = raw.toLowerCase();
    return { bucketId: `val:${folded}`, key: folded, label: raw, isMissing: false, spelling: raw };
  }
  if (groupBy === 'category') {
    const key = item.categoryId || '__none__';
    const label = item.categoryPath || item.categoryName || 'Gelöschte Kategorie';
    return { bucketId: `val:${key}`, key, label, isMissing: false, spelling: null };
  }
  if (groupBy === 'account') {
    const key = item.accountId || '__none__';
    const label = item.accountName || 'Unbekanntes Konto';
    return { bucketId: `val:${key}`, key, label, isMissing: false, spelling: null };
  }
  if (groupBy === 'costType') {
    const raw = nonEmptyTrimmed(item.annotation?.costType);
    if (!raw || !hasOwn(COST_TYPE_LABELS, raw)) {
      return { bucketId: 'missing', key: 'none', label: 'Ohne Kostenart', isMissing: true, spelling: null };
    }
    return { bucketId: `val:${raw}`, key: raw, label: COST_TYPE_LABELS[raw], isMissing: false, spelling: null };
  }
  if (groupBy === 'scope') {
    const raw = nonEmptyTrimmed(item.annotation?.scope);
    if (!raw || !hasOwn(SCOPE_LABELS, raw)) {
      return { bucketId: 'missing', key: 'none', label: 'Ohne Bereich', isMissing: true, spelling: null };
    }
    return { bucketId: `val:${raw}`, key: raw, label: SCOPE_LABELS[raw], isMissing: false, spelling: null };
  }
  return { bucketId: 'all', key: 'all', label: 'Alle Buchungen', isMissing: false, spelling: null };
}

/**
 * Group enriched transactions by the selected dimension with cent-exact totals.
 */
export function groupTransactions(items, groupBy = 'none') {
  if (!Array.isArray(items)) throw new TypeError('items must be an array');
  const mode = groupBy === undefined || groupBy === null || groupBy === '' ? 'none' : groupBy;
  if (!VALID_GROUP_BY.has(mode)) throw new RangeError(`Ungültiges groupBy: ${mode}`);

  if (items.length === 0) return [];

  if (mode === 'none') {
    const groupItems = [...items];
    return [{
      key: 'all',
      label: 'Alle Buchungen',
      ...buildGroupMetrics(groupItems),
      items: groupItems,
    }];
  }

  const buckets = new Map();
  for (const item of items) {
    const desc = groupDescriptor(item, mode);
    let bucket = buckets.get(desc.bucketId);
    if (!bucket) {
      bucket = {
        key: desc.key,
        label: desc.label,
        isMissing: desc.isMissing,
        spellings: desc.spelling ? new Map() : null,
        items: [],
      };
      buckets.set(desc.bucketId, bucket);
    }
    if (bucket.spellings && desc.spelling) {
      bucket.spellings.set(desc.spelling, (bucket.spellings.get(desc.spelling) ?? 0) + 1);
    }
    bucket.items.push(item);
  }

  const groups = [...buckets.values()].map((bucket) => ({
    key: bucket.key,
    label: bucket.spellings ? pickPreferredSpelling(bucket.spellings) : bucket.label,
    isMissing: bucket.isMissing,
    ...buildGroupMetrics(bucket.items),
    items: bucket.items,
  }));

  groups.sort((a, b) => {
    if (a.isMissing !== b.isMissing) return a.isMissing ? 1 : -1;
    if (b.grossExpenseCents !== a.grossExpenseCents) return b.grossExpenseCents - a.grossExpenseCents;
    return a.label.localeCompare(b.label, 'de') || cmpStr(a.key, b.key);
  });

  return groups.map(({ isMissing: _ignored, ...group }) => group);
}

/**
 * Summarize a filtered list of enriched transactions using safe cent integers.
 */
export function summarizeFilteredTransactions(items) {
  if (!Array.isArray(items)) throw new TypeError('items must be an array');
  let unclassifiedCount = 0;
  for (const item of items) {
    const isUnclassified = typeof item.isUnclassified === 'boolean'
      ? item.isUnclassified
      : !hasClassification(item.annotation);
    if (isUnclassified) unclassifiedCount++;
  }
  return {
    ...buildGroupMetrics(items),
    unclassifiedCount,
  };
}

function recordSuggestion(map, rawValue) {
  const trimmed = nonEmptyTrimmed(rawValue);
  if (!trimmed) return;
  const key = trimmed.toLowerCase();
  let entry = map.get(key);
  if (!entry) {
    entry = { count: 0, spellings: new Map() };
    map.set(key, entry);
  }
  entry.count++;
  entry.spellings.set(trimmed, (entry.spellings.get(trimmed) ?? 0) + 1);
}

function finalizeSuggestions(map) {
  return [...map.values()]
    .map((entry) => ({
      label: pickPreferredSpelling(entry.spellings),
      count: entry.count,
    }))
    .sort((a, b) => (b.count - a.count) || a.label.localeCompare(b.label, 'de'))
    .map((entry) => entry.label);
}

/**
 * Collect unique case-insensitively deduplicated autocomplete suggestions for
 * merchants, locations, and tags sorted by frequency descending then German locale.
 */
export function collectAnnotationSuggestions(canonicalRoot) {
  const raw = Array.isArray(canonicalRoot?.annotations) ? canonicalRoot.annotations : [];
  const byId = new Map(raw.map(row => [row.transactionId,row]));
  const transactions = canonicalRoot?.ledger?.transactions ?? [];
  const annotations = [...raw.filter(row => !transactions.some(tx=>tx.id===row.transactionId)),
    ...transactions.map(tx=>annotationForTransaction(tx,byId.get(tx.id))).filter(Boolean)];
  const merchants = new Map();
  const locations = new Map();
  const tags = new Map();

  for (const ann of annotations) {
    if (!ann || typeof ann !== 'object') continue;
    recordSuggestion(merchants, ann.merchant);
    recordSuggestion(locations, ann.location);
    if (Array.isArray(ann.tags)) {
      const seenInAnnotation = new Set();
      for (const rawTag of ann.tags) {
        const trimmed = nonEmptyTrimmed(rawTag);
        if (!trimmed) continue;
        const folded = trimmed.toLowerCase();
        if (seenInAnnotation.has(folded)) continue;
        seenInAnnotation.add(folded);
        recordSuggestion(tags, trimmed);
      }
    }
  }

  return {
    merchants: finalizeSuggestions(merchants),
    locations: finalizeSuggestions(locations),
    tags: finalizeSuggestions(tags),
  };
}

function normalizePatchOptionalText(value, fieldName) {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== 'string') throw new TypeError(`${fieldName} must be a string, null, or undefined`);
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Comma-separated editor text; quoted tags preserve commas and doubled quotes. */
export function parseAnnotationTags(text) {
  if (typeof text !== 'string') throw new TypeError('Tag-Liste muss Text sein.');
  const tags = [];
  const seen = new Set();
  let index = 0;
  while (index < text.length) {
    while (/\s/.test(text[index] ?? '') && index < text.length) index++;
    let tag = '';
    if (text[index] === '"') {
      index++;
      let closed = false;
      while (index < text.length) {
        const char = text[index++];
        if (char !== '"') tag += char;
        else if (text[index] === '"') { tag += '"'; index++; }
        else { closed = true; break; }
      }
      while (/\s/.test(text[index] ?? '') && index < text.length) index++;
      if (!closed || (index < text.length && text[index] !== ',')) {
        throw new Error('Tags mit Komma bitte vollständig in Anführungszeichen setzen; innere Anführungszeichen verdoppeln.');
      }
    } else {
      while (index < text.length && text[index] !== ',') tag += text[index++];
    }
    tag = tag.trim();
    const folded = tag.toLowerCase();
    if (tag && !seen.has(folded)) { seen.add(folded); tags.push(tag); }
    if (text[index] === ',') index++;
  }
  return tags;
}

export function formatAnnotationTags(tags) {
  return tags.map(tag => /[",]/.test(tag) ? `"${tag.replaceAll('"', '""')}"` : tag).join(', ');
}

function normalizePatchTags(value) {
  if (value === null || value === undefined || value === '') return [];
  let rawItems;
  if (Array.isArray(value)) {
    rawItems = value;
  } else if (typeof value === 'string') {
    rawItems = parseAnnotationTags(value);
  } else {
    throw new TypeError('tags must be an array of strings or a comma-separated string');
  }

  const seen = new Set();
  const out = [];
  for (const item of rawItems) {
    if (typeof item !== 'string') throw new TypeError('each tag must be a string');
    const trimmed = item.trim();
    if (!trimmed) continue;
    const folded = foldText(trimmed);
    if (seen.has(folded)) continue;
    seen.add(folded);
    out.push(trimmed);
  }
  return out;
}

/**
 * Purely upsert or delete the annotation for `transactionId` and return a
 * freshly normalized desktop data snapshot without mutating `canonicalRoot`.
 */
export function upsertTransactionAnnotation(canonicalRoot, transactionId, patch = {}) {
  if (!canonicalRoot || typeof canonicalRoot !== 'object') {
    throw new TypeError('canonicalRoot must be an object');
  }
  if (typeof transactionId !== 'string' || !transactionId.trim() || transactionId !== transactionId.trim()) {
    throw new ModelValidationError('ID', 'annotations.transactionId', 'valid transactionId required');
  }
  if (patch !== null && (typeof patch !== 'object' || Array.isArray(patch))) {
    throw new TypeError('patch must be a plain object');
  }

  const next = structuredClone(canonicalRoot);
  const transactions = Array.isArray(next.ledger?.transactions) ? next.ledger.transactions : [];
  if (!transactions.some((tx) => tx.id === transactionId)) {
    throw new ModelValidationError('REFERENCE', 'annotations.transactionId', `unknown transaction ${transactionId}`);
  }

  const p = patch ?? {};
  const list = Array.isArray(next.annotations) ? [...next.annotations] : [];
  const existingIndex = list.findIndex((a) => a.transactionId === transactionId);
  const existing = existingIndex >= 0 ? list[existingIndex] : null;

  const costType = normalizePatchOptionalText(
    hasOwn(p, 'costType') ? p.costType : existing?.costType,
    'costType',
  );
  const scope = normalizePatchOptionalText(
    hasOwn(p, 'scope') ? p.scope : existing?.scope,
    'scope',
  );
  const merchant = normalizePatchOptionalText(
    hasOwn(p, 'merchant') ? p.merchant : existing?.merchant,
    'merchant',
  );
  const location = normalizePatchOptionalText(
    hasOwn(p, 'location') ? p.location : existing?.location,
    'location',
  );
  const note = normalizePatchOptionalText(
    hasOwn(p, 'note') ? p.note : existing?.note,
    'note',
  );
  const tags = normalizePatchTags(
    hasOwn(p, 'tags') ? p.tags : existing?.tags,
  );

  const isEmpty = !costType && !scope && !merchant && !location && !note && tags.length === 0;

  if (isEmpty) {
    if (existingIndex >= 0) list.splice(existingIndex, 1);
  } else {
    const entry = { transactionId };
    if (costType !== undefined) entry.costType = costType;
    if (scope !== undefined) entry.scope = scope;
    if (merchant !== undefined) entry.merchant = merchant;
    if (location !== undefined) entry.location = location;
    entry.tags = tags;
    if (note !== undefined) entry.note = note;

    if (existingIndex >= 0) {
      list[existingIndex] = entry;
    } else {
      list.push(entry);
    }
  }

  next.annotations = list;
  return normalizeDesktopData(next);
}
