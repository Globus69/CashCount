import test from 'node:test';
import assert from 'node:assert/strict';
import { basePrice, formatBasePrice } from '../core/unit-price.mjs';

test('g wird zu kg, kaufmännisch gerundet', () => {
  assert.deepEqual(basePrice({ amountCents: 199, qty: 750, unit: 'g' }), { cents: 265, per: 'kg' });
  assert.deepEqual(basePrice({ amountCents: 129, qty: 500, unit: 'g' }), { cents: 258, per: 'kg' });
});
test('kg, l und ml', () => {
  assert.deepEqual(basePrice({ amountCents: 500, qty: 2, unit: 'kg' }), { cents: 250, per: 'kg' });
  assert.deepEqual(basePrice({ amountCents: 129, qty: 1, unit: 'l' }), { cents: 129, per: 'l' });
  assert.deepEqual(basePrice({ amountCents: 65, qty: 500, unit: 'ml' }), { cents: 130, per: 'l' });
});
test('Stück, fehlende Einheit, fehlende Menge', () => {
  assert.deepEqual(basePrice({ amountCents: 90, qty: 2, unit: 'piece' }), { cents: 45, per: 'piece' });
  assert.deepEqual(basePrice({ amountCents: 90, qty: 2 }), { cents: 45, per: 'piece' });
  assert.deepEqual(basePrice({ amountCents: 90 }), { cents: 90, per: 'piece' });
  assert.deepEqual(basePrice({ amountCents: 300, unit: 'kg' }), { cents: 300, per: 'kg' });
});
test('Rabatt wird abgezogen, negatives Netto ist null', () => {
  assert.deepEqual(basePrice({ amountCents: 300, qty: 1, unit: 'kg', discountCents: 50 }), { cents: 250, per: 'kg' });
  assert.deepEqual(basePrice({ amountCents: 300, discountCents: 300 }), { cents: 0, per: 'piece' });
  assert.equal(basePrice({ amountCents: 300, discountCents: 301 }), null);
});
test('Pfand und ungültige Eingaben ergeben null', () => {
  assert.equal(basePrice({ amountCents: 25, isDeposit: true }), null);
  for (const bad of [null, undefined, 'x', {}, { amountCents: 1.5 }, { amountCents: '100' },
    { amountCents: Number.MAX_SAFE_INTEGER + 1 }, { amountCents: 100, qty: 0 }, { amountCents: 100, qty: -1 },
    { amountCents: 100, qty: Infinity }, { amountCents: 100, qty: NaN }, { amountCents: 100, qty: '2' },
    { amountCents: 100, qty: 1, unit: 'lb' }, { amountCents: 100, unit: 'toString' },
    { amountCents: 100, discountCents: 1.5 }]) {
    assert.equal(basePrice(bad), null, JSON.stringify(bad));
  }
});
test('Formatierung', () => {
  assert.equal(formatBasePrice({ cents: 258, per: 'kg' }), '2,58 €/kg');
  assert.equal(formatBasePrice({ cents: 129, per: 'l' }), '1,29 €/l');
  assert.equal(formatBasePrice({ cents: 45, per: 'piece' }), '0,45 €/Stück');
  assert.equal(formatBasePrice({ cents: 123456, per: 'kg' }), '1.234,56 €/kg');
  assert.equal(formatBasePrice(null), '');
  assert.equal(formatBasePrice({ cents: 5, per: 'x' }), '');
});
