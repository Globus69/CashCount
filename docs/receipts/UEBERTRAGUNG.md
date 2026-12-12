# Konzept — Beleg vom iPhone in die Mac-App (ohne Umweg über Dateien)

Stand: 12.12.2026 · Branch `account-prep` · Teil der Iteration „Belegerfassung per Kamera“

## Ziel

Ein Beleg wird **mit dem Smartphone aufgenommen** und **ohne Umweg über Dateien, Fotos oder die Zwischenablage** in der Mac-App sichtbar — entweder direkt (die Mac-App nimmt mit der iPhone-Kamera auf) oder automatisch (das iPhone sendet, die Mac-App holt). Kein Auswählen, kein Kopieren, kein Finder.

## Ausgangslage: was schon da ist — und wo es hakt

| Baustein | Zustand |
| --- | --- |
| Continuity Camera über die Zwischenablage | `ReceiptWebView.validRequestor` (`desktop/native/Receipts.swift:174`) ist vorhanden, `takeReceiptFromPasteboard` (`desktop/native/Host.swift:376`) liest `NSPasteboard.general`. **Aber:** AppKit startet die Continuity-Camera-Oberfläche nur über seinen eigenen Menüpunkt, und unsere Hülle hat **kein Standard-Edit-Menü** (`desktop/native/Host.swift:353`) — der Punkt existiert also gar nicht. Unser eigener Menüpunkt findet nur ein Bild, das schon in der Zwischenablage liegt (also: aus Fotos kopiert). Genau das ist der Umweg, der wegfallen soll. |
| iPhone als Kameraquelle der Mac-App | Nicht gebaut. Braucht `NSCameraUsageDescription` (fehlt in der erzeugten Info.plist, `desktop/scripts/build-mac.sh:124`) und eine Aufnahme-Oberfläche in Swift. |
| Push vom iPhone (Webseite, Shortcut, App) | Nicht gebaut. Der lokale Server lauscht nur auf `127.0.0.1` (`desktop/native/LocalHTTPServer.swift:15`) und kennt ausschließlich `GET` mit Pfad-Allowlist (`…/LocalHTTPServer.swift:55`) — vom Telefon ist er nicht erreichbar und kann nichts annehmen. |
| Native iOS-Hülle (AP 3) | Nicht gebaut. Im Repo gibt es nur die PWA (`src/`). |
| Auswertung, Prüfbildschirm, Buchen | Fertig und erprobt (siehe `docs/receipts/DATENMODELL.md`). |

## Die Wege

### W1 — Continuity Camera als Menüpunkt (der kleinste Weg)

**Wie:** Die Hülle bekommt ein Standard-Edit-Menü (mit den üblichen Pasteboard-Einträgen). AppKit ergänzt darin automatisch den Punkt „Continuity Camera“. Klick darauf → die Kamera-Oberfläche öffnet sich **auf dem iPhone** → Auslösen → das Bild liegt in der Zwischenablage des Macs → unser Handler nimmt es (das ist heute schon implementiert) → Ablage, Auswertung, Entwurf.

- **Umweg:** keiner — keine Datei, kein Foto, keine Kopie.
- **Voraussetzungen:** iPhone entsperrt und in der Nähe, gleicher Apple-Account, Bluetooth + WLAN; macOS 13+/iOS 16+.
- **Aufwand:** klein (Menü, Handler anpassen).
- **Grenze:** Der Auslöser sitzt am Mac; die Aufnahme passiert auf dem iPhone, das Bild läuft über die Zwischenablage des Macs.

### W2 — Das iPhone als Kameraquelle der Mac-App (der direkte Weg)

**Wie:** Apple dokumentiert für Apps, die die iPhone-Kamera nutzen wollen, die `AVCaptureDevice`-Variante:

```swift
AVCaptureDevice.DiscoverySession(deviceTypes: [.builtInWideAngleCamera, .externalUnknown],
                                 mediaType: .video, position: .unspecified)
```

Das iPhone erscheint darin als externes Aufnahmegerät. Die Mac-App bekommt eine eigene Aufnahme-Oberfläche (Live-Vorschau + Auslöser), `AVCapturePhotoOutput` liefert das Foto **direkt in die App** → `ReceiptService` → Auswertung → Entwurf.

- **Umweg:** keiner — nicht einmal die Zwischenablage.
- **Voraussetzungen:** macOS 13+/iOS 16+ (hier macOS 27 / Xcode 27.2), Kamera-Freigabe des Systems (`NSCameraUsageDescription` + TCC-Abfrage), iPhone entsperrt und in der Nähe. Der Mindestsystemstand der App (`LSMinimumSystemVersion` 12.0) müsste auf 13.0.
- **Aufwand:** mittel — ein Aufnahmefenster in Swift, danach ist der Weg einenative Kernfunktion.
- **Vorteil:** Das ist der Ablauf, den man erwartet: Beleg mit dem iPhone anvisieren, im Mac-Fenster das Live-Bild sehen, auslösen, die Auswertung startet von selbst.

### W3 — Push vom iPhone per Webseite (ohne App, im lokalen Netz)

**Wie:** Die Mac-App stellt eine kleine Seite im lokalen Netz bereit (eigener Port, Sitzungstoken, im Menü als QR/Link). Auf dem iPhone öffnet der Link ein Feld mit `capture="environment"` — das öffnet **direkt die Kamera**, nicht die Fotomediathek. Das Foto geht per POST an die Mac-App → Ablage → Auswertung → Entwurf.

- **Umweg:** keiner auf dem Telefon; die Mediathek wird nicht geöffnet.
- **Voraussetzungen:** beide im selben WLAN; der lokale Server müsste auf das LAN lauschen und einen Upload-Weg kennen (heute nur `GET`); Token und Bildprüfung sind Pflicht, sonst kann jeder im WLAN Belege einspielen.
- **Aufwand:** mittel (Server: POST-Route, Token, LAN-Bindung; Seite: klein).
- **Vorteil:** braucht keine native App, funktioniert von jedem Gerät und ist die Basis für die Cloud-Variante (derselbe Upload, nur an einen HTTPS-Endpunkt).

### W4 — Push in die Cloud (iCloud Drive + Shortcut)

**Wie:** Ein iOS-Shortcut „Beleg“: Foto aufnehmen → in einen iCloud-Drive-Ordner legen (oder per „Upload to Webhook“ senden). Die Mac-App beobachtet den Ordner und verarbeitet neue Dateien automatisch.

- **Umweg:** formal ein Bild in der Apple-Cloud, aber ohne Bedienung: nichts öffnen, nichts auswählen, nichts im Finder suchen.
- **Voraussetzungen:** iCloud Drive auf dem Mac, die Shortcuts-App auf dem iPhone (keine eigene App nötig).
- **Aufwand:** klein auf der Mac-Seite (Ordnerüberwachung + vorhandene Bildverarbeitung).
- **Datenschutz:** Das Bild verlässt das Gerät — das bricht die heutige Entscheidung E3 („Der Bildinhalt reist nie mit den Daten“, `docs/receipts/ENTSCHEIDUNGEN.md`) und braucht eine ausdrückliche Entscheidung.

### W5 — Push aus der nativen iOS-Hülle (AP 3)

**Wie:** Die geplante iOS-Hülle (WKWebView + CashCountKit) nimmt auf und sendet an den Mac: lokal über **Multipeer Connectivity** (direkt, ohne Cloud) oder in die Cloud (CloudKit). Die Mac-App holt die Belege (Abfrage oder Push).

- **Umweg:** keiner.
- **Voraussetzungen:** die iOS-Hülle (geplant, Phase 1), Mutterschiff.
- **Aufwand:** hoch — die ganze Hülle. Sie ist ohnehin der nächste Strang; die Übertragung wäre nur ein Modul darin.

## Vergleich

| Weg | Umweg | Wo das Bild läuft | Braucht | Aufwand | Reife |
| --- | --- | --- | --- | --- | --- |
| W1 Continuity-Menü | keiner | iPhone → Zwischenablage des Macs | iPhone in der Nähe | klein | sofort machbar |
| W2 iPhone als Kameraquelle | keiner | iPhone → Mac-App (direkt) | iPhone in der Nähe, Kamera-Freigabe | mittel | Apple-dokumentiert |
| W3 Webseite im LAN | keiner | iPhone → Mac (LAN) | gleiches WLAN, Token | mittel | ohne App möglich |
| W4 iCloud + Shortcut | keiner bedient | iPhone → iCloud → Mac | iCloud Drive, Shortcuts | klein | ohne App möglich |
| W5 iOS-Hülle | keiner | iPhone → Mac (Multipeer) oder CloudKit | die iOS-Hülle | hoch | geplant (AP 3) |

**Ist es möglich?** Ja — auf allen fünf Wegen, und die zwei wichtigsten (W1, W2) brauchen weder eine iOS-App noch eine Cloud und nichts außer einem iPhone in der Nähe. W3 und W4 ergänzen den Fall, dass der Mac nicht neben dem iPhone steht.

## Empfehlung

1. **W1 zuerst** (Kleinigkeit): Standard-Edit-Menü ergänzen, damit der echte Continuity-Camera-Punkt auftaucht. Danach ist der Zielablauf „Beleg mit dem iPhone aufnehmen, ohne Umweg“ bereits erfüllt — und W1 ist die Voraussetzung, um W2 sauber zu bauen (beide greifen auf dieselbe Bildübergabe zu).
2. **W2 als Kern**: die iPhone-Kamera als Aufnahmequelle der Mac-App mit Live-Vorschau. Das ist die Form, die ohne Kopier-Schritt auskommt und in der App sichtbar ist, was aufgenommen wird.
3. **W3 oder W4 erst, wenn der Mac nicht daneben steht**: W4 ist die Cloud-Variante ohne jede App-Entwicklung, W3 die Variante ohne Apple-Cloud. Beide setzen einen Upload-Weg voraus, den der lokale Server heute nicht hat.
4. **W5 später**, zusammen mit der iOS-Hülle (AP 3): Multipeer bringt die direkte Übertragung ohne Cloud, ist aber an die Hülle gebunden.

## Sicherheitsanforderungen für die Push-Wege

- Ein Sitzungstoken, an die Mac-Adresse gebunden; kein dauerhaft gültiger Schlüssel.
- Der lokale Server nimmt nur die Bild-Upload-Route an (POST), weiterhin mit Pfad-Allowlist, Größengrenze und Bildtyp-Prüfung; die Bridge-Nonce gilt auch für Uploads.
- Der Bildinhalt landet nur in der lokalen Ablage (`receipts/`) — nie im Ledger, nie im Sync, nie im Export (E3 bleibt).
- Beim Cloud-Weg (W4) ist zu entscheiden, ob der Bildinhalt das Gerät verlassen darf.

## Zu entscheiden

1. **Wie wird ausgelöst?** Auslöser am Mac (W1/W2) oder Push vom iPhone (W3/W4/W5)? Beides ist möglich; W1/W2 brauchen keine Cloud und keine App.
2. **Datenschutz:** Darf der Bildinhalt das Gerät verlassen (nur in die Apple-Cloud) — oder bleibt er zwingend lokal?
3. **Wie weit?** Nur der direkte Weg (W1+W2) oder zusätzlich der Weg über die Cloud (W3/W4)?
