# CashCount — native iOS-Hülle (Paket R8a + R8b)

Die Hülle für das iPhone. Sie hostet die Web-Oberfläche des CashCount-Desktops in
einer WebView und liefert sie über einen eigenen Server auf 127.0.0.1 aus — so wie
die Mac-Hülle. Über der Oberfläche liegt eine native Leiste: sie startet den Scan
mit der Dokumentenkamera von VisionKit (R8b) und zeigt, wie viele Belege auf die
Übertragung an den Mac warten (R8c).

## Stand

- **R8a — Gerüst:** Xcode-Target, Bridge-Vertrag, lokaler Server, Web-Oberfläche.
  Die Brücke beantwortet bisher nur `loadState` und `loadAccountConfig` (leerer
  Bestand); jeder weitere Aufruf wird abgelehnt.
- **R8b — Scan:** Kamerafreigabe, die Dokumentenkamera von VisionKit, die
  Qualitätsbeurteilung, die Bestätigung durch den Nutzer und die Aufbereitung
  (JPEG, höchstens 1600 px) — danach liegt der Beleg lokal in der App und wird
  gezählt.

Noch offen: die **Übertragung** an den Mac (R8c), die Datenhaltung auf dem iPhone
(der Mac kennt die Daten, das iPhone noch nicht) und ein App-Icon.

## Bauen

    cd ios
    ./scripts/build-ios.sh          # erzeugt das Projekt und baut für den Simulator
    ./scripts/build-ios.sh --run    # zusätzlich: installieren und starten
    ./scripts/build-ios.sh --test   # zusätzlich: die Tests im Simulator ausführen

Voraussetzungen: Xcode (die Command Line Tools genügen für den Simulator-Build) und
XcodeGen (`brew install xcodegen`).

## Konfiguration

- `config/Signing.xcconfig` bindet die zentrale Konfiguration des Arbeitsbereichs ein.
- `config/AppIdentifiers.xcconfig` wird erzeugt von
  `_shared/scripts/account/generate-app-identifiers.sh --slug cashcount --suffix ios`
  und trägt die Bundle-ID `de.sws.cashcount.ios`.
- Die Team-ID steht in `_shared/config/Signing.local.xcconfig` (gitignoriert). Ohne
  Team-ID baut der Simulator-Build; für ein Gerät wird sie gebraucht.
- `NSCameraUsageDescription` steht in `Sources/CashCountiOS/Info.plist` — ohne diesen
  Text bricht die Dokumentenkamera ab.

## Der Scan-Ablauf

1. Die Leiste unten startet den Scan.
2. Die App fragt die Kamerafreigabe ab. Ist sie verweigert, gibt es einen Hinweis
   mit dem Sprung in die Einstellungen.
3. `VNDocumentCameraViewController` (VisionKit) öffnet die Dokumentenkamera: sie
   erkennt die Kanten, korrigiert die Perspektive und **beurteilt die Aufnahme
   selbst** — Unschärfe, Reflexionen und Schatten führen zu einer Aufforderung,
   das Blatt erneut aufzunehmen.
4. Danach prüft die App zusätzlich, was das System nicht beurteilt: ein zu dunkles
   Bild (mittlere Helligkeit) und ein zu kleines Bild (unter 600 Pixel an der
   kurzen Kante) werden abgewiesen.
5. Der Nutzer bestätigt die Aufnahme — erst dann wird das Bild aufbereitet (JPEG,
   1600 px) und lokal abgelegt (`Application Support/CashCount/receipts/`).
6. Die Leiste zählt die Belege, die auf die Übertragung warten.

## Aufbau

| Datei | Aufgabe |
| --- | --- |
| `project.yml` | XcodeGen-Spezifikation: Target, Bausteine, Paket-Abhängigkeit |
| `Sources/CashCountiOS/AppDelegate.swift` | Einstieg der App |
| `Sources/CashCountiOS/SceneDelegate.swift` | Szene und Fenster |
| `Sources/CashCountiOS/WebHostViewController.swift` | lokaler Server, WebView, native Leiste |
| `Sources/CashCountiOS/IOSBridge.swift` | die Brücke — derselbe Vertrag wie auf dem Mac |
| `Sources/CashCountiOS/ReceiptScanner.swift` | der Ablauf: Freigabe, VisionKit, Bestätigung, Aufbereitung |
| `Sources/CashCountiOS/ScanQuality.swift` | die Beurteilung des Bildes |
| `Sources/CashCountiOS/PendingReceipts.swift` | die Ablage der aufbereiteten Belege |
| `Sources/CashCountiOS/ScanBarView.swift` | die native Leiste |
| `Sources/CashCountiOS/ScanConfirmationViewController.swift` | die Bestätigung |

Aus `desktop/native` kommen vier Dateien unverändert dazu: `NativeError.swift`,
`BridgeBootstrap.swift`, `BridgeValidation.swift`, `LocalHTTPServer.swift`. Die
Web-Oberfläche kommt aus `desktop/` (`index.html`, `ui/`, `core/`, `config.mjs`).
Das Swift-Paket `CashCountKit` ist als Paket-Abhängigkeit eingebunden — die
Bildaufbereitung (JPEG, 1600 px) kommt von dort, dieselbe wie auf dem Mac.

## Tests

`./scripts/build-ios.sh --test` führt die Tests im Simulator aus:

- **8 Unit-Tests** (`Tests/CashCountiOSTests`): die Beurteilung des Bildes (hell,
  dunkel, zu klein) und die Ablage (Name, Zählen, Ablehnung ungültiger Namen),
  dazu die 1600-Pixel-Regel der Aufbereitung.
- **1 UI-Test** (`Tests/CashCountiOSUITests`): die Leiste erscheint, der Auslöser
  ist erreichbar, und ein Tippen führt zum Kamera-Dialog, ohne dass die App
  abstürzt.

**Am Gerät zu prüfen:** die Aufnahme selbst (Kamera, Randerkennung,
Perspektivkorrektur, die Qualitätsaufforderung des Systems) und der Weg von der
Bestätigung bis zum abgelegten Beleg — im Simulator gibt es keine Kamera.

## Offen

- Die Oberfläche ist die Desktop-Oberfläche. Auf dem iPhone ist sie bedienbar, aber
  nicht optimiert (lange Zeilen laufen über den Rand). Das gehört zu R8b.
- Kein App-Icon (`Assets.xcassets`) — für die Installation auf dem Gerät nötig.
- Datenhaltung auf dem iPhone (der Mac kennt die Daten, das iPhone noch nicht) — R8c.
- Die Übertragung an den Mac (lokal über Multipeer, in die Cloud über CloudKit) —
  R8c.
