// Normalisierung fuer Spaltenkoepfe, Transaktionstypen und Status aus
// Kontoauszuegen. Revolut schreibt je nach Kontosprache und Exportversion
// unterschiedliche Namen ("Kartenbezahlung" oder "Card Payment"), deshalb wird
// alles auf einen schluesselartigen Token reduziert: Kleinbuchstaben, ohne
// Umlaute, nur Buchstaben und Ziffern.

export function stripDiacritics(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\u00df/g, 'ss');
}

// Die deutsche Umschrift: a umlaut wird zu ae, o zu oe, u zu ue, scharfes s zu ss.
// So normalisiert eine Beschreibung mit Umlaut genauso wie eine von Hand
// getippte Form ohne Sonderzeichen - beide treffen dieselbe Regel.
export function germanize(value) {
  return String(value ?? '').replace(/[\u00e4\u00f6\u00fc\u00df\u00c4\u00d6\u00dc]/g, ch => {
    const lower = ch.toLowerCase();
    const mapped = { '\u00e4': 'ae', '\u00f6': 'oe', '\u00fc': 'ue', '\u00df': 'ss' }[lower];
    if (!mapped) return ch;
    return ch === ch.toUpperCase() ? mapped[0].toUpperCase() + mapped.slice(1) : mapped;
  });
}

export function normalizeToken(value) {
  return stripDiacritics(value).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

// Bekannte Spaltennamen in beiden Sprachfassungen. Die Alias-Listen sind
// bereits normalisiert; "Gebuehr" und "Gebuhr" stehen nebeneinander, weil
// Banken den Umlaut unterschiedlich ausschreiben.
export const COLUMN_ALIASES = Object.freeze({
  type: ['type', 'art', 'typ', 'transactiontype', 'buchungstyp'],
  product: ['product', 'produkt', 'kontoproduct'],
  started: ['starteddate', 'startdate', 'datumdesbeginns', 'datumdesstarts'],
  completed: ['completeddate', 'completedat', 'datumdesabschlusses', 'datumdesabschluss', 'abschlussdatum'],
  description: ['description', 'beschreibung', 'verwendungszweck', 'belegtext'],
  amount: ['amount', 'betrag', 'summe', 'umsatz'],
  fee: ['fee', 'gebuhr', 'gebuehr', 'kosten', 'spesen'],
  currency: ['currency', 'wahrung', 'waehrung'],
  state: ['state', 'status', 'zustand', 'buchungsstatus'],
  balance: ['balance', 'kontostand', 'saldo', 'stand'],
});

// Welche Buchungsart eine Zeile erzeugt. Die Route entscheidet, was mit der
// Zeile passiert; "expense"/"income" sind echte Buchungen, "transfer"/
// "exchange" sind Umbuchungen, "topup" wird nie gebucht.
export const TYPE_ROUTES = Object.freeze({
  // Ausgaben
  kartenbezahlung: 'expense',
  cardpayment: 'expense',
  geldautomat: 'expense',
  atm: 'expense',
  cashwithdrawal: 'expense',
  bargeldauszahlung: 'expense',
  gebuhr: 'fee',
  gebuehr: 'fee',
  fee: 'fee',
  belastung: 'expense',
  directdebit: 'expense',
  lastschrift: 'expense',
  revzahlung: 'expense',
  revolutpayment: 'expense',
  // Einnahmen
  ruckerstattung: 'income',
  rueckerstattung: 'income',
  refund: 'income',
  cardrefund: 'income',
  chargecredit: 'income',
  erstattung: 'income',
  chargeback: 'income',
  zins: 'income',
  interest: 'income',
  // Umbuchungen
  transfer: 'transfer',
  uberweisung: 'transfer',
  umtausch: 'exchange',
  exchange: 'exchange',
  // Nie buchen
  einzahlung: 'topup',
  topup: 'topup',
  aufladung: 'topup',
});

// Nur "completed" wird gebucht. Alles andere erscheint in der Vorschau.
export const STATE_ROUTES = Object.freeze({
  abgeschlossen: 'completed',
  completed: 'completed',
  storniert: 'reverted',
  storno: 'reverted',
  reverted: 'reverted',
  rueckgebucht: 'reverted',
  ausstehend: 'pending',
  pending: 'pending',
  fehlgeschlagen: 'failed',
  failed: 'failed',
});

// Ordnet die Kopfzeile den bekannten Spalten zu.
export function mapColumns(header) {
  const tokens = (header ?? []).map(normalizeToken);
  const columns = {};
  const taken = new Set();
  for (const [key, aliases] of Object.entries(COLUMN_ALIASES)) {
    for (const alias of aliases) {
      const index = tokens.indexOf(alias);
      if (index >= 0 && !taken.has(index)) {
        columns[key] = index;
        taken.add(index);
        break;
      }
    }
  }
  return columns;
}

export function routeOfType(raw) {
  const token = normalizeToken(raw);
  return { token, route: TYPE_ROUTES[token] ?? null };
}

export function stateOfState(raw) {
  const token = normalizeToken(raw);
  return { token, state: STATE_ROUTES[token] ?? null };
}
