import { euroText } from './entries.mjs';

// Grundpreis je Position: Preis je 1 kg, 1 l oder 1 Stück in ganzen Cent.
// Reine Funktion, keine Speicherung. Rabatt wird vorher abgezogen (Nettopreis).

const UNITS = {
  piece: { per: 'piece', factor: 1 },
  kg: { per: 'kg', factor: 1 },
  g: { per: 'kg', factor: 1000 },
  l: { per: 'l', factor: 1 },
  ml: { per: 'l', factor: 1000 },
};

const LABELS = { kg: 'kg', l: 'l', piece: 'Stück' };

/** Grundpreis `{ cents, per }` oder `null`, wenn er sich nicht sicher berechnen lässt. */
export function basePrice(position) {
  if (!position || typeof position !== 'object' || position.isDeposit === true) return null;
  const { amountCents } = position;
  if (!Number.isSafeInteger(amountCents)) return null;
  const hasQty = position.qty !== undefined && position.qty !== null;
  const qty = hasQty ? position.qty : 1;
  if (typeof qty !== 'number' || !Number.isFinite(qty) || qty <= 0) return null;
  const unitName = position.unit === undefined || position.unit === null ? 'piece' : position.unit;
  const unit = Object.hasOwn(UNITS, unitName) ? UNITS[unitName] : null;
  if (!unit) return null;
  let net = amountCents;
  if (position.discountCents !== undefined && position.discountCents !== null) {
    if (!Number.isSafeInteger(position.discountCents)) return null;
    net -= position.discountCents;
  }
  if (net < 0) return null;
  const cents = Math.round((net * unit.factor) / qty);
  if (!Number.isSafeInteger(cents)) return null;
  return { cents, per: unit.per };
}

/** Deutscher Text wie „2,65 €/kg“; `null` ergibt ''. */
export function formatBasePrice(result) {
  if (!result || !Number.isSafeInteger(result.cents) || !LABELS[result.per]) return '';
  return `${euroText(result.cents)}/${LABELS[result.per]}`;
}
