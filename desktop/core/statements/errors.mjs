// Fehlertyp des Statement-Imports. Eigene Klasse, damit der Import-Dialog
// Fehlertexte anzeigen kann, ohne sie mit den Fehlern des Desktop-Datenmodells
// zu vermischen.

export class StatementError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'StatementError';
    this.code = code;
  }
}

export function statementError(code, message) {
  return new StatementError(code, message);
}
