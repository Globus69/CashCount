# Entscheidungen — Belegerfassung

Stand: 12.12.2026 · Branch `account-prep` · Geltung für die Iteration „Belegerfassung“

## E1 — Die Auswertung ist plattformneutral, der Mac kommt zuerst

**Entschieden:** Die Belegauswertung liegt als Swift-Paket `CashCountKit` vor (macOS + iOS,
ohne UI-Abhängigkeit). Die Mac-Hülle ist der erste Schritt; die native iOS-Hülle (AP 3) folgt
später und ruft denselben Extractor auf.

**Begründung:** Der Kern (Datenmodell, Prüfbildschirm, Buchen je Position, Rückgang, Auswertung)
lag bereits im Desktop-Kern. Die Auswertung als Paket zu bauen hält die Regel „API-Aufrufe nur in
Swift, nie im WebView“ ein und lässt sich später unverändert auf dem iPhone verwenden.

## E2 — Der API-Key liegt in der Keychain, nicht in den Daten

**Entschieden:** Keychain-Eintrag `de.sws.cashcount.anthropic` (Konto `api-key`), Zugriff
`WhenUnlockedThisDeviceOnly`. Der Key wird über ein **natives** Fenster eingegeben; er berührt das
WebView nie und steht in keinem Backup, keinem Sync und keinem Export.

**Begründung:** Ein Key im Datenbestand würde über den Geräteabgleich auf andere Geräte wandern.
Ein Key im WebView wäre im JavaScript-Heap sichtbar.

## E3 — Drei Bildquellen auf dem Mac

**Entschieden:**
1. **Continuity Camera** — das iPhone-Foto kommt über die Zwischenablage; die WebView meldet
   über `validRequestor(forSendType:returnType:)` Bedienbereitschaft für Bilddaten an.
2. **Datei wählen** — JPEG, PNG, HEIC und PDF.
3. **Drag & Drop** auf das Fenster.

Das Bild wird auf **1600 px lange Kante** verkleinert und als JPEG lokal abgelegt
(`Application Support/de.sws.cashcount.budget/receipts/`, Modus 0600). **Der Bildinhalt reist
nie mit den Daten** und nie nach GitHub; synchronisiert werden nur die strukturierten Daten.

## E4 — Die Warteschlange liegt im Swift-Paket

**Entschieden:** Offline, fehlender oder abgelehnter Key, API-Limit und jeder API-Fehler bleiben
als Warteschlange mit Grund („offline“, „kein Key“, „Key abgelehnt“, „Limit“, „kein Guthaben“,
„Modell unbekannt“, „Fehler“) sichtbar; nur ein unlesbares Bild, ein unbekanntes Format oder eine
unbrauchbare Antwort bleiben ohne Eintrag. Nur Netzfehler, Limits und Serverfehler (5xx) sind
erneut versuchbar — alles andere erst nach einer Änderung durch den Nutzer (Guthaben aufladen,
Modell wechseln, Key ersetzen).

**Begründung:** Die Warteschlange gehört zur Auswertung, nicht zur Oberfläche. So übernimmt die
iOS-Hülle sie später unverändert.

## E5 — iOS kommt nicht jetzt

**Entschieden:** Es gibt in dieser Iteration **keine** iOS-Hülle. Wenn AP 3 (WKWebView +
CashCountKit) kommt, werden dort nur die VisionKit-Dokumentenkamera und das Teilen-Menü ergänzt;
der Extractor, die Keychain und die Warteschlange bleiben dieselben.

**Überholt (12.12.2026):** E9 zieht die Hülle für den nächsten Strang (R8) nach vorn — die
inhaltliche Zusage bleibt: dort kommen die VisionKit-Kamera und der Übertragungsweg dazu, der
Extractor bleibt derselbe.

## E6 — Strukturierte Ausgabe mit Rückfall

**Entschieden:** Die Claude-API wird mit strukturierter Ausgabe (`output_config.format` mit
`type: json_schema`) angefragt. Der frühere Parameter `format` wird von der API abgewiesen
(`Extra inputs are not permitted`); `output_format` ist die veraltete Beta-Form. Das Schema muss
für jedes Objekt `additionalProperties: false` setzen, sonst lehnt die API es ab. Kennt das Modell
die strukturierte Ausgabe nicht, fragt der Extractor ohne sie erneut und verlangt reines JSON -
der Parser schneidet dabei Markdown-Fences und Vorspann ab. Ein Beleg ohne lesbare Position ist
ein Fehler, keine leere Buchung.

## E7 — Der Modellname ist einstellbar, nicht fest verdrahtet

**Entschieden:** Standard ist `claude-sonnet-5-5`; der Name steht in der Konfiguration des
Extractors und wird im nativen Dialog („Beleg“ → „Claude API-Key und Modell …“) verändert. Er steht
in den Benutzereinstellungen des Systems (kein Geheimnis) und wird mit `receipt.keyStatus`
gemeldet. Lehnt die API den Namen ab, nennt die Fehlermeldung den Grund — der Nutzer trägt einen
gültigen Namen ein.

**Hinweis (11.12.2026):** Der zuvor verwendete Name `claude-sonnet-4-5` ist von Anthropic
abgeschaltet worden; ein abgeschaltetes Modell liefert einen API-Fehler. Für die Auswertung
günstiger ist `claude-haiku-5-5` — beide Namen lassen sich eintragen. Die API verlangt außerdem
ein Guthaben: ein Claude-Abo (Max/Pro) gilt dafür nicht, die API rechnet nach Guthaben in der
Console ab.

## E8 — Die Buchungsart wird beim Scannen erkannt

**Entschieden:** Der Beleg-Scan erkennt, ob eine Eingangs- oder eine Ausgangsrechnung vorliegt. Eine
Eingangsrechnung (der Kunde schuldet dem Laden) ist eine **Ausgabe**, eine Ausgangsrechnung (das
Geschaeft stellt dem Kunden eine Rechnung) eine **Einnahme**. Das Ergebnis steht als
`receipts[].direction` im Beleg (`expense` oder `income`) und bestimmt die Flussart jeder Buchung.
Der Extractor fragt das Modell ausdruecklich danach; die Oberflaeche zeigt die Art im
Pruefbildschirm und laesst sie wechseln — die erkannte Art ist ein Vorschlag, kein Zwang.

**Begruendung:** Die Umbuchungs-Varianten (Import oder Umbuchung als Ausgabe *und* Einnahme)
wurden bewusst nicht gewaehlt: sie verdoppeln den Bestand und brauchen eine eigene
Gegenbuchung. Eine Ausgangsrechnung ist eine Einnahme und eine Eingangsrechnung eine Ausgabe —
das ist dieselbe Flussart wie im Ledger und braucht keine Sonderregel.

**Folge:** Das Lernen der Zuordnungen trennt die Arten (eine Ausgabe lernt keine
Einnahme-Kategorie), die Kategorien der Positionen passen sich der Art an, und die Auswertung
weist Ausgaben und Einnahmen getrennt aus.

## E9 — Belegerfassung auf dem iPhone: native iOS-Hülle, VisionKit-Scan, CloudKit-Übertragung

**Entschieden (12.12.2026):** Der Beleg wird **auf dem iPhone** aufgenommen und **ohne Umweg
über Dateien, Fotos oder Zwischenablage** in der Mac-App sichtbar. Dazu braucht es eine **native
iOS-Hülle** (AP 3: WKWebView + `CashCountKit`) — der Scan wird in der App ausgelöst, nicht am
Mac.

**Scan (VisionKit).** `VNDocumentCameraViewController` (iOS 13+) erkennt die Dokumentkanten
automatisch, korrigiert die Perspektive und beurteilt die Aufnahmequalität; bei Mängeln wird
eine neue Aufnahme verlangt, bevor gespeichert werden kann. Bewusst **nicht** die Browser-Kamera
(`capture="environment"`): die öffnet die normale Kamera ohne Dokumenterkennung, ohne
Perspektivkorrektur und ohne Qualitätsbewertung.

**Übertragung (W5).** Die iOS-Hülle schickt den Beleg an den Mac
(`docs/receipts/UEBERTRAGUNG.md`). Die Machbarkeitsprüfung
(`docs/receipts/MACHBARKEIT-W5.md`) zerlegt den Weg in zwei Stufen:

1. **Lokal über Multipeer Connectivity** — ohne Cloud, ohne iCloud-Entitlements, ohne
   bezahltes Konto; die iOS-Hülle muss dafür nur installiert sein. Nötig sind
   `NSLocalNetworkUsageDescription` und `NSBonjourServices` (`_<typ>._tcp`) in den Info.plists
   beider Apps (Apple TN3179: Multipeer nutzt intern Bonjour); beide Apps müssen im Vordergrund
   laufen, sonst endet die Sitzung.
2. **Über CloudKit** — private iCloud-Datenbank des eigenen Apple-IDs. Datensatz
   `PendingReceipt` (uuid, JPEG-BLOB, `capturedAt`); die Mac-App abonniert Änderungen
   (`CKQuerySubscription`), zeigt neue Belege im Eingang, lädt sie, wertet sie aus und bucht
   sie. Nach erfolgreichem Buchen wird der Datensatz gelöscht.

**Voraussetzung für Stufe 2:** ein **bezahltes** Apple-Entwicklerkonto. CloudKit ist auf iOS
und auf macOS an eine bezahlte Mitgliedschaft geknüpft — in Apples Capability-Tabellen ist die
Spalte „kostenloses Apple Developer“ bei „iCloud: CloudKit“ und „Push notifications“ leer. Auf
der Mac-Seite genügt die **Developer-ID-Signatur** (kein Mac App Store), zusätzlich mit
eingebettetem Provisioning-Profil, iCloud-Entitlements und Notarisierung — das ist derselbe
Strang wie Teil E der Konto-Vorbereitung. **Stufe 1 braucht davon nichts** und erfüllt die
Zielsetzung bereits vollständig.

**E3 angepasst:** Auf dem Cloud-Weg verlässt der Bildinhalt das Gerät. Er landet in der privaten
iCloud-Datenbank des eigenen Apple-IDs (Apples eigene, verschlüsselte Infrastruktur, kein
Dritter), ausschließlich bis zum Buchen; danach wird der Datensatz gelöscht. **Ledger,
Geräte-Sync (GitHub) und Export bleiben unverändert** — dort reist der Bildinhalt weiterhin nie.
Das ist eine befristete, ausdrückliche Ausnahme von E3 für genau diesen Weg.

**Folge:** W5 wird als Paket **R8** in die Iteration eingetragen (`ITERATION.md`). W1/W2
(Continuity Camera) bleiben der direkte Mac-Weg für den Fall, dass das iPhone neben dem Mac
liegt und die native Hülle noch nicht installiert ist.

## E10 — Die lokale Übertragung: Löschen erst nach der Bestätigung

**Entschieden (12.12.2026):** Stufe 1 von W5 (E9) wird lokal gebaut: der Mac meldet sich als
Bonjour-Dienst (`_cc-receipts._tcp`) an, das iPhone sucht ihn und verbindet sich. Kein Konto,
keine Cloud, kein Server — nur das lokale Netz.

**Beleg → Quittung.** Der Beleg wird auf dem iPhone **erst gelöscht, wenn der Mac bestätigt
hat**, dass er ihn angenommen und abgelegt hat. Bis dahin liegt er auf beiden Geräten: ein
Verlust ist so nicht möglich, und eine abgebrochene Verbindung kostet nichts.

**Protokoll und Zustand liegen im `CashCountKit`, die Ablage ist injiziert.** Der Ablauf
(senden, ablegen, bestätigen, löschen) steht damit plattformneutral im Paket und lässt sich
ohne Geräte prüfen — die Tests setzen eine Attrappe ein. Die Ablage selbst bleibt Sache des
Empfängers (auf dem Mac der `ReceiptService`).

**Der Mac nimmt jede Einladung an.** Eine alte Verbindung kann noch in der Sitzung stehen,
obwohl das Gerät längst weg ist; würde der Mac solche Einladungen ablehnen, käme kein Beleg
mehr an. Jeder Beleg wird einzeln bestätigt, mehrere Geräte stören sich deshalb nicht.

**E3 bleibt unberührt.** Der Bildinhalt reist nur im lokalen Netz vom iPhone zum Mac — nicht
ins Ledger, nicht in den Geräte-Sync, nicht in den Export. Für den Cloud-Weg (Stufe 2) gilt
die in E9 ausdrücklich entschiedene Ausnahme.

**Überholt (12.12.2026, E11):** Der Transport läuft nicht über Multipeer Connectivity, sondern
over das Netz-Framework — Multipeer ist in macOS/iOS 27 als veraltet markiert. Die Regel
„Beleg → Quittung“ bleibt unverändert.

## E11 — Der lokale Transport läuft über das Netz-Framework, nicht über Multipeer

**Entschieden (12.12.2026):** Die lokale Übertragung nutzt das **Netz-Framework**
(`NWListener`, `NWBrowser`, `NWConnection`) statt Multipeer Connectivity — letzteres ist in
macOS/iOS 27 als veraltet markiert („Use Network Framework instead“).

**Wie.** Der Mac hört (`NWListener`) und meldet sich als Bonjour-Dienst `_cc-receipts._tcp` an;
das iPhone sucht (`NWBrowser`) und verbindet sich (`NWConnection`). Die Info.plist-Einträge
bleiben dieselben wie beim Multipeer-Weg: `NSLocalNetworkUsageDescription` und
`NSBonjourServices` — die lokale Netz-Zustimmung ist für die Bonjour-Suche nötig (TN3179).

**Verschlüsselung.** Das Netz-Framework überträgt einen Byte-Strom, keine Nachrichten. Zwei
Bausteine kamen dazu, beide im `CashCountKit` und damit ohne Geräte prüfbar:

- **Schlüsselaustausch (X25519)** — beide Seiten erzeugen ein vorläufiges Schlüsselpaar und
  tauschen die öffentlichen Schlüssel aus; daraus leiten sie denselben Sitzungsschlüssel ab
  (HKDF). Es gibt keinen Schlüssel im Programm.
- **Rahmen** — vier Byte Länge (groß endian) und der Inhalt. Der Puffer nimmt auch halbe Rahmen
  auf, die über die Netzgrenze kommen.

Danach ist jeder Rahmen mit ChaCha20-Poly1305 verschlüsselt. Im WLAN ist damit kein Beleg
mitlesbar — dieselbe Zusage wie bei Multipeers `.required`.

**Das Protokoll bleibt:** Nachrichten (Beleg, Bestätigung), Zustand, die Regel „Beleg →
Quittung“ und der Ablagepunkt bleiben unberührt. Nur der Transport ist ein anderer.

**Folge:** R8c wird auf dieser Grundlage umgestellt; die Deprecation-Warnungen entfallen.

## E12 — Der Weg zum Mac: der Code verbindet ohne Suche im Netz

**Entschieden (12.12.2026):** Zusätzlich zur Suche im Netz (Bonjour) gibt es den **Code**. Der
Mac zeigt ihn im Bereich „Belege“, das iPhone trägt ihn ein und verbindet sich damit
**direkt** — ohne Suche, ohne Multicast, ohne mDNS.

**Wie der Code aussieht:** `CC-<Adresse>-<Port>-<Kennwort>`, zum Beispiel
`CC-192.168.1.112-54321-PPGHRR`.

- Die **Adresse** ist die IPv4-Adresse des Mac im Netz.
- Der **Port** ist fest (54321), damit der Code gültig bleibt. Ist der Port besetzt, nimmt der
  Mac einen freien und nennt ihn im Code.
- Das **Kennwort** sind sechs Zeichen ohne Verwechslung (kein O/0, kein I/1/L, kein U). Es bleibt
  über Starts hinweg gleich.

**Das Kennwort ist das zweite Paar der Sitzung.** Es wandert in die Ableitung des
Sitzungsschlüssels (HKDF über das ECDH-Geheimnis). Zwei Seiten mit unterschiedlichem Kennwort
kommen auf verschiedene Schlüssel — die erste Nachricht scheitert, es entsteht keine Sitzung.
Der Mac nimmt also nur Belege von einem Gerät an, das den Code kennt.

**Der Code bleibt gemerkt.** Das iPhone merkt sich ihn; nach dem Start verbindet es sich von
selbst, ohne dass etwas einzutippen ist. „Suche im Netz“ im selben Dialog verwischt den Code.

**Warum zusätzlich zur Suche:** Bonjour kommt nicht in jedem Netz (getrennte VLANs, gesperrte
Multicasts, getrennte Gast- und Firmennetze). Der Code braucht nur, dass die beiden Geräte sich
im Netz erreichen können.

**E3 bleibt unberührt:** Der Weg bleibt lokal. Der Bildinhalt reist nur zwischen den beiden
Geräten — nicht ins Ledger, nicht in den Geräte-Sync, nicht in den Export.

> **Überholt durch E13 (12.12.2026):** Der lange Code ist einem **sechsstelligen PIN** gewichen.
> Die Suche im Netz (Bonjour) bleibt, die Adress- und Portangabe entfällt.

## E13 — Die Kopplung: ein sechsstelliger PIN statt des langen Codes

**Entschieden (12.12.2026):** Der Kopplungs-Code aus E12 wird durch einen **sechsstelligen PIN**
ersetzt: reine Ziffern, keine Adresse, kein Port, kein Kennwort mit Buchstaben.

**Wie der PIN aussieht:** sechs Ziffern, zum Beispiel `471823`. Er wird **einmal** vom Mac im
Bereich „Belege“ gezeigt und **einmal** am iPhone eingetragen — danach bleibt er gemerkt.

- **Warum PIN statt Code:** Der lange Code (`CC-192.168.1.112-54321-PPGHRR`) musste abgetippt
  werden; jedes Zeichen eine Fehlerquelle. Sechs Ziffern sind in einem Blick erfassbar und mit
  einer Hand einzugeben. Die Adress- und Portangabe entfällt: der Mac meldet sich im Netz
  (Bonjour), das iPhone sucht ihn.
- **Was der PIN leistet:** Er wandert in die Ableitung des Sitzungsschlüssels (HKDF über das
  ECDH-Geheimnis). Zwei Seiten mit unterschiedlichem PIN kommen auf verschiedene Schlüssel —
  die erste Nachricht scheitert, es entsteht keine Sitzung. Der Mac nimmt also nur Belege von
  einem Gerät an, das den PIN kennt.
- **Wie lange er gilt:** Der Mac merkt ihn (UserDefaults `cashcount.transfer.pin`) und behält ihn
  über Starts hinweg. Ein neuer PIN entsteht nur, wenn er neu erzeugt wird.
- **Der Port bleibt fest** (54321). Er ist nicht mehr Teil des Codes, hält die Kopplung aber
  wiederauffindbar.

**Fehlerbild:** Stimmt der PIN nicht, schlägt die Entschlüsselung der ersten Nachricht fehl. Die
Meldung lautet „Der PIN passt nicht zu diesem Mac.“

**E3 bleibt unberührt:** Der Weg bleibt lokal, der Bildinhalt reist nur zwischen den beiden
Geräten.

## E14 — Die iPhone-App zeigt die PWA (Ordner `src/`) statt der Desktop-Oberfläche

**Entschieden (12.12.2026):** Die native Hülle liefert nicht mehr die Desktop-Oberfläche aus,
sondern **die PWA aus `src/`** — dieselbe, die auch auf GitHub Pages läuft. Die App zeigt damit
dieselben Ansichten wie die Live-Version; die Auswertung der Belege bleibt am Mac.

**Folgen für die App:**

- Der lokale Server hört auf einem **festen Port** (54322). Nur bei gleichem Ursprung
  (`http://127.0.0.1:54322`) findet die WebView ihren IndexedDB-Bestand wieder — sonst wäre die
  App nach jedem Start leer. Der Webdatenspeicher bleibt deshalb bestehen statt zu verfallen.
- Die Auslieferung erlaubt zusätzlich die **GitHub-API** (`connect-src`), damit die PWA ihren
  Bestand über das private Repository mit dem Mac abgleichen kann.
- In der App wird der **Service Worker nicht registriert**: die App liefert ihre Dateien aus dem
  Bundle und ist damit immer aktuell. Im Browser bleibt er der Grund, warum die PWA offline
  startet.
- Unter der PWA liegt die native Leiste (Scan, Stand der Belege, Zustand, Menü). Die
  PWA-Tab-Leiste sitzt darüber.

**Die PWA bekommt die Scan-Funktion.** In der Erfassen-Ansicht steht der Knopf „Beleg
scannen“. Er ruft über die Brücke (`receipt.scan`) die native Hülle: dort öffnet sich die
Dokumentenkamera, der Beleg wird aufbereitet und geht an den Mac. Daneben zeigt der Knopf, wie
viele Belege warten und ob der Mac da ist (`receipt.status`).

**In der Live-Version im Browser bleibt der Knopf verborgen** — dort gibt es keine native
Kamera und keinen Mac. Der Knopf verspricht nichts, was die Live-Version nicht leisten kann.

**Der Mac bleibt die einzige Stelle, an der ausgewertet wird.** Die App liefert Bild und
Bestand; die Auswertung (Claude-API, Prüfbildschirm, Buchen) läuft am Mac.

## E15 — Der Hauptweg führt über die Cloud; das lokale Netz ist der Notweg

**Entschieden (12.12.2026):** Die Belege gehen **über die private iCloud-Datenbank** zum Mac.
Das lokale Netz (Netz-Framework) bleibt als **Notweg** bestehen: es braucht kein Konto und kein
Internet und trägt, wenn die Cloud gerade nicht erreichbar ist.

**Folgen:**

- **Das bezahlte Apple-Entwicklerprogramm wird Voraussetzung** des Hauptwegs: iCloud-Entitlement,
  Container (`iCloud.de.sws.cashcount`), Schema bereitstellen. Es ist damit kein Nebenweg mehr,
  sondern die Bedingung — Schritte: `docs/account/KONTO-NACHSTE-SCHRITTE.md`.
- **E3 wird für den Cloud-Weg ausdrücklich ausgenommen:** der Bildinhalt verlässt das Gerät. Er
  bleibt in einer **privaten** Datenbank (nur die eigene Apple-ID), wird nach dem Buchen gelöscht
  und wandert nicht ins Ledger, nicht in den Geräte-Sync und nicht in den Export. Der lokale Weg
  bleibt der Weg, auf dem das Bild das Gerät nicht verlässt.
- **Die Cloud ist eine Warteschlange, kein Bestand.** Was dort liegt, ist ein Beleg, der auf den
  Mac wartet. Nach dem Buchen wird der Datensatz gelöscht.
- **Die Regel bleibt dieselbe:** Ein Cloud-Datensatz wird erst gelöscht, wenn der Mac den Beleg
  lokal abgelegt hat. Schlägt die Ablage fehl, bleibt der Beleg in der Cloud — nichts geht
  verloren.
- **Der lokale Weg wird nicht abgebaut.** Er braucht kein Konto, läuft ohne Internet und bleibt
  der Notweg.

**Nach dem Upload bleibt die Kopie auf dem iPhone,** bis die Cloud den Beleg angenommen hat —
wie im lokalen Weg.

## Offen

- Die Anbindung eines fotografierten Belegs an den CSV-Import (Dublettenschutz über den
  Fingerabdruck: derselbe Einkauf darf nicht doppelt gebucht werden).
- Die Modell-Auswahl im Settings-Bereich (die Oberfläche hat bisher nur den Key).
- Der Probelauf mit 3–5 echten Belegen (Nutzernahme: Continuity Camera).
- W6 (PWA-Kamera + GitHub-Upload) ist als Alternative zum Cloud-Weg dokumentiert
  (`docs/receipts/UEBERTRAGUNG.md`), aber **nicht entschieden** — der Weg bricht E3 und
  braucht eine eigene Entscheidung (E11).
- Der **Erwerb des bezahlten Apple-Entwicklerprogramms** — Voraussetzung für Stufe 2 (CloudKit)
  und für Teil E (Developer ID, Notarisierung). Stand 12.12.2026: noch nicht aktiv, die Team-ID
  ist leer. R8a–R8g (Hülle, VisionKit, lokale Übertragung, PWA in der App) laufen ohne Konto.
  **Eigener nächster Schritt, im Detail: `docs/account/KONTO-NACHSTE-SCHRITTE.md`.** Mit E15
  (Cloud als Hauptweg) wird das Konto zur Voraussetzung des Hauptwegs.
- Die **Freigabe des lokalen Netzes** auf einem echten Gerät: das System fragt sie beim ersten
  Verbindungsversuch. Im Simulator lässt sie sich nicht setzen.
- Der iCloud-Container (`iCloud.de.sws.cashcount`) und die Freigabe der beiden Bundle-IDs im
  Container (`de.sws.cashcount.budget` für macOS, `de.sws.cashcount.ios` für iOS) — hängt an Teil E
  und damit am Konto.
