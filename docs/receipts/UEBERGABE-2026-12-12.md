# Übergabeprotokoll · Belegübertragung vom iPhone

**12.12.2026 · Zweig `account-prep` · Gerätetest iPhone 14 Pro Max · Übertragung und Auswertung laufen, die Zustellung an den Prüfbildschirm der Mac-Oberfläche nicht.**

## Stand in einem Satz

Der Beleg kommt am Mac an und wird ausgewertet (API-Aufruf am 12.12.2026 um 18:27:09 mit HTTP 200), aber das Ergebnis erreicht den Prüfbildschirm nicht. Ursache sind zwei Fehler im Zustellweg, die beide bestätigt sind: die native Seite übergibt `callAsyncJavaScript` einen nackten Member-Ausdruck, den WebKit nicht aufruft, und die Desktop-Oberfläche hängt ihren Ereignis-Hörer an `document`, während das Ereignis auf `window` ausgelöst wird.

## 1. Was der Gerätetest belegt

| Schritt | Ergebnis | Beleg |
| --- | --- | --- |
| Kopplung über PIN | funktioniert | PIN `502930`; „Mac verbunden" auf dem Gerät |
| Übertragung der Belege | funktioniert | 8 Belege am Mac, 16:48 bis 18:26 |
| Auswertung über die Claude-API | funktioniert | `com.apple.CFNetwork`: „received response, status 200" um 18:21:26 (Dateidialog) und 18:27:09 (iPhone-Beleg) |
| Dateidialog-Weg | funktioniert | Positionen erscheinen im Entwurf (Laden, Summe, Artikel) |
| Quittung (Löschen auf dem iPhone) | funktioniert | Container `Library/Application Support/CashCount/receipts` leer nach dem Senden |
| Prüfbildschirm „Belege" | **fehlt** | kein Entwurf, keine Fehlermeldung |
| Hinweis „1 wartet" am PWA-Knopf | **nicht abgenommen** | dieselbe Ursache (Abschnitt 2.1) |

Die Belege liegen in `~/Library/Application Support/de.sws.cashcount.budget/receipts/`:
`beleg-2A5A3824.jpg` (16:48), `beleg-ED91DD86.jpg` (16:49), `beleg-4379D7E1.jpg` (16:52), `beleg-FFD8ABAD.jpg` (17:45), `beleg-63626BC2.jpg` (17:54), `beleg-5B2A7178.jpg` (18:01), `beleg-EA44C37F.jpg` (18:21, Dateidialog), `beleg-D6ABF591.jpg` (18:26, iPhone).
Älter, ohne Gerätetest: `beleg-2B2A039D.jpg` (13:24), `beleg-71860692.jpg`, `beleg-E263CFDA.jpg`.
Zwei Kopien auf dem Schreibtisch: `~/Desktop/CashCount-Belege/` (18:18).

## 2. Die Ursache: zwei Fehler im Zustellweg

### 2.1 `callAsyncJavaScript` ruft einen nackten Member-Ausdruck nicht auf (Hauptursache)

Eine Sonde im gleichen WebKit wie die App (`/tmp/domprobe7.swift`, Quelltext im Anhang) zeigt:

| Rumpf | Ergebnis |
| --- | --- |
| `"window.empfaenger"` (nackter Member-Ausdruck) | Erfolg, **die Funktion läuft nicht** (Ergebnis `nil`, keine Spur in der Seite) |
| `"window.empfaenger('x','y')"` (Aufruf im Ausdruck) | die Funktion läuft ✓ |
| `"(a, b) => { … }"` (Pfeilfunktion) | die Funktion läuft nicht |
| `"window.cashCountNative.__settle(id, result, error)"` | die Funktion läuft ✓, die Werte kommen positional in der Reihenfolge der Parameter |

Folge: Diese drei Stellen übergeben nur den Member-Ausdruck und benachrichtigen die Seite nie:

- `desktop/native/Host.swift:510` — `deliverReceipt` (Beleg aus dem Gerät)
- `desktop/native/Host.swift:520` — `deliverReceiptError` (Fehler aus dem Gerät)
- `ios/Sources/CashCountiOS/WebHostViewController.swift:170` — `meldeBestaende()` (Zahl der wartenden Belege)

Genau deshalb funktioniert der Dateidialog (er nutzt `settle()` → `__settle` → Aufruf-Ausdruck) und der iPhone-Weg nicht.

### 2.2 Der Desktop hört am falschen Ort

Die native Seite löst das Ereignis auf `window` aus (`desktop/native/BridgeBootstrap.swift:38`):
`window.dispatchEvent(new CustomEvent('cashcount:' + name, { detail }))`.
Die Desktop-Oberfläche hängt den Hörer an `document`: `desktop/ui/main.mjs:138` ruft `bindNativeEvents(root)` mit `root = document`.

Im DOM erreicht ein auf `window` abgesetztes Ereignis einen `document`-Hörer nicht. Sonde: `document.addEventListener('probe')` plus `window.dispatchEvent(new CustomEvent('probe'))` → Treffer `["window"]`, also **nur** der window-Hörer.

Die PWA im iPhone hört richtig: `src/js/app.js:1315` (`window.addEventListener('cashcount:receiptPending', …)`).

Auch dieser Fehler wäre allein schon tödlich: Selbst wenn das Ereignis ausgelöst würde, käme es beim Desktop nicht an. Beide Fehler müssen behoben werden.

### 2.3 Die Diagnose-Spur war blind

`NSLog` der App erscheint **nicht** im Unified Log: Die Sonde schrieb `NSLog("PROBE_MARKER …")` — im Log steht dazu nichts (nur der eigene `log show`-Aufruf). Dasselbe gilt für die Diagnose-Build mit `NSLog("DIAG Beleg: …")` in `deliverReceipt`: Das Fehlen der Zeile war **kein** Beweis gegen den Aufruf. Der Diagnose-Build ist inzwischen zurückgebaut (Abschnitt 5).

## 3. Der Fixplan (noch nicht umgesetzt)

1. **Ein Argument statt zwei.** `BridgeBootstrap.swift:38` auf einen Aufruf-Ausdruck mit **einem** Objekt umstellen, damit die Reihenfolge der Dictionary-Werte keine Rolle spielt:
   ```js
   emit(payload) { const name = payload?.name; const detail = payload?.detail;
                   window.dispatchEvent(new CustomEvent('cashcount:' + name, { detail })); }
   ```
   Mac: `callAsyncJavaScript("window.cashCountNativeEvents.emit(payload)", arguments: ["payload": ["name": "receipt", "detail": payload]], in: nil, in: .page)`
   iOS: ebenso in `meldeBestaende()` mit `"name": "receiptPending"`.
   Grund: die Werte eines Swift-Wörterbuchs haben keine garantierte Reihenfolge — heute kommen sie zwar in der Reihenfolge der Parameter an, darauf ist aber kein Verlass.
2. **Der Hörer auf `window`.** `desktop/ui/main.mjs:138`: `bindNativeEvents(root)` → `bindNativeEvents()` (Hörer auf `globalThis`, also dort, wo das Ereignis ausgelöst wird). Besser: in `desktop/ui/native-events.mjs` den Hörer grundsätzlich auf `globalThis` setzen und `target` nur noch als Ausweichwahl behandeln.
3. **Vertrag nachziehen.** `desktop/native/BRIDGE.md:28` beschreibt noch `emit(name, detail)` — nach dem Umbau anpassen. Ebenso der Kommentar in `desktop/ui/native-events.mjs:2`.
4. **Diagnose wieder sichtbar machen.** Statt `NSLog` eine Datei: `~/Library/Application Support/de.sws.cashcount.budget/beleg.log` (an die Ereignisse anhängen, eine Zeile je Beleg: Empfang, Auswertung, Zustellung). Erst damit ist der nächste Gerätetest wieder aussagekräftig.
5. **Nebenbefund prüfen:** `__settle` läuft heute, weil der Rumpf ein Aufruf-Ausdruck ist. Die Parameterreihenfolge ist trotzdem nicht garantiert; nach dem Umbau von `emit` sollte `__settle` auf dieselbe Art auf ein Objekt umgestellt werden (dann `desktop/ui/native-bridge.mjs` mitlesen lassen).

## 4. Die Testlücke

Die Desktop-Tests (723, alle grün) und die Kit-Tests (58, alle grün) merken diese Fehler nicht:

- `desktop/tests/native-events.test.mjs` ruft `emitNativeEvent` direkt auf — ohne DOM, ohne Ereignisweg.
- Das Test-DOM bildet die Ausbreitungsregeln des Browsers nicht ab: ein in `document` registrierter Hörer wird dort auch von einem `window`-Ereignis erreicht, im echten WebKit nicht.

Für die nächste Runde: einen Test ergänzen, der die Kette `BridgeBootstrap → Ereignis → Handler` abbildet — entweder mit `jsdom` (im Projekt ist keine DOM-Bibliothek vorhanden) oder mit einem eigenen DOM, das die Ausbreitungsregeln des W3C nachbildet. Zusätzlich wäre ein Test sinnvoll, der den Bridge-Text als Datei gemeinsam nutzt, damit Mac und iPhone nicht auseinanderlaufen.

## 5. Stand der Zweige und der Commits

```
account-prep   7ddecd9 + dieses Protokoll        (aktiv)
receipt-scan  dito                              (Fast-forward)
master        dito als Cherry-pick              88 Commits vor origin/master, nichts gepusht
revolut-import 3a0fcc7                          abgeschlossen
```

Ungepusht bleibt alles. Fremde Änderung `.gitignore` (Parallel-Sitzung) wurde nicht angefasst. Die Diagnose-Spur in `desktop/native/Host.swift` ist mit diesem Protokoll zurückgebaut; der Arbeitsbaum enthält danach nur noch die fremde `.gitignore`-Änderung.

Nach dem Fix: denselben Weg über alle drei Zweige gehen — committen auf `account-prep`, `receipt-scan` per Fast-forward nachziehen, `master` per Cherry-pick.

## 6. Offene Entscheidungen (Nutzer)

1. **Belege buchen?** Die acht echten, ausgewerteten Belege aus dem Gerätetest sind noch nicht gebucht. Buchung nur nach ausdrücklicher Bestätigung (Menge, Kategorie, Datum je Beleg prüfen).
2. **Apple-Entwicklerkonto kaufen** (99 USD/Jahr). Blockiert den Cloud-Hauptweg (E15) und damit Teil E der Konto-Vorbereitung. Offen ist die Organisationsform (Einzelperson oder Organisation). Das 7-Tage-Profil läuft am **19.12.2026** ab — danach muss die iOS-App neu installiert werden.
3. **Aufräumen:** die zwei Kopien in `~/Desktop/CashCount-Belege/` löschen (nur mit Zustimmung).

## 7. Wiederkunft: der Ablauf

```bash
cd /Users/SWS/DEVELOP/CashCount && git status --short --branch && git --no-pager log --oneline -6
cd /Users/SWS/DEVELOP/CashCount/desktop && npm test          # 723 Tests
cd /Users/SWS/DEVELOP/CashCount/desktop && ./scripts/verify-release.sh   # STATUS=PASS
cd /Users/SWS/DEVELOP/CashCount/desktop/native/CashCountKit && swift test # 58 Tests
cd /Users/SWS/DEVELOP/CashCount/ios && CASHCOUNT_DEVELOPMENT_TEAM=LWN26GD4AC ./scripts/build-ios.sh --device 00008120-0006583011F0201E
cd /Users/SWS/DEVELOP/CashCount && ./scripts/dashboard-update.sh   # Mac-App bauen + installieren
```

Gerätetest nach dem Fix: PIN `502930`, Gerät `00008120-0006583011F0201E` (iPhone 14 Pro Max), App `de.sws.cashcount.ios`. Ablauf: Beleg auf dem iPhone aufnehmen und senden → Bereich „Belege" auf dem Mac öffnen → der Entwurf muss Laden, Summe und Positionen zeigen.

Beobachten auf der Mac-Seite:

```bash
log show --start "2026-12-12 19:00:00" --predicate 'process == "CashCountBudget"' --style compact \
  | grep -E "received response, status"
ls -lt "$HOME/Library/Application Support/de.sws.cashcount.budget/receipts/" | head -4
```

## Anhang: die Sonde

Die Sonde bildet die Umgebung der App nach (User-Script, eigener HTTP-Ursprung, `callAsyncJavaScript`) und schreibt ihr Ergebnis nach `/tmp/domprobe.out`. Sie lässt sich jederzeit wiederholen:

```swift
import AppKit
import WebKit

final class Probe: NSObject, WKNavigationDelegate {
    let webView: WKWebView
    var schritte: [String] = []
    override init() {
        let controller = WKUserContentController()
        let konfig = WKWebViewConfiguration()
        konfig.userContentController = controller
        konfig.websiteDataStore = .nonPersistent()
        konfig.defaultWebpagePreferences.allowsContentJavaScript = true
        controller.addUserScript(WKUserScript(source: "window.markeAusSkript = 'skript-lief';",
                                              injectionTime: .atDocumentStart, forMainFrameOnly: true))
        webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 500, height: 400), configuration: konfig)
        super.init()
    }
    func start() {
        webView.navigationDelegate = self
        webView.load(URLRequest(url: URL(string: "http://127.0.0.1:8767/probe.html")!))
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.callAsyncJavaScript("window.empfaenger",
                                    arguments: ["name": "receipt", "detail": ["store": "Lidl"]],
                                    in: nil, in: .page) { res in
            print(res)
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let probe = Probe()
let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 500, height: 400),
                      styleMask: [.titled, .closable], backing: .buffered, defer: false)
window.contentView = probe.webView
window.makeKeyAndOrderFront(nil)
NSApp.activate(ignoringOtherApps: true)
probe.start()
app.run()
```

Der Ertrag der Sonde ist die Tabelle in Abschnitt 2.1 — ohne sie wäre der Fehler „der Aufruf erreicht die Seite nicht" von „die Seite hört am falschen Ort" nicht zu trennen gewesen.
