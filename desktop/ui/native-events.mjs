// Ereignisse der nativen Seite (Mac) fuer die Oberflaeche.
// Der Host schickt sie ueber window.cashCountNativeEvents.emit(name, detail).
const handlers = new Map();

export function onNativeEvent(name, handler) {
  if (!handlers.has(name)) handlers.set(name, new Set());
  handlers.get(name).add(handler);
  return () => { handlers.get(name)?.delete(handler); };
}

// Ereignisse, die niemand empfangen hat, gehen nicht verloren: der Bereich
// "Belege" ist nur da, solange er geoeffnet ist. Ein Beleg, der inzwischen
// eintrifft, wird zwischengespeichert und beim naechsten Oeffnen gezeigt.
const wartende = new Map();

export function emitNativeEvent(name, detail) {
  const empfaenger = handlers.get(name);
  if (!empfaenger || empfaenger.size === 0) {
    const liste = wartende.get(name) ?? [];
    liste.push(detail);
    wartende.set(name, liste);
  }
  for (const handler of empfaenger ?? []) {
    try { handler(detail); }
    catch { /* ein Fehler eines Empfaengers darf die anderen nicht stoeren */ }
  }
}

/// Die Ereignisse, die niemand empfangen hat. Sie werden beim Aufruf geleert.
export function takeNativeEvents(name) {
  const liste = wartende.get(name) ?? [];
  wartende.delete(name);
  return liste;
}

export function bindNativeEvents(target = globalThis) {
  if (!target?.addEventListener) return () => {};
  const listener = event => emitNativeEvent(String(event.type).replace(/^cashcount:/, ''), event.detail);
  const types = ['cashcount:receipt', 'cashcount:receiptError'];
  for (const type of types) target.addEventListener(type, listener);
  return () => { for (const type of types) target.removeEventListener(type, listener); };
}
