// Ereignisse der nativen Seite (Mac) fuer die Oberflaeche.
// Der Host schickt sie ueber window.cashCountNativeEvents.emit(name, detail).
const handlers = new Map();

export function onNativeEvent(name, handler) {
  if (!handlers.has(name)) handlers.set(name, new Set());
  handlers.get(name).add(handler);
  return () => { handlers.get(name)?.delete(handler); };
}

export function emitNativeEvent(name, detail) {
  for (const handler of handlers.get(name) ?? []) {
    try { handler(detail); }
    catch { /* ein Fehler eines Empfaengers darf die anderen nicht stoeren */ }
  }
}

export function bindNativeEvents(target = globalThis) {
  if (!target?.addEventListener) return () => {};
  const listener = event => emitNativeEvent(String(event.type).replace(/^cashcount:/, ''), event.detail);
  const types = ['cashcount:receipt', 'cashcount:receiptError'];
  for (const type of types) target.addEventListener(type, listener);
  return () => { for (const type of types) target.removeEventListener(type, listener); };
}
