import { isCalendarDay } from '../model.mjs';

// Kontoauszuege liefern Datumsstempel ("2026-04-29 09:46:36"), manche Banken
// reine Kalendertage, manche schreiben Tag-Monat-Jahr. Alles wird auf einen
// lokalen Kalendertag (YYYY-MM-DD) reduziert; der Zeitanteil wird nicht
// ausgewertet, weil CashCount nur mit dem Tag arbeitet.
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?/;
const YEAR_FIRST = /^(\d{4})[./](\d{1,2})[./](\d{1,2})/;
const DAY_FIRST = /^(\d{1,2})[./](\d{1,2})[./](\d{4})/;

export function parseStatementDay(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;

  const iso = ISO.exec(text);
  if (iso) {
    const day = `${iso[1]}-${iso[2]}-${iso[3]}`;
    return isCalendarDay(day) ? day : null;
  }

  const year = YEAR_FIRST.exec(text);
  if (year) {
    const day = `${year[1]}-${String(year[2]).padStart(2, '0')}-${String(year[3]).padStart(2, '0')}`;
    return isCalendarDay(day) ? day : null;
  }

  const first = DAY_FIRST.exec(text);
  if (first) {
    const day = `${first[3]}-${String(first[2]).padStart(2, '0')}-${String(first[1]).padStart(2, '0')}`;
    return isCalendarDay(day) ? day : null;
  }

  return null;
}
