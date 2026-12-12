# CashCount — native iOS-Hülle (Paket R8a)

Die Hülle für das iPhone. Sie hostet die Web-Oberfläche des CashCount-Desktops in
 einer WebView und liefert sie über einen eigenen Server auf 127.0.0.1 aus — so wie
die Mac-Hülle. Kamera (R8b) und Übertragung an den Mac (R8c) folgen als weitere
Pakete.

## Stand

R8a ist das **Gerüst**: Xcode-Target, Bridge-Vertrag, lokaler Server, Web-Oberfläche.
Die Brücke beantwortet bisher nur `loadState` und `loadAccountConfig` (leerer
Bestand); jeder weitere Aufruf wird abgelehnt. Es gibt noch keine Datenhaltung auf
dem iPhone, keine Kamera und keine Übertragung.

## Bauen

    cd ios
    ./scripts/build-ios.sh          # erzeugt das Projekt und baut für den Simulator
    ./scripts/build-ios.sh --run    # zusätzlich: installieren und starten

Voraussetzungen: Xcode (die Command Line Tools genügen für den Simulator-Build) und
XcodeGen (`brew install xcodegen`).

## Konfiguration

- `config/Signing.xcconfig` bindet die zentrale Konfiguration des Arbeitsbereichs ein.
- `config/AppIdentifiers.xcconfig` wird erzeugt von
  `_shared/scripts/account/generate-app-identifiers.sh --slug cashcount --suffix ios`
  und trägt die Bundle-ID `de.sws.cashcount.ios`.
- Die Team-ID steht in `_shared/config/Signing.local.xcconfig` (gitignoriert). Ohne
  Team-ID baut der Simulator-Build; für ein Gerät wird sie gebraucht.

## Aufbau

| Datei | Aufgabe |
| --- | --- |
| `project.yml` | XcodeGen-Spezifikation: Target, Bausteine, Paket-Abhängigkeit |
| `Sources/CashCountiOS/AppDelegate.swift` | Einstieg der App |
| `Sources/CashCountiOS/SceneDelegate.swift` | Szene und Fenster |
| `Sources/CashCountiOS/WebHostViewController.swift` | lokaler Server, WebView, nur lokale Ziele |
| `Sources/CashCountiOS/IOSBridge.swift` | die Brücke — derselbe Vertrag wie auf dem Mac |

Aus `desktop/native` kommen vier Dateien unverändert dazu: `NativeError.swift`,
`BridgeBootstrap.swift`, `BridgeValidation.swift`, `LocalHTTPServer.swift`. Die
Web-Oberfläche kommt aus `desktop/` (`index.html`, `ui/`, `core/`, `config.mjs`).
Das Swift-Paket `CashCountKit` ist als Paket-Abhängigkeit eingebunden und damit
schon jetzt für iOS gebaut.

## Offen

- Die Oberfläche ist die Desktop-Oberfläche. Auf dem iPhone ist sie bedienbar, aber
  nicht optimiert (lange Zeilen laufen über den Rand). Das gehört zu R8b.
- Die Kamera-Freigabe (`NSCameraUsageDescription`) fehlt und kommt mit R8b.
- Kein App-Icon (`Assets.xcassets`) — für die Installation auf dem Gerät nötig.
- Datenhaltung auf dem iPhone (der Mac kennt die Daten, das iPhone noch nicht) — R8c.
