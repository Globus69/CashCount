import { normalizeDescription, transactionText } from './import-rules.mjs';
import { CONTRACT_KINDS, CONTRACT_STATUSES } from './model.mjs';

// Erkennung wiederkehrender Zahlungen (Auftrag P4) und Vertragsvorschlaege.
//
// Alles hier ist eine **reine Funktion**: sie bekommt Buchungen und liefert
// Vorschlaege. Sie legt nichts an, schreibt nichts und entscheidet nichts.
// Ein Vertrag entsteht erst, wenn der Nutzer ihn bestaetigt - Regeln und
// Vertraege werden nie automatisch angelegt.
//
// Gruppe: Buchungen mit derselben normalisierten Beschreibung (Regelschluessel)
// und derselben Richtung (Ausgabe/Einnahme). Eine Umbuchung ist keine
// wiederkehrende Zahlung und bleibt draussen.

// Die Art und der Zustand eines Vertrags stehen im Modell (`model.mjs`), damit
// Enum und Datenmodell nicht auseinanderlaufen.
export { CONTRACT_KINDS, CONTRACT_STATUSES };

/** Die Intervalle, die die Erkennung finden kann. */
export const DETECTED_INTERVALS = Object.freeze(['weekly', 'monthly', 'quarterly', 'halfyearly', 'yearly']);

/** Mindestzahl der Treffer fuer einen Vorschlag. */
export const MIN_MATCHES = 3;
export const MIN_MATCHES_YEARLY = 2;

/** Toleranz in Tagen je Intervall. */
export const INTERVAL_TOLERANCE_DAYS = Object.freeze({
  weekly: 1, monthly: 3, quarterly: 5, halfyearly: 7, yearly: 10,
});

/** Beschriftungen fuer die Oberflaeche. */
export const INTERVAL_LABELS = Object.freeze({
  daily: 'taeglich', weekly: 'woechentlich', monthly: 'monatlich',
  quarterly: 'quartalsweise', halfyearly: 'halbjaehrlich', yearly: 'jaehrlich',
});

export const KIND_LABELS = Object.freeze({
  insurance: 'Versicherung', subscription: 'Abonnement', rent: 'Miete', mooring: 'Liegeplatz',
  utilities: 'Verbrauch', telecom: 'Telekommunikation', loan: 'Darlehen',
  membership: 'Mitgliedschaft', tax: 'Steuer', other: 'Sonstiges',
});

// Schluesselwoerter fuer die Art. Die Reihenfolge ist die Rangfolge: der erste
// Treffer gewinnt. Die Woerter stehen in der Schreibweise des Regelschluessels
// (Kleinschreibung, deutsche Umschrift, ohne Ziffern).
const KIND_KEYWORDS = Object.freeze({
  insurance: [
    'versicherung', 'versicherungen', 'haftpflicht', 'haftpflichtversicherung', 'rechtsschutz',
    'hausratversicherung', 'lebensversicherung', 'krankenversicherung', 'unfallversicherung',
    'tierversicherung', 'allianz', 'huk', 'axa', 'pantaenius', 'vhv', 'generali', 'zurich',
    'barmenia', 'hannoversche', 'falco', 'talanx', 'helvetia', 'baloise', 'arag', 'wuerstenrot',
    'gothaer', 'debeka',
  ],
  subscription: [
    'netflix', 'spotify', 'apple.com', 'itunes', 'icloud', 'amazon', 'prime', 'disney', 'hbo',
    'sky', 'youtube', 'microsoft', 'adobe', 'canva', 'dropbox', 'github', 'notion', 'openai',
    'dazn', 'arte', 'abonnement', 'abo',
  ],
  rent: ['miete', 'mietzahlung', 'grundmiete', 'immobilie', 'hausverwaltung', 'vermieter', 'wohnung', 'rent'],
  mooring: ['marina', 'liegeplatz', 'hafen', 'yacht', 'boot', 'pontoon', 'slip'],
  utilities: ['strom', 'energie', 'stadtwerke', 'gas', 'wasser', 'heizung', 'vattenfall', 'e.on', 'swr', 'fernwaerme', 'abwasser'],
  telecom: ['mobilfunk', 'handy', 'telefon', 'internet', 'telekom', 'vodafone', 'netcologne', 'o2', 'funk'],
  loan: ['darlehen', 'kredit', 'tilgung', 'hypothek'],
  membership: ['mitgliedschaft', 'mitgliedsbeitrag', 'verein', 'club', 'verband', 'jahresbeitrag'],
  tax: ['steuer', 'finanzamt', 'grundsteuer', 'vorauszahlung'],
});

// Wort -> Anbieter. Der Anbieter ist **Text**, kein Kontakt: es gibt keine
// Kontaktverwaltung und keine Personen- oder Firmendatensaetze.
const PROVIDER_WORDS = Object.freeze({
  allianz: 'Allianz', huk: 'HUK', axa: 'AXA', pantaenius: 'Pantaenius', vhv: 'VHV',
  generali: 'Generali', zurich: 'Zurich', barmenia: 'Barmenia', hannoversche: 'Hannoversche',
  falco: 'Falco', talanx: 'Talanx', helvetia: 'Helvetia', baloise: 'Baloise', arag: 'ARAG',
  wuerstenrot: 'Wuerstenrot', gothaer: 'Gothaer', debeka: 'Debeka',
  netflix: 'Netflix', spotify: 'Spotify', 'apple.com': 'Apple', itunes: 'Apple', icloud: 'iCloud',
  amazon: 'Amazon', disney: 'Disney', hbo: 'HBO', sky: 'Sky', microsoft: 'Microsoft', adobe: 'Adobe',
  vattenfall: 'Vattenfall', 'e.on': 'E.ON', swr: 'SWR', stadtwerke: 'Stadtwerke',
  telekom: 'Telekom', vodafone: 'Vodafone', netcologne: 'NetCologne',
});

// Wort -> Unterart (z. B. "Bootsaftpflicht").
const SUBTYPE_WORDS = Object.freeze([
  ['bootshaftpflicht', 'Bootshaftpflicht'],
  ['betriebshaftpflicht', 'Betriebshaftpflicht'],
  ['autohaftpflicht', 'Autohaftpflicht'],
  ['haftpflichtversicherung', 'Haftpflicht'],
  ['haftpflicht', 'Haftpflicht'],
  ['rechtsschutzversicherung', 'Rechtsschutz'],
  ['rechtsschutz', 'Rechtsschutz'],
  ['hausratversicherung', 'Hausrat'],
  ['lebensversicherung', 'Lebensversicherung'],
  ['krankenversicherung', 'Krankenversicherung'],
  ['unfallversicherung', 'Unfallversicherung'],
  ['tierversicherung', 'Tierversicherung'],
]);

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

const dayNumber = value => {
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  return Date.UTC(year, month - 1, day) / 86400000;
};

const daysBetween = (from, to) => dayNumber(to) - dayNumber(from);

// Ganze Monate zwischen zwei Tagen (nur der Monat zaehlt).
const monthDistance = (from, to) => {
  const fromYear = Number(from.slice(0, 4));
  const fromMonth = Number(from.slice(5, 7));
  const toYear = Number(to.slice(0, 4));
  const toMonth = Number(to.slice(5, 7));
  return (toYear - fromYear) * 12 + (toMonth - fromMonth);
};

const dayOfMonth = value => Number(value.slice(8, 10));

const tokensOf = normalized => normalized.split(' ').filter(Boolean);

/** Die Art eines Vertrags aus den Schluesselwoertern. `null`, wenn nichts passt. */
export function suggestKind(normalizedText) {
  const tokens = new Set(tokensOf(String(normalizedText ?? '').toLowerCase()));
  if (tokens.size === 0) return null;
  for (const kind of Object.keys(KIND_KEYWORDS)) {
    if (KIND_KEYWORDS[kind].some(word => tokens.has(word))) return kind;
  }
  return null;
}

/** Der Anbieter aus den Schluesselwoertern. `null`, wenn nichts passt. */
export function suggestProvider(normalizedText) {
  const tokens = tokensOf(String(normalizedText ?? '').toLowerCase());
  for (const token of tokens) {
    const provider = PROVIDER_WORDS[token];
    if (provider) return provider;
  }
  return null;
}

/** Die Unterart (z. B. "Bootsaftpflicht") aus den Schluesselwoertern. */
export function suggestSubtype(normalizedText) {
  const tokens = new Set(tokensOf(String(normalizedText ?? '').toLowerCase()));
  for (const [word, label] of SUBTYPE_WORDS) {
    if (tokens.has(word)) return label;
  }
  return null;
}

/**
 * Das Intervall einer Zahlenreihe.
 *
 * Geprueft werden die Abstaende zwischen je zwei aufeinanderfolgenden Terminen:
 * woechentlich (6-8 Tage), monatlich (1 Monat, +/- 3 Tage), quartalsweise
 * (3 Monate), halbjaehrlich (6 Monate), jaehrlich (12 Monate). Das Intervall mit
 * der hoeheren Trefferquote gewinnt; unter 60 % Quote und bei weniger als zwei
 * passenden Abstaenden gibt es kein Ergebnis.
 */
export function detectInterval(dates) {
  const list = [...new Set((Array.isArray(dates) ? dates : []).filter(isDay))].sort();
  if (list.length < 2) return null;
  const gaps = [];
  for (let index = 1; index < list.length; index += 1) gaps.push([list[index - 1], list[index]]);
  const candidates = [
    { interval: 'weekly', matches: gap => {
      const days = daysBetween(gap[0], gap[1]);
      return days >= 6 && days <= 8;
    } },
    { interval: 'monthly', matches: gap => monthDistance(gap[0], gap[1]) === 1 && Math.abs(dayOfMonth(gap[1]) - dayOfMonth(gap[0])) <= 3 },
    { interval: 'quarterly', matches: gap => monthDistance(gap[0], gap[1]) === 3 && Math.abs(dayOfMonth(gap[1]) - dayOfMonth(gap[0])) <= 5 },
    { interval: 'halfyearly', matches: gap => monthDistance(gap[0], gap[1]) === 6 && Math.abs(dayOfMonth(gap[1]) - dayOfMonth(gap[0])) <= 7 },
    { interval: 'yearly', matches: gap => monthDistance(gap[0], gap[1]) === 12 && Math.abs(dayOfMonth(gap[1]) - dayOfMonth(gap[0])) <= 10 },
  ];
  let best = null;
  for (const candidate of candidates) {
    const hits = gaps.filter(gap => candidate.matches(gap)).length;
    const ratio = hits / gaps.length;
    if (!best || ratio > best.ratio) best = { interval: candidate.interval, hits, ratio };
  }
  if (!best) return null;
  if (best.ratio < 0.6) return null;
  if (best.hits < gaps.length && best.hits < 2) return null;
  return {
    interval: best.interval,
    consistency: Math.round(best.ratio * 100) / 100,
    toleranceDays: INTERVAL_TOLERANCE_DAYS[best.interval],
  };
}

/**
 * Die Betraege einer Reihe: stabil, in Stufen oder unregelmaessig.
 * `amountHistory` haelt jeden Betragswechsel fest (Datum, vorher, nachher).
 */
export function analyzeAmounts(entries) {
  const list = [...(Array.isArray(entries) ? entries : [])]
    .filter(entry => Number.isSafeInteger(entry?.amountCents) && entry.amountCents > 0)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const history = [];
  let up = 0;
  let down = 0;
  for (let index = 1; index < list.length; index += 1) {
    const previous = list[index - 1];
    const current = list[index];
    if (current.amountCents === previous.amountCents) continue;
    if (current.amountCents > previous.amountCents) up += 1;
    else down += 1;
    history.push({ date: current.date, fromCents: previous.amountCents, toCents: current.amountCents });
  }
  const changes = history.length;
  const last = list[list.length - 1] ?? null;
  const tolerance = history.reduce((max, entry) => Math.max(max, Math.abs(entry.toCents - entry.fromCents)), 0);
  return {
    stable: changes === 0,
    stepped: changes > 0 && (up === 0 || down === 0),
    expectedAmountCents: last ? last.amountCents : 0,
    amountToleranceCents: tolerance,
    amountHistory: history,
  };
}

const confidenceLabel = score => (score >= 0.8 ? 'hoch' : score >= 0.6 ? 'mittel' : 'niedrig');

const reasonOf = (group, interval, amounts) => {
  const count = group.entries.length;
  const first = group.entries.map(entry => entry.date).sort()[0];
  const last = group.entries.map(entry => entry.date).sort().slice(-1)[0];
  const rhythm = INTERVAL_LABELS[interval.interval] ?? interval.interval;
  const money = amounts.stable ? 'Betrag stabil' : amounts.stepped ? 'Betrag in Stufen' : 'Betrag schwankend';
  return count + ' Zahlungen ' + rhythm + ' zwischen ' + first + ' und ' + last + ', ' + money.toLowerCase() + '.';
};

/**
 * Findet wiederkehrende Zahlungen in einer Liste von Buchungen.
 *
 * Buchungen mit einem Verweis auf einen Vertrag (`recurringId`) werden
 * uebersprungen: sie sind bereits zugeordnet.
 */
export function detectRecurringPatterns(transactions, options = {}) {
  const {
    minMatches = MIN_MATCHES,
    yearlyMinMatches = MIN_MATCHES_YEARLY,
    annotations = [],
    includeLinked = false,
  } = options;
  const merchants = new Map();
  for (const annotation of (Array.isArray(annotations) ? annotations : [])) {
    if (annotation && typeof annotation.transactionId === 'string' && typeof annotation.merchant === 'string') {
      merchants.set(annotation.transactionId, annotation.merchant);
    }
  }
  const groups = new Map();
  for (const transaction of (Array.isArray(transactions) ? transactions : [])) {
    if (!transaction || typeof transaction.id !== 'string') continue;
    if (transaction.type !== 'expense' && transaction.type !== 'income') continue;
    if (!Number.isSafeInteger(transaction.amountCents) || transaction.amountCents <= 0) continue;
    if (!isDay(transaction.date)) continue;
    if (!includeLinked && typeof transaction.recurringId === 'string' && transaction.recurringId) continue;
    const raw = transactionText(transaction) || merchants.get(transaction.id) || '';
    const key = normalizeDescription(raw);
    if (!key) continue;
    const groupKey = transaction.type + '|' + key;
    if (!groups.has(groupKey)) {
      groups.set(groupKey, { key, direction: transaction.type, entries: [], label: String(raw).trim() });
    }
    groups.get(groupKey).entries.push({
      id: transaction.id,
      date: transaction.date,
      amountCents: transaction.amountCents,
      categoryId: transaction.categoryId ?? null,
      accountId: transaction.accountId ?? null,
    });
  }

  const patterns = [];
  for (const group of groups.values()) {
    const dates = group.entries.map(entry => entry.date).sort();
    const interval = detectInterval(dates);
    if (!interval) continue;
    const needed = interval.interval === 'yearly' ? yearlyMinMatches : minMatches;
    if (group.entries.length < needed) continue;
    const amounts = analyzeAmounts(group.entries);
    const base = interval.interval === 'yearly' ? 0.3 : 0.4;
    const score = Math.min(0.95,
      base + 0.1 * (group.entries.length - needed) + 0.2 * interval.consistency + 0.15 * (amounts.stable || amounts.stepped ? 1 : 0));
    const kind = suggestKind(group.key);
    const provider = suggestProvider(group.key);
    const subtype = suggestSubtype(group.key);
    patterns.push({
      key: group.key,
      label: group.label,
      direction: group.direction,
      count: group.entries.length,
      firstDate: dates[0],
      lastDate: dates[dates.length - 1],
      dates,
      transactionIds: group.entries.map(entry => entry.id),
      entries: group.entries,
      interval: interval.interval,
      intervalLabel: INTERVAL_LABELS[interval.interval] ?? interval.interval,
      consistency: interval.consistency,
      toleranceDays: interval.toleranceDays,
      amountStable: amounts.stable,
      amountStepped: amounts.stepped,
      expectedAmountCents: amounts.expectedAmountCents,
      amountToleranceCents: amounts.amountToleranceCents,
      amountHistory: amounts.amountHistory,
      kind,
      kindLabel: kind ? KIND_LABELS[kind] : null,
      provider,
      subtype,
      confidence: Math.round(score * 100) / 100,
      confidenceLabel: confidenceLabel(score),
      reason: reasonOf(group, interval, amounts),
    });
  }
  return patterns.sort((a, b) => b.confidence - a.confidence || b.count - a.count || a.key.localeCompare(b.key));
}

/** Die Muster, fuer die es noch keinen Vertrag gibt. */
export function patternsWithoutContract(patterns, contracts) {
  const covered = new Set();
  for (const contract of (Array.isArray(contracts) ? contracts : [])) {
    for (const pattern of contract?.match?.patterns ?? []) covered.add(String(pattern));
  }
  return (Array.isArray(patterns) ? patterns : []).filter(pattern => !covered.has(pattern.key));
}

/**
 * Der Entwurf eines Vertrags aus einem erkannten Muster.
 *
 * Kategorie und Konto muessen von aussen kommen: eine Regel braucht zwingend
 * eine Kategorie, und die kann der Kern nicht raten. Der Entwurf ist ein
 * Vorschlag - erst das Anlegen durch den Nutzer macht daraus einen Vertrag.
 */
export function buildContractDraft(pattern, options = {}) {
  if (!pattern || typeof pattern !== 'object') throw new Error('Ein Vorschlag braucht ein Muster.');
  const id = String(options.id ?? '').trim();
  if (!id) throw new Error('Ein Vertrag braucht eine Id.');
  const categoryId = String(options.categoryId ?? '').trim();
  if (!categoryId) throw new Error('Ein Vertrag braucht eine Kategorie.');
  const accountId = String(options.accountId ?? '').trim();
  if (!accountId) throw new Error('Ein Vertrag braucht ein Konto.');
  const interval = DETECTED_INTERVALS.includes(pattern.interval) ? pattern.interval : 'monthly';
  const draft = {
    id,
    type: pattern.direction === 'income' ? 'income' : 'expense',
    amountCents: pattern.expectedAmountCents,
    accountId,
    categoryId,
    interval,
    startDate: pattern.firstDate,
    anchorDay: dayOfMonth(pattern.firstDate),
    active: true,
    expectedAmountCents: pattern.expectedAmountCents,
    amountToleranceCents: pattern.amountToleranceCents ?? 0,
    toleranceDays: pattern.toleranceDays ?? INTERVAL_TOLERANCE_DAYS[interval],
    match: { patterns: [pattern.key] },
    attributes: {},
    status: 'active',
    amountHistory: pattern.amountHistory ?? [],
    // Die Buchungen liegen schon im Ledger. Ohne `autoBook: false` wuerde der
    // iPhone sie beim Materialisieren ein zweites Mal buchen.
    autoBook: false,
  };
  if (pattern.kind) draft.kind = pattern.kind;
  if (pattern.provider) draft.provider = pattern.provider;
  if (pattern.subtype) draft.subtype = pattern.subtype;
  if (options.note) draft.note = String(options.note).slice(0, 500);
  if (options.createdFrom) draft.createdFrom = String(options.createdFrom).slice(0, 64);
  return draft;
}
