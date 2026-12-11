import { defineAdapter, resolveColumns, StatementError } from './adapter.mjs';
import { parseCsv } from './csv.mjs';
import { parseDecimalCents } from './money.mjs';
import { parseStatementDay, parseStatementTimestamp } from './dates.mjs';
import { routeOfType, stateOfState } from './normalize.mjs';

const REQUIRED_COLUMNS = ['type', 'amount', 'currency', 'state'];
const BOOKING_ROUTES = new Set(['expense', 'fee', 'income']);

function cellAt(cells, index) {
  if (index === undefined) return '';
  const value = cells[index];
  return value === undefined || value === null ? '' : String(value).trim();
}

// Revolut-Adapter fuer den Kontoauszug des Privatkontos.
//
// Aus einer echten Datei (Stand 2026-12-11) belegte Eigenheiten:
// - Deutsche Kopfzeile: Art, Produkt, Datum des Beginns, Datum des Abschlusses,
//   Beschreibung, Betrag, Gebuehr, Waehrung, Status, Kontostand.
// - Datum ist ein Zeitstempel ("2026-04-29 09:46:36"), nicht nur ein Tag.
// - Status heisst ABGESCHLOSSEN (fertig) oder STORNIERT (storniert).
// - Der Kontostand laeuft je Waehrung; er springt beim Waehrungswechsel.
// - Die Gebuehr belastet den Kontostand zusaetzlich zum Betrag: die Wirkung auf
//   den Kontostand ist "Betrag minus Gebuehr". Die Datei belegt das an sieben
//   Zeilen; der Adapter prueft es am Kontostand der Vorzeile derselben Waehrung,
//   statt es anzunehmen.
// Waehrungstausche: Revolut schreibt je Tausch **zwei** Zeilen mit demselben
// Abschlusszeitstempel - eine in der abgegebenen, eine in der erhaltenen
// Waehrung. Nur so laesst sich der Umrechnungsbetrag belegen; eine einzelne
// Zeile nennt immer nur eine Waehrung.
function pairExchanges(rows, warnings) {
  const groups = new Map();
  for (const row of rows) {
    if (row.route !== 'exchange' || !row.completedAtTime) continue;
    if (!groups.has(row.completedAtTime)) groups.set(row.completedAtTime, []);
    groups.get(row.completedAtTime).push(row);
  }
  const pairs = [];
  for (const [timestamp, group] of groups) {
    if (group.length !== 2) {
      if (group.length > 1) {
        warnings.push({
          code: 'EXCHANGE_AMBIGUOUS',
          rowIndex: group[0].rowIndex,
          message: `Zum Zeitpunkt ${timestamp} liegen ${group.length} Umtauschzeilen vor - die Zuordnung ist nicht eindeutig.`,
        });
      }
      continue;
    }
    const [first, second] = group;
    const firstNegative = Number(first.amountCents ?? 0) < 0;
    const secondNegative = Number(second.amountCents ?? 0) < 0;
    if (firstNegative === secondNegative) continue;
    if (!first.currency || !second.currency || first.currency === second.currency) continue;
    const from = firstNegative ? first : second;
    const to = firstNegative ? second : first;
    const exchange = {
      fromAmountCents: Math.abs(Number(from.amountCents)),
      fromCurrency: from.currency,
      toAmountCents: Math.abs(Number(to.amountCents)),
      toCurrency: to.currency,
    };
    from.exchange = exchange;
    to.exchange = exchange;
    pairs.push({ timestamp, exchange, rowIndexes: [from.rowIndex, to.rowIndex] });
  }
  return pairs;
}

export const revolutAdapter = defineAdapter({
  id: 'revolut',
  label: 'Revolut (Privatkonto, CSV)',
  requiredColumns: REQUIRED_COLUMNS,

  detect(header) {
    try {
      resolveColumns(header, REQUIRED_COLUMNS);
      return true;
    } catch {
      return false;
    }
  },

  parse(text, options = {}) {
    const rows = options.rows ?? parseCsv(text, options);
    if (rows.length === 0) throw new StatementError('FILE_EMPTY', 'Die Datei ist leer.');
    const header = rows[0];
    const columns = resolveColumns(header, REQUIRED_COLUMNS);
    const warnings = [];
    const currencies = new Set();
    const parsed = [];
    const lastBalance = new Map();

    for (let index = 1; index < rows.length; index += 1) {
      const cells = rows[index];
      const rowIndex = index + 1;
      if (cells.length === 1 && cells[0].trim() === '') continue;

      const typeRaw = cellAt(cells, columns.type);
      const stateRaw = cellAt(cells, columns.state);
      const currency = cellAt(cells, columns.currency).toUpperCase();
      const product = cellAt(cells, columns.product);
      const description = cellAt(cells, columns.description);
      const startedAt = parseStatementDay(cellAt(cells, columns.started));
      const startedAtTime = parseStatementTimestamp(cellAt(cells, columns.started));
      const completedAt = parseStatementDay(cellAt(cells, columns.completed));
      const completedAtTime = parseStatementTimestamp(cellAt(cells, columns.completed));
      const date = completedAt ?? startedAt;

      const { token: typeToken, route } = routeOfType(typeRaw);
      const { token: stateToken, state } = stateOfState(stateRaw);

      let amountCents = null;
      try {
        amountCents = parseDecimalCents(cellAt(cells, columns.amount));
      } catch (error) {
        warnings.push({ code: error.code, rowIndex, message: error.message });
      }

      let feeCents = 0;
      const feeRaw = cellAt(cells, columns.fee);
      if (feeRaw) {
        try {
          feeCents = parseDecimalCents(feeRaw);
          if (feeCents < 0) {
            feeCents = -feeCents;
            warnings.push({
              code: 'FEE_SIGN',
              rowIndex,
              message: 'Die Gebuehr war negativ und wird als Betrag gefuehrt.',
            });
          }
        } catch (error) {
          warnings.push({ code: error.code, rowIndex, message: error.message });
        }
      }

      let balanceCents = null;
      const balanceRaw = cellAt(cells, columns.balance);
      if (balanceRaw) {
        try {
          balanceCents = parseDecimalCents(balanceRaw);
        } catch (error) {
          warnings.push({ code: error.code, rowIndex, message: error.message });
        }
      }

      if (!route) {
        warnings.push({
          code: 'UNKNOWN_TYPE',
          rowIndex,
          message: `Unbekannter Typ "${typeRaw}" - die Zeile wird nicht gebucht.`,
        });
      }
      if (!state) {
        warnings.push({
          code: 'UNKNOWN_STATE',
          rowIndex,
          message: `Unbekannter Status "${stateRaw}" - die Zeile wird nicht gebucht.`,
        });
      } else if (state !== 'completed') {
        warnings.push({
          code: 'STATE_NOT_COMPLETED',
          rowIndex,
          message: `Status "${stateRaw}" - die Zeile wird nicht gebucht.`,
        });
      }
      if (!date) {
        warnings.push({
          code: 'MISSING_DATE',
          rowIndex,
          message: 'Kein Datum in der Zeile - die Zeile wird nicht gebucht.',
        });
      }
      if (!/^[A-Z]{3}$/.test(currency)) {
        warnings.push({
          code: 'CURRENCY_INVALID',
          rowIndex,
          message: `Unbekannte Waehrung "${currency}".`,
        });
      }
      if (amountCents !== null && amountCents > 0 && route === 'expense') {
        warnings.push({
          code: 'AMOUNT_SIGN',
          rowIndex,
          message: 'Der Typ ist eine Ausgabe, der Betrag ist aber positiv.',
        });
      }
      if (amountCents !== null && amountCents < 0 && route === 'income') {
        warnings.push({
          code: 'AMOUNT_SIGN',
          rowIndex,
          message: 'Der Typ ist eine Einnahme, der Betrag ist aber negativ.',
        });
      }
      if (currency) currencies.add(currency);

      let feeTreatment = 'none';
      if (feeCents > 0) {
        const previous = lastBalance.get(currency);
        if (previous === undefined || balanceCents === null) {
          feeTreatment = 'unknown';
          warnings.push({
            code: 'FEE_TREATMENT_UNCERTAIN',
            rowIndex,
            message: 'Ohne vorherigen Kontostand laesst sich die Gebuehr nicht zuordnen.',
          });
        } else {
          const effect = balanceCents - previous;
          if (effect === amountCents - feeCents) feeTreatment = 'separate';
          else if (effect === amountCents) feeTreatment = 'included';
          else {
            feeTreatment = 'unknown';
            warnings.push({
              code: 'FEE_TREATMENT_UNCERTAIN',
              rowIndex,
              message: 'Die Gebuehr passt nicht zum Kontostand - bitte pruefen.',
            });
          }
        }
      }
      if (balanceCents !== null) lastBalance.set(currency, balanceCents);

      // Abgeleitete Buchungswerte. CashCount fuehrt Betraege als positive
      // Cent-Integer mit getrenntem Typ; deshalb wird der Betrag hier
      // vorzeichenbereinigt und die Art aus dem Vorzeichen abgeleitet. Eine
      // Zeile mit Betrag 0 und einer Gebuehr (Revolut bucht manche Abbuchungen
      // so) ergibt genau eine Buchung ueber die Gebuehr.
      const mainAmountCents = amountCents === null ? 0 : Math.abs(amountCents);
      const feeIsSeparate = feeTreatment === 'separate' && feeCents > 0;
      const separateFeeCents = feeIsSeparate && mainAmountCents > 0 ? feeCents : 0;
      const bookingAmountCents = mainAmountCents > 0
        ? mainAmountCents
        : (feeIsSeparate ? feeCents : 0);
      const bookingType = route === 'income'
        ? 'income'
        : ((route === 'expense' || route === 'fee')
          ? (amountCents !== null && amountCents > 0 ? 'income' : 'expense')
          : null);
      const bookable = state === 'completed'
        && date !== null
        && BOOKING_ROUTES.has(route)
        && bookingAmountCents > 0;

      parsed.push({
        rowIndex,
        type: typeToken,
        typeRaw,
        route: route ?? 'unknown',
        state: state ?? 'unknown',
        stateRaw,
        product,
        date,
        startedAt,
        startedAtTime,
        completedAt,
        completedAtTime,
        description,
        amountCents,
        feeCents,
        feeTreatment,
        currency,
        balanceCents,
        bookingType,
        bookingAmountCents,
        separateFeeCents,
        bookable,
      });
    }

    const exchangePairs = pairExchanges(parsed, warnings);

    if (currencies.size > 1) {
      warnings.push({
        code: 'MULTIPLE_CURRENCIES',
        rowIndex: null,
        message: `Die Datei enthaelt ${currencies.size} Waehrungen (${[...currencies].join(', ')}). `
          + 'Es wird nicht umgerechnet; die Zuordnung erfolgt einmal fuer die ganze Datei.',
      });
    }

    const stats = {
      total: parsed.length,
      bookable: parsed.filter(row => row.bookable).length,
      skipped: parsed.filter(row => !row.bookable).length,
      feeRows: parsed.filter(row => row.feeCents > 0).length,
      currencies: currencies.size,
      exchangePairs: exchangePairs.length,
    };

    return {
      adapter: 'revolut',
      columns,
      currencies: [...currencies],
      rows: parsed,
      exchangePairs,
      warnings,
      stats,
    };
  },
});
