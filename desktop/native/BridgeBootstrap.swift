import Foundation

// Der Vertrag zwischen Host und Web-Oberflaeche. Die Oberflaeche ruft ueber
// window.cashCountNative.request(...) und erhaelt die Antwort ueber
// window.cashCountNative.__settle(id, result, error). Mac-Huelle und iOS-Huelle
// benutzen denselben Text - eine Abweichung waere ein stiller Bruch.
enum BridgeBootstrap {
    static func script(nonce: String) -> String {
        """
        (() => {
          const nonce = '\(nonce)';
          const pending = new Map();
          Object.defineProperty(window, 'cashCountNative', {
            configurable: false, enumerable: false,
            value: Object.freeze({
              request(operation, payload = null) {
                return new Promise((resolve, reject) => {
                  const id = crypto.randomUUID();
                  pending.set(id, {resolve, reject});
                  window.webkit.messageHandlers.cashCountBridge.postMessage({id, nonce, operation, payload});
                });
              },
              __settle(id, result, error) {
                const item = pending.get(id);
                if (!item) return;
                pending.delete(id);
                if (error) {
                  const failure = new Error(error.message);
                  failure.code = error.code;
                  item.reject(failure);
                } else item.resolve(result);
              }
            })
          });
          Object.defineProperty(window, 'cashCountNativeEvents', {
            configurable: false, enumerable: false,
            value: Object.freeze({
              emit(name, detail) { window.dispatchEvent(new CustomEvent('cashcount:' + name, { detail })); }
            })
          });
        })();
        """
    }
}
