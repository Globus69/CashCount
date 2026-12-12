# ITERATION.md — CashCount

Lebendiges Dokument. **Neue Anforderungen unten unter „Neu" eintragen** — sie werden bei
der nächsten Iteration gelesen, offene Fragen per Spokenly geklärt und dann umgesetzt.
Die Detail-Historie aller Iterationen steht in den Git-Commits.

---

## Neu (hier neue Anforderungen eintragen)

### Nächste Iteration: Belegerfassung per Kamera (CashCount iOS)

Auftrag vom 11.12.2026 — Kassenbelege und Rechnungen fotografieren, per Claude API auslesen,
Artikel einzeln erfassen: jede Position wird eine eigene Buchung (Produkt mit Kategorie und Laden) ablegen, fremdsprachige Positionen ins Deutsche
übersetzen und auswerten. Beispiel: "Qumësht 1L 1,29" bei Lidl ergibt Produkt "Milch", Kategorie
Lebensmittel > Milchprodukte, 1 x 1,29 EUR, Original "Qumësht 1L", Sprache sq.

Pakete: **R1** Datenmodell + Vertrag + Migration + Tests · **R2** ReceiptExtractor + Claude-Client
in CashCountKit, Keychain-Key, Einstellungen (mit echtem Probelauf) · **R3** Kamera/Import,
Bildaufbereitung, lokale Ablage, Warteschlange · **R4** Prüfbildschirm, Summenprüfung, Lernen der
Zuordnungen · **R5** Verknüpfung mit Buchungen (inkl. Revolut-Import), Dublettenschutz · **R6**
Auswertung als reine Funktionen in `desktop/core` mit Tests · **R7** Abnahme (Kosten pro Beleg,
Kurzbericht, offene Fragen).

Stand 11.12.2026 (Branch `receipt-scan`): **R1 bis R6 sind auf dem Mac umgesetzt** — Datenmodell
`receipts[]`, Bereich „Belege” mit Prüfbildschirm und Summenprüfung, Buchen je Position,
Rückgang, Dublettenschutz, Lernen der Zuordnungen und Auswertung; dazu die erkannte Buchungsart
(Eingangsrechnung = Ausgabe, Ausgangsrechnung = Einnahme) und die Kamera-Erfassung:
Swift-Paket `CashCountKit` (Extractor, Claude-Client, Keychain, Bildaufbereitung, Warteschlange),
drei Bildquellen auf dem Mac (Continuity Camera, Datei, Drag & Drop) und die Bridge-Operationen
`receipt.*`. Details: `docs/receipts/DATENMODELL.md` und `docs/receipts/ENTSCHEIDUNGEN.md`.
**Offen:** die native iOS-Hülle (Phase 1) — dort nur VisionKit-Kamera und Teilen-Menü, derselbe
Extractor —, die Anbindung des Belegs an den CSV-Import und der Probelauf mit echten Belegen.

Leitplanken: Branch `receipt-scan`, kleine Commits, bestehende Tests grün · nichts wird ohne
Prüfbildschirm und Bestätigung gespeichert · Fotos bleiben ausschließlich lokal (App-Group-
Container `receipts/`), synchronisiert werden nur strukturierte Daten · API-Key nur in der
Keychain, API-Aufrufe ausschließlich in Swift · ins Ledger schreibt nur der JS-Kern über die
Bridge · Fragen sammeln und am Paketende stellen.

Voraussetzung für R2 und R3: Die native iOS-Hülle (WKWebView + CashCountKit) steht im Repository
noch aus (Phase 1). Die Mac-Seite ist bewusst ohne diese Hülle gebaut: Datenmodell,
Prüfbildschirm, Buchen, Rückgang und Auswertung liegen im Desktop-Kern und lassen sich später über
die Bridge unverändert verwenden. Details: `docs/receipts/DATENMODELL.md`.

---

### Nächstes Paket: R8 — Native iOS-Hülle, VisionKit-Scan, Beleg-Übertragung (W5)

**Entschieden 12.12.2026** (E9, `docs/receipts/ENTSCHEIDUNGEN.md`) — Auftrag:

Der Beleg wird **auf dem iPhone** aufgenommen und **ohne Umweg über Dateien, Fotos oder die Zwischenablage** in der Mac-App sichtbar. Der Scan-Auslöser liegt in der nativen CashCount-iOS-App, nicht am Mac. Übertragungsweg: **W5** (`docs/receipts/UEBERTRAGUNG.md`), in zwei Stufen — Begründung und Voraussetzungen: `docs/receipts/MACHBARKEIT-W5.md`.

**Stufe 1 — lokal (Netz-Framework):**
1. „Beleg scannen“-Button in der iOS-App.
2. `VNDocumentCameraViewController` (VisionKit) öffnet sich — erkennt Kanten, korrigiert Perspektive, beurteilt die Aufnahmequalität; bei Mängeln wird eine neue Aufnahme verlangt.
3. Bestätigung → `CashCountKit` komprimiert das Bild (JPEG, max. 1600 px) → verschlüsselte Sitzung im lokalen Netz.
4. Mac-Hülle empfängt → vorhandener `ReceiptService` (Bildaufbereitung, Extractor, Warteschlange) → Prüfbildschirm → Buchen.

**Stufe 2 — Cloud (CloudKit):**
1. iPhone legt den Beleg als `PendingReceipt` (uuid, JPEG-BLOB, `capturedAt`) in der privaten iCloud-Datenbank ab.
2. Mac-App abonniert Änderungen (`CKQuerySubscription`), zeigt einen Eingang mit der Anzahl offener Belege.
3. Bestätigung → Download → `ReceiptService` → Prüfbildschirm → Buchen.
4. Nach dem Buchen wird der CloudKit-Datensatz gelöscht — kein Langzeitstapel in der Cloud.

**Pakete:**
- **R8a** iOS-Hülle Grundgerüst: Xcode-Target, WKWebView, App-Delegate, Bundle-ID `de.sws.cashcount.ios`.
- **R8b** VisionKit-Scan: Button, `VNDocumentCameraViewController`, Qualitätsbeurteilung, Bestätigung, Kompression (1600 px).
- **R8c** lokale Übertragung: Transport über das Netz-Framework in `CashCountKit` (verschlüsselte Sitzung), Empfänger in der Mac-Hülle, Info.plist-Einträge `NSLocalNetworkUsageDescription` und `NSBonjourServices` (`_<typ>._tcp`).
- **R8d** Cloud-Übertragung: CloudKit-Upload (iPhone), Subscription + Eingang (Mac).
  **Seit E15 (12.12.2026) ist das der Hauptweg** — das lokale Netz (R8c) bleibt der Notweg.
- **R8e** Abnahme: 3–5 echte Belege end-to-end, Kosten pro Beleg, Kurzbericht.

**Voraussetzungen:** R8a–R8c laufen **ohne bezahltes Konto** — die iOS-App wird per Xcode installiert (auch mit kostenlosem Personal Team, 7-Tage-Profil). R8d braucht ein **bezahltes** Apple-Entwicklerkonto, Developer-ID-Signatur mit eingebettetem Provisioning-Profil, iCloud-Entitlements und Notarisierung — das ist Teil E der Konto-Vorbereitung (`docs/account/IST-ANALYSE.md`).

**Stand 12.12.2026:** Das bezahlte Apple-Entwicklerprogramm ist **noch nicht aktiv** (Team-ID leer). R8d liegt deshalb bis zum Abschluss von Teil E still; als Nächstes gebaut werden **R8a, R8b und R8c** — sie brauchen kein Konto und bringen das Zielbild „Beleg mit dem iPhone aufnehmen, ohne Umweg“ bereits ans Laufen.

**Stand 12.12.2026:** **R8a und R8b sind umgesetzt** — das Xcode-Target `de.sws.cashcount.ios` steht
(Ordner `ios/`, XcodeGen, WKWebView auf dem eigenen 127.0.0.1-Server, gemeinsamer Bridge-Vertrag
mit dem Mac). R8b bringt den Scan: native Leiste, Kamerafreigabe, die Dokumentenkamera von
VisionKit, die Qualitätsbeurteilung, die Bestätigung und die Aufbereitung (JPEG, 1600 px); der
Beleg liegt danach lokal in der App und wird gezählt. Die Brücke antwortet weiterhin nur mit
einem leeren Bestand — Datenhaltung und Übertragung (R8c) folgen.

**Stand 12.12.2026:** **R8c ist umgesetzt** — die Belege gehen vom iPhone über das
Netz-Framework (Bonjour) an den Mac: ohne Konto, ohne Cloud, nur im lokalen Netz. Das Protokoll
(Beleg, Bestätigung, Zustand), der Sender und der Empfänger liegen im `CashCountKit`; die
Ablage ist injiziert, deshalb lässt sich der Ablauf ohne Geräte prüfen (6 Tests). Der Mac nimmt
an, legt ab, wertet aus und bestätigt — erst danach löscht das iPhone seine Kopie (Beleg →
Quittung). Die Leiste zeigt den Stand der Verbindung und hat einen Sendeknopf. End-to-End im
Simulator geprüft: der Mac hat den Beleg angenommen und abgelegt, das iPhone hat seine Kopie
danach gelöscht.

**Stand 12.12.2026 (E11):** Der Transport läuft nicht über Multipeer Connectivity (in macOS/iOS
27 als veraltet markiert), sondern über das Netz-Framework: `NWListener` auf dem Mac,
`NWBrowser`/`NWConnection` auf dem iPhone, dazu ein Schlüsselaustausch (X25519) und eine
Verschlüsselung jedes Rahmens (ChaCha20-Poly1305) — im WLAN ist kein Beleg mitlesbar. Die
Info.plist-Einträge bleiben dieselben. 9 neue Tests für Verschlüsselung und Rahmen.

**Stand 12.12.2026 (E12):** Der Mac zeigt im Bereich „Belege“ einen **Code**
(`CC-<Adresse>-<Port>-<Kennwort>`). Das iPhone trägt ihn ein und verbindet sich damit direkt —
ohne Suche im Netz. Das Kennwort wandert in die Ableitung des Sitzungsschlüssels: ohne das
richtige Kennwort kommt keine Sitzung zustande. Der Code bleibt auf dem iPhone gemerkt, nach dem
Start ist nichts mehr einzutippen. Die native App liegt auf einem echten iPhone (Personal Team,
Sieben-Tage-Profil) und ist dort installiert; ein echter Beleg ist am Mac angekommen und im
Prüfbildschirm ausgewertet worden.

**Stand 12.12.2026 (E13, E14):** Der lange Kopplungs-Code ist einem **sechsstelligen PIN**
gewichen — der Mac zeigt ihn im Bereich „Belege“, das iPhone trägt ihn einmal ein und merkt ihn.
Die **iPhone-App zeigt jetzt die PWA aus `src/`** statt der Desktop-Oberfläche: der lokale
Server hört auf einem **festen Port** (54322), damit der IndexedDB-Bestand der PWA über den
Start hinaus erhalten bleibt; der Webdatenspeicher bleibt bestehen, und in der App wird kein
Service Worker registriert. Die PWA bekommt den Knopf „Beleg scannen“ — er ruft über die
Brücke die native Kamera; in der Live-Version im Browser bleibt er verborgen. Die
Belegauswertung bleibt am Mac.

**Entschieden (E15, 12.12.2026):** Der **Cloud-Weg ist der Hauptweg**, das lokale Netz der
**Notweg** — der Cloud-Weg liefert auch dann, wenn der Mac gerade nicht läuft. Damit wird das
**bezahlte Apple-Entwicklerkonto zur Voraussetzung des Hauptwegs** (Team-ID, iCloud-Container,
Deployment); es ist ein **eigener** nächster Schritt:
`docs/account/KONTO-NACHSTE-SCHRITTE.md`. E3 gilt für den Cloud-Weg als ausdrückliche Ausnahme:
private Datenbank, Löschung nach dem Buchen.

**Probelauf mit dem echten iPhone (12.12.2026, 16:48–16:52):** Drei Belege aus dem iPhone sind am Mac
angekommen (226/270/203 KB) und ausgewertet worden — die API antwortete dreimal mit HTTP 200. Dabei
ist ein **echter Fehler** aufgefallen: Der Bereich „Belege“ ist nur eingeblendet, wenn er geöffnet ist;
ein Beleg, der inzwischen ankommt, hatte keinen Empfänger und war danach nicht mehr zu sehen (die
Warteschlange wird bei Erfolg geleert). Behoben: Die nativen Ereignisse werden zwischengespeichert,
wenn niemand zuhört, und beim Öffnen des Bereichs nachgeholt; ist schon ein Beleg im Entwurf, wartet
der nächste. 6 neue Tests. Dazu fiel auf, dass die Zahl der wartenden Belege am PWA-Knopf nach der
Quittung des Mac veraltet blieb (der iPhone-Container war leer — die Kopie war gelöscht). Die iOS-Hülle
meldet die Zahl jetzt an die Oberfläche. Einzelheiten: `docs/receipts/PROBELAUF-IPHONE.md`.

**Der account-unabhängige Teil von R8d steht:** das Modell des wartenden Belegs, die Schnittstelle
zur Cloud und die Regeln („Beleg → Quittung“) liegen im `CashCountKit`
(`CloudReceiptStore.swift`, 6 Tests). Offen sind Container, Entitlement, Subscription und der
Eingang am Mac — das braucht die Team-ID.

**Leitplanken:** CloudKit Private Database (kein Dritter) · Bilder verlassen das Gerät nur beim Cloud-Weg und werden nach dem Buchen gelöscht (E3-Ausnahme, ausdrücklich entschieden) · bestehende Tests bleiben grün · kein neues Datenmodell in der PWA · API-Key bleibt in der Keychain, API-Aufrufe ausschließlich in Swift.

Die Iterationsliste steht außerdem in der Mac-App: Navigation -> **TODO**.

---

## Status

Stand **2026-12-12**: Produktionsreife-Runde abgeschlossen (Analyse und Fixplan:
[docs/ANALYSE-2026-12-12.md](docs/ANALYSE-2026-12-12.md)). Belegkette iPhone → Mac
repariert und im Gerätetest bestätigt (Commit 955ec12); Datensicherheit, Import,
Planung, Speicher und Transport gehärtet. Lokal: PWA Service-Worker v18, nicht live
(Live-Stand v15, Deployment nur auf ausdrückliche Freigabe). Offen: Gerätetest der
Härtungsrunde, Apple-Entwicklerkonto (7-Tage-Profil bis 19.12.2026), Push.

Älterer Stand **2026-06-11**: Iterationen 0–9 vollständig umgesetzt und live unter
https://globus69.github.io/CashCount/ (Service-Worker v12). Geräte-Sync über das
private Repo `Globus69/cashcount-daten` ist eingerichtet und läuft.

## Getroffene Entscheidungen (gültig)

- **PWA** (Safari → Home-Bildschirm), offline-first, **Vanilla JS ohne Build-Step**.
- **Geld immer als Cent-Integer**; Sprache/Währung Deutsch / Euro.
- **Konten** Bar (Vorgabe), Sparda, Revolut, Mercedes — Bestand **pro Konto**,
  durchlaufend (kein monatliches Zurücksetzen).
- **Transfers** (auch Bargeld-Ein-/Auszahlung) sind reine Umbuchungen —
  zählen **nicht** als Einnahme/Ausgabe.
- **Kategorien**: 3 Spalten (Einkauf / Boot / Sonstiges), **max. 2 Ebenen**,
  gebucht wird nur auf Blatt-Kategorien.
- **Geräte-Sync** über privates GitHub-Repo (Contents-API) — kein eigener Server;
  Token/Repo liegen nur lokal auf dem Gerät.
- **config.js-Abgleich**: dort neu eingetragene Kategorien werden beim App-Start
  ergänzt (auch auf Bestandsgeräten); bestehende/archivierte bleiben unangetastet.

## Erledigte Iterationen (Kurzfassung)

- **Ordnungsschema (12.12.2026):** Zweck (COICOP) an Kategorien, Auswertung nach Zweck und Geschäftsart, Orte am Händler, Schlagworte vom iPhone, Zweck-Vorschlag je Belegposition. Plan: [docs/UMSETZUNGSPLAN-2026-12-12.md](docs/UMSETZUNGSPLAN-2026-12-12.md). Gerätetest offen.

### Iteration 0–3 (2026-06-10) — Grundgerüst & MVP
PWA-Setup (Manifest, Service-Worker, Icons) · Erfassen/Verlauf/Bearbeiten ·
eigene Kategorien · wiederkehrende Regeln (täglich/wöchentlich/monatlich) mit
Auto-Erzeugung · Monatsübersicht · CSV-Export (iOS-Teilen) · JSON-Backup · Filter & Suche.

### Iteration 4 (2026-06-11) — Konten, Schnell-Eingabe & Kategorie-Hierarchie
Vier additive Schnell-Buttons (2,50/5/7,50/10 €) + Clear · Kategorie-Spalten mit
ausklappbarer Ebene 2 · Konto-Auswahl beim Erfassen · Konten-Tab mit
Transfer/Ein-/Auszahlung & Anfangsbeständen je Konto · Konten-Summe auf der
Eingabeseite · DB v2 (accounts/transfers) · CSV mit Konto-Spalte.
**Review-Fixes:** v1→v2-Migration (leerer Picker auf Bestandsgeräten), Backup-Import
alter Backups, UTC-Datums-Bug (Endlosschleife in `generateDueRecurring`), Toast global,
„beides"-Kategorien, max. 2 Ebenen erzwungen, `Money.parse` Tausenderpunkt u. a.

### Iteration 5 (2026-06-11) — Kompakt-Layout, Statistik & Prognose
Kompakte Bestands-Kopfzeile · Speichern-Button sticky (immer sichtbar) ·
Statistik-Tab 📊: Monats-Navigation, Kennzahlen-Karten, Donut „Ausgaben nach Bereich",
Tagesbalken, 6-Monats-Trend, Top-Kategorien · 3-Monats-Prognose aus wiederkehrenden
Regeln auf der Eingabeseite.

### Iteration 6 (2026-06-11) — Offene Punkte & Config-Abgleich
App-Icon in Rot/Orange (Motiv Euro-Münze) · Lebensmittel → Supermarkt/Bäcker ·
`syncConfigCategories` (config.js-Abgleich) · nur-vertikales Scrollen auf dem iPhone.

### Iteration 7 (2026-06-11) — Geräte-Sync über GitHub
`js/sync.js`: privates Repo als Speicher, SHA-Locking · automatisch beim Start
(vor `generateDueRecurring`), alle 5 Min, ~8 s nach Änderungen · ↻-Button im Kopf +
„Jetzt synchronisieren" in „Mehr" · Konflikt → Nachfrage · Einrichtung erfolgt:
Repo `Globus69/cashcount-daten`, Fine-grained-Token (Contents Read/Write).

### Iteration 8 (2026-06-11) — Kategorien-Editor, DB-Reset & Datei-Neustrukturierung
Diese Datei neu strukturiert (alles Bisherige erledigt) · Neue Seite
**`kategorien.html`** (für Desktop gedacht, Link in „Mehr"): Kategorien und
Unterkategorien grafisch bearbeiten — umbenennen, Icon/Farbe ändern, Reihenfolge
per Drag & Drop oder Pfeilen, Ebene wechseln (Ebene 1 ↔ 2), Spalte/Elternknoten