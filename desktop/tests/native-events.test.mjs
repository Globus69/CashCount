import test from 'node:test';
import assert from 'node:assert/strict';

import { emitNativeEvent, onNativeEvent, takeNativeEvents } from '../ui/native-events.mjs';

// Die Bereiche der Oberflaeche werden erst geoeffnet, wenn der Nutzer sie
// anwaehlt. Ein Ereignis, das in dieser Zeit ankommt, hat niemanden, der es
// entgegennimmt - es darf nicht verloren gehen.

test('Ein Ereignis ohne Empfaenger wartet, bis der Bereich offen ist', () => {
  emitNativeEvent('receipt', { store: 'Lidl' });
  assert.deepEqual(takeNativeEvents('receipt'), [{ store: 'Lidl' }],
                 'Der Beleg muss warten, bis der Bereich offen ist.');
  assert.deepEqual(takeNativeEvents('receipt'), [], 'Der Puffer wird beim Nehmen geleert.');
});

test('Wer zuhört, bekommt das Ereignis direkt - der Puffer bleibt leer', () => {
  const gesehen = [];
  const off = onNativeEvent('receipt', payload => gesehen.push(payload));
  emitNativeEvent('receipt', { store: 'Aldi' });
  off();
  assert.deepEqual(gesehen, [{ store: 'Aldi' }]);
  assert.deepEqual(takeNativeEvents('receipt'), [], 'Ein empfangenes Ereignis wird nicht gepuffert.');
});

test('Fehler warten genauso wie Belege', () => {
  emitNativeEvent('receiptError', { message: 'Die Cloud streikt' });
  assert.deepEqual(takeNativeEvents('receiptError'), [{ message: 'Die Cloud streikt' }]);
});

test('Die Namen der Ereignisse bleiben getrennt', () => {
  emitNativeEvent('receipt', { store: 'Lidl' });
  assert.deepEqual(takeNativeEvents('receiptError'), [], 'Fehler und Belege sind getrennt.');
  assert.equal(takeNativeEvents('receipt').length, 1);
});
