import { StatementError } from './errors.mjs';
import { parseCsv } from './csv.mjs';
import { mapColumns } from './normalize.mjs';

export { StatementError };

// Schnittstelle fuer Kontoauszuege. Ein Adapter erkennt seine Datei und
// uebersetzt sie in normalisierte Zeilen. Weitere Banken kommen als eigene
// Adapter dazu; der Kern kennt ausschliesslich diese Schnittstelle.
export function defineAdapter({ id, label, requiredColumns = [], detect, parse }) {
  if (typeof id !== 'string' || !id) {
    throw new StatementError('ADAPTER_ID', 'Ein Adapter braucht eine Id.');
  }
  if (typeof parse !== 'function') {
    throw new StatementError('ADAPTER_PARSE', `Der Adapter "${id}" braucht eine parse()-Funktion.`);
  }
  return { id, label: label ?? id, requiredColumns, detect, parse };
}

// Ordnet die Kopfzeile den bekannten Spalten zu und prueft die Pflichtspalten.
export function resolveColumns(header, requiredColumns = []) {
  const columns = mapColumns(header);
  const missing = requiredColumns.filter(key => columns[key] === undefined);
  if (missing.length > 0) {
    throw new StatementError(
      'COLUMNS_MISSING',
      `In der Datei fehlen die Spalten: ${missing.join(', ')}.`,
    );
  }
  return columns;
}

// Sucht den passenden Adapter. Bei Mehrdeutigkeit wird nicht geraten.
export function selectAdapter(text, adapters, options = {}) {
  const rows = options.rows ?? parseCsv(text, options);
  if (rows.length === 0) {
    throw new StatementError('FILE_EMPTY', 'Die Datei ist leer.');
  }
  const header = rows[0];
  const matches = adapters.filter(adapter => (
    typeof adapter.detect === 'function' ? adapter.detect(header, rows) : false
  ));
  if (matches.length === 0) {
    throw new StatementError(
      'ADAPTER_UNKNOWN',
      'Keine Bankerkennung passt zu dieser Datei. Unterstuetzt sind derzeit: Revolut.',
    );
  }
  if (matches.length > 1) {
    throw new StatementError(
      'ADAPTER_AMBIGUOUS',
      `Mehrere Banken passen zu dieser Datei: ${matches.map(a => a.id).join(', ')}.`,
    );
  }
  return { adapter: matches[0], header, rows };
}
