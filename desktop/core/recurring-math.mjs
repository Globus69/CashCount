// Gemeinsame Rechenhelfer fuer wiederkehrende Regeln und Vertraege (reine Funktionen, Integer-Cent).

/** Termine pro Jahr je Intervall. */
const PER_YEAR = Object.freeze({ daily: 365, weekly: 52, monthly: 12, quarterly: 4, halfyearly: 2, yearly: 1 });

/** Monatsaequivalent einer Regel in Cent: Jahresbetrag / 12, gerundet. */
export function monthlyEquivalentCents(rule) {
  const amount = rule?.amountCents;
  const perYear = PER_YEAR[rule?.interval];
  // Unbekanntes Intervall: wirft nicht, sondern zaehlt wie monthly.
  if (perYear === undefined) return amount;
  return Math.round((amount * perYear) / 12);
}

/** Eine Regel/ein Vertrag zaehlt nur, solange nicht deaktiviert, beendet oder pausiert. */
export function isActiveContract(rule) {
  return Boolean(rule) && rule.active !== false && rule.status !== 'ended' && rule.status !== 'paused';
}
