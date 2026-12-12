import test from 'node:test';
import assert from 'node:assert/strict';

import { bindNativeEvents, emitNativeEvent, onNativeEvent, takeNativeEvents } from '../ui/native-events.mjs';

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

test('bindNativeEvents() ohne Argument haengt am globalThis', () => {
  const bisher = Object.getOwnPropertyDescriptor(globalThis, 'addEventListener');
  const bisherEntfernen = Object.getOwnPropertyDescriptor(globalThis, 'removeEventListener');
  const ersatz = new EventTarget();
  Object.defineProperty(globalThis, 'addEventListener', { value: ersatz.addEventListener.bind(ersatz), configurable: true, writable: true });
  Object.defineProperty(globalThis, 'removeEventListener', { value: ersatz.removeEventListener.bind(ersatz), configurable: true, writable: true });
  try {
    const gesehen = [];
    const off = onNativeEvent('receipt', payload => gesehen.push(payload));
    const unbind = bindNativeEvents();
    ersatz.dispatchEvent(Object.assign(new Event('cashcount:receipt'), { detail: { store: 'Lidl' } }));
    unbind();
    ersatz.dispatchEvent(Object.assign(new Event('cashcount:receipt'), { detail: { store: 'Nach dem Loesen' } }));
    off();
    assert.deepEqual(gesehen, [{ store: 'Lidl' }]);
  } finally {
    for (const [name, alt] of [['addEventListener', bisher], ['removeEventListener', bisherEntfernen]]) {
      if (alt) Object.defineProperty(globalThis, name, alt); else delete globalThis[name];
    }
    takeNativeEvents('receipt');
  }
});
