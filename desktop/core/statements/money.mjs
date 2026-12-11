import { StatementError } from './errors.mjs';

// Strikter Dezimalparser fuer Kontoauszuege. Bewusst ohne Tausendertrennung
// und mit hoechstens zwei Nachkommastellen: der Desktop-Parser parseEuroCents
// liest deutsche Formate und wuerde "1.234" als 1234,00 EUR fehlinterpretieren,
// waehrend Kontoauszuege englische Dezimalpunkte schreiben. Ergebnis ist immer
// ein sicherer Cent-Integer, nie ein Gleitkomma.
const DECIMAL = /^([+-]?)(\d+)(?:\.(\d{1,2}))?$/;

export function parseDecimalCents(raw) {
  const text = String(raw ?? '').trim();
  if (!text) throw new StatementError('AMOUNT_EMPTY', 'Der Betrag fehlt.');
  const match = DECIMAL.exec(text);
  if (!match) {
    throw new StatementError(
      'AMOUNT_FORMAT',
      `"${text}" ist kein Betrag mit hoechstens zwei Nachkommastellen.`,
    );
  }
  const sign = match[1] === '-' ? -1n : 1n;
  const cents = BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'));
  const value = Number(sign * cents);
  if (!Number.isSafeInteger(value)) {
    throw new StatementError('AMOUNT_RANGE', `"${text}" liegt ausserhalb des darstellbaren Betragsbereichs.`);
  }
  return value;
}
