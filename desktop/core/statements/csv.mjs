import { StatementError } from './errors.mjs';

// RFC-4180-naher Leser: gelesen werden Felder, nicht Zeilen. Ein Feld darf
// Kommas, Anfuehrungszeichen und Zeilenumbrueche enthalten. BOM, CRLF/LF/CR
// sowie ein waehlbares Trennzeichen werden toleriert, weil Kontoauszuege je
// nach Bank unterschiedlich formatiert sind.
export const CSV_LIMITS = Object.freeze({
  maxBytes: 10 * 1024 * 1024,
  maxRows: 50000,
});

export function parseCsv(text, options = {}) {
  const delimiter = options.delimiter ?? ',';
  const maxRows = options.maxRows ?? CSV_LIMITS.maxRows;
  if (typeof delimiter !== 'string' || delimiter.length !== 1) {
    throw new StatementError('CSV_DELIMITER', 'Das Trennzeichen muss genau ein Zeichen sein.');
  }

  let source = String(text ?? '');
  if (source.charCodeAt(0) === 0xfeff) source = source.slice(1);
  // Zeilenenden vereinheitlichen: CRLF und CR werden zu LF. Damit ist auch ein
  // Zeilenumbruch innerhalb eines Feldes eindeutig und plattformunabhaengig.
  source = source.replace(/\r\n?/g, '\n');

  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let index = 0;

  const pushField = () => { row.push(field); field = ''; };
  const pushRow = () => { pushField(); rows.push(row); row = []; };

  while (index < source.length) {
    const ch = source[index];
    if (quoted) {
      if (ch === '"') {
        if (source[index + 1] === '"') { field += '"'; index += 2; continue; }
        quoted = false; index += 1; continue;
      }
      field += ch; index += 1; continue;
    }
    if (ch === '"') { quoted = true; index += 1; continue; }
    if (ch === delimiter) { pushField(); index += 1; continue; }
    if (ch === '\n') {
      pushRow();
      index += 1;
      continue;
    }
    field += ch; index += 1;
  }

  if (quoted) {
    throw new StatementError('CSV_QUOTE', 'Die Datei enthaelt ein nicht geschlossenes Anfuehrungszeichen.');
  }
  if (field.length > 0 || row.length > 0) pushRow();

  // Leerzeilen am Dateiende entfernen: viele Exporte enden mit einem Zeilenumbruch.
  while (rows.length > 0) {
    const last = rows[rows.length - 1];
    if (last.length === 1 && last[0].trim() === '') rows.pop(); else break;
  }

  if (rows.length > maxRows) {
    throw new StatementError('CSV_TOO_MANY_ROWS', `Die Datei enthaelt mehr als ${maxRows} Zeilen.`);
  }
  return rows;
}
