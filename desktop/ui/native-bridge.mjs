export class NativeBridgeError extends Error {
  constructor(message, code = 'NATIVE_UNAVAILABLE') {
    super(message);
    this.name = 'NativeBridgeError';
    this.code = code;
  }
}

export function hasNativeBridge(host = globalThis) {
  return typeof host?.cashCountNative?.request === 'function';
}

export async function nativeRequest(operation, payload = {}, host = globalThis) {
  if (!hasNativeBridge(host)) {
    throw new NativeBridgeError('Die Verbindung zur Mac-App ist nicht verfügbar. Bitte die App erneut öffnen.');
  }
  return host.cashCountNative.request(operation, payload);
}
