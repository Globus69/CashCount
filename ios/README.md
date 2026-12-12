# CashCount — native iOS-Hülle (Paket R8a–R8g)

Die Hülle für das iPhone. Sie liefert die **PWA aus `src/`** in einer WebView aus —
also dieselbe Oberfläche, die auch auf GitHub Pages läuft — und stellt sie über
einen eigenen Server auf 127.0.0.1 bereit. Die **Belegauswertung bleibt am Mac**.

Über der PWA liegt eine native Leiste: sie startet den Scan mit der Dokumentenkamera
von VisionKit (R8b), zeigt, wie viele Belege auf die Übertragung warten, und öffnet
das Menü mit dem PIN und der Live-Version (R8f). Die PWA selbst hat ebenfalls einen
Knopf „Beleg scannen“: er ruft über die Brücke die native Kamera (R8g).

## Stand

- **R8a — Gerüst:** Xcode-Target, Bridge-Vertrag, lokaler Server, Web-Oberfläche.
  Die Brücke beantwortet bisher nur `loadState` und `loadAccountConfig` (leerer
  Bestand); jeder weitere Aufruf wird abgelehnt.
- **R8b — Scan:** Kamerafreigabe, die Dokumentenkamera von VisionKit, die
  Qualitätsbeurteilung, die Bestätigung durch den Nutzer und die Aufbereitung
  (JPEG, höchstens 1600 px) — danach liegt der Beleg lokal in der App und wird
  gezählt.
- **R8c — Übertragung:** Die Leiste schickt die wartenden Belege über das Netz-Framework
  (Bonjour) an den Mac — ohne Cloud, ohne Konto, nur im lokalen Netz, verschlüsselt.
  Der Mac legt sie ab, wertet sie aus und zeigt den Prüfbildschirm. Gelöscht wird
  ein Beleg auf dem iPhone erst, wenn der Mac ihn bestätigt hat.
- **R8f — Kopplung:** Statt des langen Codes ein **sechsstelliger PIN**. Der Mac zeigt ihn
  im Bereich „Belege“, das iPhone trägt ihn einmal ein und merkt ihn. Der PIN wandert in
  die Ableitung des Sitzungsschlüssels: ohne den richtigen PIN kommt keine Sitzung zustande.
- **R8g — PWA in der App:** Die App liefert `src/` statt der Desktop-Oberfläche aus. Der
  lokale Server hört auf einem **festen Port** (54322) — nur bei gleichem Ursprung findet
  die WebView ihren IndexedDB-Bestand wieder. Der Webdatenspeicher bleibt bestehen, der
  Service Worker wird in der App nicht registriert. Die PWA bekommt den Knopf „Beleg
  scannen“ (Brücke zur nativen Kamera) und zeigt den Übertragungsstand.

Noch offen: die Datenhaltung des iPhone-Bestands außerhalb von IndexedDB, ein App-Icon
und die Übertragung in die Cloud (CloudKit, braucht ein bezahltes Apple-Entwicklerkonto —
siehe `docs/account/KONTO-NACHSTE-SCHRITTE.md`).

## Bauen

    cd ios
    ./scripts/build-ios.sh          # erzeugt das Projekt und baut für den Simulator
    ./scripts/build-ios.sh --run    # zusätzlich: installieren und starten
    ./scripts/build-ios.sh --test   # zusätzlich: die Tests im Simulator ausführen

Für ein echtes iPhone (mit Signatur):

    CASHCOUNT_DEVELOPMENT_TEAM=<Team-ID> ./scripts/build-ios.sh --device <UDID>

Die Team-ID kommt aus der Umgebung und steht nie im Repository.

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
- `NSLocalNetworkUsageDescription` und `NSBonjourServices` (`_cc-receipts._tcp`)
  stehen ebenfalls dort — die Suche nach dem Mac läuft über Bonjour. Auf einem
  echten Gerät fragt das System beim ersten Verbindungsversuch um die Freigabe des
  lokalen Netzes; die Frage muss einmal bestätigt werden.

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

## Die Übertragung an den Mac

Die Übertragung läuft über das Netz-Framework: der Mac hört (`NWListener`) und meldet sich als
Bonjour-Dienst `_cc-receipts._tcp` an, das iPhone sucht (`NWBrowser`) und verbindet sich
(`NWConnection`). Die Sitzung ist verschlüsselt — beide Seiten tauschen einen vorläufigen
Schlüssel aus (X25519), danach ist jeder Rahmen mit ChaCha20-Poly1305 verschlüsselt. Im WLAN
ist damit kein Beleg mitlesbar.

1. Die Leiste zeigt den Stand: „Suche den Mac …“, dann „Mac verbunden“.
2. Sobald der Mac da ist, gehen die wartenden Belege von selbst raus. Ein frisch
   aufgenommener Beleg geht sofort raus, wenn der Mac bereit ist. Von Hand geht
   das über den Knopf „Senden“ — er zählt die wartenden Belege mit.
3. Der Mac legt jeden Beleg ab, wertet ihn aus und zeigt ihn im Prüfbildschirm.
4. Erst wenn der Mac den Beleg bestätigt hat, löscht das iPhone seine Kopie.
   Vorher liegt der Beleg auf beiden Geräten — geht die Verbindung verloren, geht
   nichts verloren.

Die Übertragung braucht beide Apps im Vordergrund und dasselbe Netz. Sie läuft
ohne Konto, ohne Cloud und ohne Internet.

## Der PIN: die Kopplung zum Mac

Findet das iPhone den Mac nicht (getrennte Netze, gesperrte Multicasts), hilft der **PIN**:
Der Mac zeigt ihn im Bereich „Belege“ — sechs Ziffern, etwa `471823`.

1. Auf dem iPhone das Kettensymbol in der Leiste antippen (zwischen Status und „Senden“)
   — es öffnet das Menü mit „PIN eingeben oder ändern“ und „Live-Version öffnen“.
2. Den PIN eintragen und „Verbinden“ wählen.
3. Der PIN bleibt gemerkt — nach dem Start ist nichts mehr einzutippen. Ohne PIN geht
   nichts raus: der Mac nimmt nur Belege von einem Gerät an, das den PIN kennt.

Der PIN ist das zweite Paar der Sitzung: er wandert in die Ableitung des
Sitzungsschlüssels. Stimmt er nicht, schlägt die erste Nachricht fehl („Der PIN passt nicht
zu diesem Mac.“).

## Aufbau

| Datei | Aufgabe |
| --- | --- |
| `project.yml` | XcodeGen-Spezifikation: Target, Bausteine, Paket-Abhängigkeit |
| `Sources/CashCountiOS/AppDelegate.swift` | Einstieg der App |
| `Sources/CashCountiOS/SceneDelegate.swift` | Szene und Fenster |
| `Sources/CashCountiOS/WebHostViewController.swift` | lokaler Server, WebView, native Leiste |
| `Sources/CashCountiOS/IOSBridge.swift` | die Brücke — derselbe Vertrag wie auf dem Mac; `receipt.scan` und `receipt.status` |
| `Sources/CashCountiOS/ReceiptScanner.swift` | der Ablauf: Freigabe, VisionKit, Bestätigung, Aufbereitung |
| `Sources/CashCountiOS/ScanQuality.swift` | die Beurteilung des Bildes |
| `Sources/CashCountiOS/PendingReceipts.swift` | die Ablage der aufbereiteten Belege |
| `Sources/CashCountiOS/ScanBarView.swift` | die native Leiste |
| `Sources/CashCountiOS/ScanConfirmationViewController.swift` | die Bestätigung |
| `Sources/CashCountiOS/TransferController.swift` | der Weg zum Mac: senden, Bestätigung abwarten |

Aus `desktop/native` kommen vier Dateien unverändert dazu: `NativeError.swift`,
`BridgeBootstrap.swift`, `BridgeValidation.swift`, `LocalHTTPServer.swift`. Die
Web-Oberfläche kommt aus `desktop/` (`index.html`, `ui/`, `core/`, `config.mjs`).
Das Swift-Paket `CashCountKit` ist als Paket-Abhängigkeit eingebunden — die
Bildaufbereitung (JPEG, 1600 px) kommt von dort, dieselbe wie auf dem Mac, und
seit R8c auch das Protokoll der Übertragung (Nachrichten, Zustand, Sender,
Empfänger).

## Tests

`./scripts/build-ios.sh --test` führt die Tests im Simulator aus:

- **10 Unit-Tests** (`Tests/CashCountiOSTests`): die Beurteilung des Bildes (hell,
  dunkel, zu klein) und die Ablage (Name, Zählen, Ablehnung ungültiger Namen),
  dazu die 1600-Pixel-Regel der Aufbereitung und — seit R8c — das Auslesen und
  Löschen der wartenden Belege.
- **1 UI-Test** (`Tests/CashCountiOSUITests`): die Leiste erscheint, der Auslöser
  ist erreichbar, der Weg zum Mac ist sichtbar, und ein Tippen führt zum
  Kamera-Dialog, ohne dass die App abstürzt.

Der Ablauf der Übertragung selbst ist im `CashCountKit` geprüft (6 Tests: der
Sender löscht erst nach der Bestätigung, der Empfänger legt ab und bestätigt,
und bestätigt nicht, wenn die Ablage scheitert).

**Am Gerät zu prüfen:** die Aufnahme selbst (Kamera, Randerkennung,
Perspektivkorrektur, die Qualitätsaufforderung des Systems) und der Weg von der
Bestätigung bis zum abgelegten Beleg — im Simulator gibt es keine Kamera.

## Offen

- Die Oberfläche ist die Desktop-Oberfläche. Auf dem iPhone ist sie bedienbar, aber
  nicht optimiert (lange Zeilen laufen über den Rand).
- Kein App-Icon (`Assets.xcassets`) — für die Installation auf dem Gerät nötig.
- Datenhaltung auf dem iPhone (der Mac kennt die Daten, das iPhone noch nicht) —
  das gehört zur Cloud-Stufe (R8d).
- Die Übertragung in die Cloud (CloudKit) — R8d, braucht ein bezahltes
  Apple-Entwicklerkonto.
- Multipeer Connectivity ist in macOS/iOS 27 als veraltet markiert („Use Network
  Framework instead“). Deshalb läuft die Übertragung über das Netz-Framework (E11).
- Am Gerät zu prüfen: die Freigabe des lokalen Netzes (das System fragt sie beim
  ersten Verbindungsversuch) und die Übertragung über echtes WLAN.
