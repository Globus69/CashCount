// money.js — zentrale Geld-Helfer. Intern wird IMMER in Cent (Integer) gerechnet.
// Anzeige/Parsing nur über diese Funktionen.

const Money = {
  // Cent (Integer) -> "12,34 €"
  format(cents, { withSymbol = true } = {}) {
    const value = (cents || 0) / 100;
    const str = value.toLocaleString('de-DE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return withSymbol ? `${str} €` : str;
  },

  // Nutzereingabe ("12", "12,3", "12,34", "1.234,56", "1.500", "12.34", "-5") -> Cent (Integer) oder null.
  // Kein Float: String wird in Euro- und Cent-Teil zerlegt. Abgelehnt: Exponenten, Hex,
  // mehrere Kommas, mehr als 2 Nachkommastellen, leere Eingabe.
  parse(input) {
    if (input == null) return null;
    let s = String(input).replace(/[\s€]/g, '').replace(/\u2212/g, '-');
    let neg = false;
    if (s.startsWith('-')) { neg = true; s = s.slice(1); }
    if (s === '') return null;
    const THOUSANDS = /^\d{1,3}(\.\d{3})+$/;
    let intPart, fracPart = '';
    if (s.includes(',')) {
      const parts = s.split(',');
      if (parts.length !== 2) return null;
      intPart = parts[0]; fracPart = parts[1];
      if (!/^\d+$/.test(intPart) && !THOUSANDS.test(intPart)) return null;
      if (!/^\d{1,2}$/.test(fracPart)) return null;
      intPart = intPart.replace(/\./g, '');
    } else if (THOUSANDS.test(s)) {
      intPart = s.replace(/\./g, '');
    } else {
      const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
      if (!m) return null;
      intPart = m[1]; fracPart = m[2] || '';
    }
    const cents = Number(intPart) * 100 + Number(fracPart.padEnd(2, '0'));
    if (!Number.isSafeInteger(cents)) return null;
    return neg ? -cents : cents;
  },
};

// im Browser global, in Tests via module
if (typeof module !== 'undefined') module.exports = Money;
