import { selectAdapter } from './adapter.mjs';
import { parseCsv } from './csv.mjs';
import { revolutAdapter } from './revolut.mjs';

export { StatementError } from './errors.mjs';
export { parseCsv } from './csv.mjs';
export { parseDecimalCents } from './money.mjs';
export { parseStatementDay } from './dates.mjs';
export { selectAdapter, defineAdapter, resolveColumns } from './adapter.mjs';
export { normalizeToken, mapColumns, routeOfType, stateOfState } from './normalize.mjs';
export { revolutAdapter };

// Alle verfuegbaren Kontoauszug-Adapter. Weitere Banken kommen hier dazu.
export const adapters = [revolutAdapter];

// Erkennt die Bank und liefert Adapter, Kopfzeile und Zeilen zurueck.
export function detectStatement(text, options = {}) {
  return selectAdapter(text, adapters, options);
}
