// Schuetzt die Betragseingabe der PWA (src/js/money.js): deutsche Eingaben
// werden exakt in Cent gelesen, Unsinn wird abgelehnt statt still verbucht.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const Money = require(path.join(repo, 'src/js/money.js'));

test('Deutsche Betraege werden exakt in Cent gelesen', () => {
  const cases = {
    '12': 1200, '12,3': 1230, '12,34': 1234, '0,05': 5, '1.234,56': 123456,
    '1.500': 150000, '12.34': 1234, '12.3': 1230, ' 7,99 € ': 799, '1.000.000': 100000000,
  };
  for (const [input, cents] of Object.entries(cases)) assert.equal(Money.parse(input), cents, input);
});

test('Unsinnige Eingaben werden abgelehnt', () => {
  for (const input of ['', ' ', '1e3', '0x10', '1,2,3', '12,345', 'abc', '1..2', ',', '€']) {
    assert.equal(Money.parse(input), null, JSON.stringify(input));
  }
  assert.equal(Money.parse(null), null);
});

test('Kein Rundungsfehler bei typischen Centbetraegen', () => {
  for (let cents = 0; cents < 1000; cents += 1) {
    const text = `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`;
    assert.equal(Money.parse(text), cents, text);
  }
});
