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

**Wie:** Die geplante iOS-Hülle (WKWebView + CashCountKit) nimmt auf und sendet an den Mac: lokal über das **Netz-Framework** (direkt, ohne Cloud) oder in die Cloud (CloudKit). Die Mac-App holt die Belege (Abfrage oder Push).

- **Umweg:** keiner.
- **Entschieden (E9):** W5 wird in zwei Stufen gebaut — **W5a** lokal über das Netz-Framework
  (ohne Cloud, ohne iCloud-Entitlements, ohne bezahltes Konto) und **W5b** über CloudKit (private
  iCloud-Datenbank; setzt ein **bezahltes** Apple-Entwicklerkonto voraus). Begründung und
  Voraussetzungen: `docs/receipts/MACHBARKEIT-W5.md`.
- **Umgesetzt (12.12.2026, E10):** W5a steht — der Mac meldet sich als Bonjour-Dienst
  (`_cc-receipts._tcp`) an, das iPhone sucht ihn und verbindet sich, der Mac legt ab und
  bestätigt, und das iPhone löscht seine Kopie erst nach der Bestätigung. End-to-End im
  Simulator geprüft.
- **Transport (E11):** als Transport dient das Netz-Framework (`NWListener`, `NWBrowser`,
  `NWConnection`) — Multipeer Connectivity ist in macOS/iOS 27 als veraltet markiert. Die
  Sitzung ist verschlüsselt (X25519 + ChaCha20-Poly1305).
- **Voraussetzungen:** die iOS-Hülle (steht, Phase 1), Mutterschiff; für W5b zusätzlich
  Developer-ID-Signatur mit iCloud-Container, Provisioning-Profil und Notarisierung (Teil E).
- **Aufwand:** hoch — die ganze Hülle. Sie ist ohnehin der nächste Strang; die Übertragung wäre nur ein Modul darin.


### W6 — PWA-Kamera direkt + Cloud-Upload (iPhone-first, kein Mac nötig)

**Status: dokumentierte Alternative, nicht entschieden.** W6 ist der einzige weitere Weg ohne
native App. Er wird hier festgehalten, weil er ohne Apple-Konto auskommt und die vorhandene
Sync-Infrastruktur nutzt — er ist aber **nicht** die Entscheidung E9.

**Wie:** Die PWA bekommt einen „Beleg scannen“-Button mit

```html
<input type="file" accept="image/*" capture="environment">
```

Das öffnet auf dem iPhone **direkt die Kamera** — keine Dateien-App, keine Fotos-App. Das aufgenommene Bild bleibt in der PWA (Blob/ArrayBuffer), wird auf max. 1600 px Langkante verkleinert (Canvas API) und als JPEG **per GitHub-Contents-API** in das private Sync-Repo `cashcount-daten` hochgeladen (Branch `main`, Pfad `receipts/<uuid>.jpg`). Die Mac-App beobachtet denselben Branch und verarbeitet neu eintreffende Dateien automatisch.

- **Umweg:** keiner — kein Fotos-Öffnen, kein Datei-Auswählen, kein Finder.
- **Wo läuft das Bild:** iPhone-Kamera → PWA → GitHub (`cashcount-daten`) → Mac-App.
- **Voraussetzungen:** Geräte-Sync muss eingerichtet sein (Repo `cashcount-daten`, Fine-grained-Token mit Contents Read/Write — heute schon vorhanden). GitHub-Contents-API codiert Binärdateien als Base64, was Safari vollständig unterstützt.
- **Aufwand:** klein bis mittel.
  - iPhone/PWA: Input-Element, Canvas-Resize, Base64-Encode, Contents-API-PUT (≈ 80 Zeilen JS, kein neues Modul — `sync.js` stellt die Infrastruktur bereit).
  - Mac: Polling des `receipts/`-Pfads im Repo, Download, vorhandene Bildverarbeitung.
- **Datenschutz:** Das Bild verlässt das iPhone — das bricht **E3** („Bildinhalt reist nie mit den Daten“). Erfordert eine eigene Entscheidung (E10); E9 erlaubt das nur für die private iCloud-Datenbank, nicht für ein Git-Repo.
- **Größe:** GitHub-Contents-API akzeptiert bis 100 MB; JPEG 1600 px Langkante ≈ 300–600 KB.
- **Vorteil:** keine native App, kein WLAN-Pairing, kein Shortcut, kein Apple-Konto.
- **Nachteil:** keine Dokumenterkennung, keine Perspektivkorrektur, keine Qualitätsbewertung (Browser-Kamera), und der Bildinhalt liegt in einem Dritten.


## Sicherheitsanforderungen für die Push-Wege

- Ein Sitzungstoken, an die Mac-Adresse gebunden; kein dauerhaft gültiger Schlüssel.
- Der lokale Server nimmt nur die Bild-Upload-Route an (POST), weiterhin mit Pfad-Allowlist, Größengrenze und Bildtyp-Prüfung; die Bridge-Nonce gilt auch für Uploads.
- Der Bildinhalt landet nur in der lokalen Ablage (`receipts/`) — nie im Ledger, nie im Sync, nie im Export (E3 bleibt).
- Auf dem Cloud-Weg (Stufe 2, W5b) verlässt der Bildinhalt das Gerät — das ist in E9 ausdrücklich entschieden (private iCloud-Datenbank, Löschung nach dem Buchen). Für W4 und W6 bleibt die Frage offen.

---

---

## Vergleich

| Weg | Umweg | Wo das Bild läuft | Braucht | Aufwand | Reife |
| --- | --- | --- | --- | --- | --- |
| W1 Continuity-Menü | keiner | iPhone → Zwischenablage des Macs | iPhone in der Nähe | klein | sofort machbar |
| W2 iPhone als Kameraquelle | keiner | iPhone → Mac-App (direkt) | iPhone in der Nähe, Kamera-Freigabe | mittel | Apple-dokumentiert |
| W3 Webseite im LAN | keiner | iPhone → Mac (LAN) | gleiches WLAN, Token | mittel | ohne App möglich |
| W4 iCloud + Shortcut | keiner bedient | iPhone → iCloud → Mac | iCloud Drive, Shortcuts | klein | ohne App möglich |
| **W5a Hülle + Netz-Framework** | keiner | iPhone → Mac (direkt, lokal) | die iOS-Hülle | hoch (Hülle), gering (Transfer) | **umgesetzt (E9/E10/E11)** |
| **W5b Hülle + CloudKit** | keiner | iPhone → private iCloud-Datenbank → Mac | die iOS-Hülle + **bezahltes** Konto | hoch | **Hauptweg (E15)** — offen |
| W6 PWA + GitHub | keiner | iPhone → GitHub → Mac | Sync eingerichtet, E3-Entscheidung | klein | Alternative, offen |

**Ist es möglich?** Ja — auf allen Wegen, und die Zielsetzung „ohne Umweg über Dateien, Fotos oder
Zwischenablage“ erfüllt jeder davon. W1 und W2 brauchen weder eine iOS-App noch eine Cloud und
nichts außer einem iPhone in der Nähe. W5 erfüllt es ebenfalls, verlangt dafür die native
Hülle — und beim Cloud-Teil zusätzlich ein bezahltes Apple-Konto
(`docs/receipts/MACHBARKEIT-W5.md`). W3 und W4 ergänzen den Fall, dass der Mac nicht neben dem
iPhone steht.

## Empfehlung

1. **W5b zuerst** (E15): CloudKit als Hauptweg — er liefert auch dann, wenn der Mac gerade
   nicht läuft oder das Netz den direkten Weg nicht zulässt. Voraussetzung: das bezahlte
   Apple-Entwicklerprogramm (Team-ID, Container, Deployment).
2. **W5a bleibt** (E9, Stufe 1): die lokale Übertragung über das Netz-Framework ist fertig und
   bleibt der Notweg — ohne Konto, ohne Internet, Bild bleibt im lokalen Netz.
3. **W1/W2 unabhängig davon**: der direkte Mac-Weg, wenn das iPhone neben dem Mac liegt —
   kleinster Aufwand, sofort machbar, unabhängig von der Hülle.
4. **W3/W4 als Ergänzung**, wenn der Sync nicht eingerichtet ist oder iCloud bevorzugt wird.
5. **W6 bleibt offen** — es ist die Alternative ohne Apple-Konto, braucht aber eine eigene
   Entscheidung zu E3.

## Direktes WLAN oder Cloud — der Vergleich in der Praxis (Vorschlag, 12.12.2026)

Der lokale Weg (W5a) ist umgesetzt und läuft. Die Frage ist, ob der **Cloud-Weg (W5b)**
zusätzlich gebaut wird. Beides im Vergleich, mit den Kosten je Seite:

| | **Direkt im WLAN (W5a, jetzt)** | **Cloud (W5b, CloudKit)** |
| --- | --- | --- |
| **Was gebraucht wird** | iPhone + Mac im selben Netz, Mac-App läuft | **bezahltes** Apple-Entwicklerprogramm, iCloud-Container, Deployment |
| **Kosten** | keine | 99 USD/Jahr + zusätzlicher Aufwand (Entitlements, Datenbank, Push) |
| **Was mit dem Bild passiert** | es bleibt im lokalen Netz (E3 unberührt) | es verlässt das Gerät (E3-Ausnahme, dokumentiert) |
| **Tempo** | sofort (Sekunden) | Sekunden, aber über Umwege |
| **Wenn der Mac aus ist** | der Beleg wartet auf dem iPhone und geht später raus | der Beleg liegt in der Cloud und kommt beim nächsten Start |
| **Wenn das Netz trennt** | **bricht ab** — Gastnetze, VLANs, AP-Isolation | funktioniert überall |
| **Bedienung** | PIN einmal eintragen, danach automatisch | derselbe PIN, aber die Kopplung hängt am Konto |
| **Fehlerquellen** | Netzfreigabe, Bonjour, Firewall | Konto, Container, Entitlements, Deployment, iCloud |
| **Stand** | fertig, am Gerät erprobt | offen, braucht das Konto |

**Was für den direkten Weg spricht:** Er ist fertig, kostenlos und datensparsam. Der Beleg
verlässt das Gerät nicht (E3 bleibt). Die Sitzung ist verschlüsselt (X25519 + ChaCha20), der
PIN bestätigt die Kopplung. Der Mac muss nur laufen — ist er aus, wartet der Beleg auf dem
iPhone und geht beim nächsten Verbindungsversuch raus.

**Was gegen den direkten Weg spricht:** Er setzt voraus, dass beide Geräte ein Netz erreichen,
in dem sie miteinander sprechen dürfen. In Gastnetzen, getrennten VLANs oder mit
AP-Client-Isolation findet der Bonjour-Dienst den Mac nicht; die PIN verbindet nur, wenn der
 direkte Weg grundsätzlich offen ist. Ohne den Mac am Start ist die Zustellung nicht möglich.

**Was für den Cloud-Weg spricht:** Er ist die Antwort auf genau diese Fälle — er funktioniert
von jedem Netz aus und liefert auch dann, wenn der Mac gerade nicht läuft. Er ist damit die
robuste Ergänzung, nicht der Ersatz.

**Was gegen den Cloud-Weg spricht:** Er setzt das bezahlte Konto voraus und ist damit an
Stufe 2 des Konto-Strangs gebunden. Er braucht einen iCloud-Container, ein Deployment und
zusätzliche Swift-Arbeit. Der Bildinhalt verlässt das Gerät — das ist eine bewusste Ausnahme
von E3 und in E9 ausdrücklich so festgehalten. Er schafft neue Fehlerquellen (Entitlements,
Container, iCloud), die lokal nicht existieren.

**Entschieden (12.12.2026, E15):** Der **Cloud-Weg wird der Hauptweg**, das direkte Netz der
**Notweg**. Der Grund ist die Zustellung: Der Cloud-Weg funktioniert von jedem Netz aus und
liefert auch dann, wenn der Mac gerade nicht läuft. Der lokale Weg bleibt erhalten, weil er
ohne Konto und ohne Internet auskommt.

**Was das kostet:** Das bezahlte Apple-Entwicklerprogramm wird Voraussetzung (iCloud-Container,
Entitlement, Deployment) — siehe `docs/account/KONTO-NACHSTE-SCHRITTE.md`. Und E3 wird für den
Cloud-Weg ausdrücklich ausgenommen: der Bildinhalt verlässt das Gerät, bleibt aber in einer
privaten Datenbank und wird nach dem Buchen gelöscht.

**Für die App-Erfahrung ist das nichts blockierend:** Scan, PIN und Übertragung im lokalen Netz
laufen heute ohne Konto. Der Hauptweg braucht das Konto — das ist ein eigener Schritt.

## Entschieden

- **E9 (12.12.2026):** W5 ist der nächste Strang (Paket R8 in `ITERATION.md`), in zwei Stufen:
  lokal über Multipeer (Stufe 1), Cloud über CloudKit (Stufe 2). Vollständige Begründung und die
  Voraussetzungen: `docs/receipts/MACHBARKEIT-W5.md` und `docs/receipts/ENTSCHEIDUNGEN.md`.
- **E10 (12.12.2026):** Die lokale Stufe ist umgesetzt — mit der Regel „Beleg → Quittung“
  (das iPhone löscht erst, wenn der Mac bestätigt hat).
- **E11 (12.12.2026):** Der Transport läuft über das Netz-Framework statt über Multipeer
  Connectivity; die Sitzung ist verschlüsselt.
- **E13 (12.12.2026):** Die Kopplung läuft über einen **sechsstelligen PIN** statt über den
  langen Code aus E12. Der Mac zeigt ihn im Bereich „Belege“, das iPhone trägt ihn einmal ein
  und merkt ihn.
- **E14 (12.12.2026):** Die iPhone-App zeigt die **PWA aus `src/`** statt der Desktop-Oberfläche;
  die PWA bekommt den Knopf „Beleg scannen“ (Brücke zur nativen Kamera).
- **E15 (12.12.2026):** Der **Cloud-Weg ist der Hauptweg**, das lokale Netz der Notweg.
  Das bezahlte Konto wird damit Voraussetzung; E3 gilt für den Cloud-Weg als
  ausdrückliche Ausnahme (private Datenbank, Löschung nach dem Buchen).

## Offen

- Der **iCloud-Container-Name** und die Freigabe der beiden Bundle-IDs im Container
  (`de.sws.cashcount.budget` für macOS, `de.sws.cashcount.ios` für iOS) — hängt an Teil E.
- **Die Cloud-Implementierung (W5b)** ist noch offen: Container, Entitlement, Subscription
  und der Eingang am Mac. Das Modell und die Regeln liegen schon im `CashCountKit`
  (`CloudReceiptStore.swift`, 6 Tests).
- **W6** (PWA + GitHub): braucht eine eigene Entscheidung, weil der Bildinhalt in ein
  Git-Repository wandern würde.
- Für **W4** (iCloud Drive + Shortcut) bleibt die Frage, ob der Bildinhalt in die iCloud darf.
