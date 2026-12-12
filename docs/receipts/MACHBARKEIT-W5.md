# Machbarkeit: Beleg-Übertragung vom iPhone (W5) — lokal und in der Cloud

Stand: 12.12.2026 · Branch `account-prep` · Teil der Iteration „Belegerfassung per Kamera“

> **Nachtrag 12.12.2026:** Die lokale Stufe ist umgesetzt — über das **Netz-Framework**
> (Bonjour), nicht über Multipeer Connectivity (dieses ist in macOS/iOS 27 als veraltet
> markiert). Die Entscheidung: `docs/receipts/ENTSCHEIDUNGEN.md`, E11.
Zugehörig: `docs/receipts/UEBERTRAGUNG.md` (Wege W1–W6), `docs/receipts/ENTSCHEIDUNGEN.md` (E9),
`docs/account/IST-ANALYSE.md`, `docs/account/NAMESPACE.md`

## Kurzantwort

**Ja — implementierbar. Aber der Weg zerfällt in zwei Stufen mit unterschiedlicher Reife.**

| Stufe | Übertragung | Nötig | Reife heute |
| --- | --- | --- | --- |
| 1 | **lokal** über das Netz-Framework (Bonjour) | die iOS-Hülle, lokale Netz-Freigabe | **baubar** — auch ohne bezahltes Konto |
| 2 | **Cloud** über CloudKit | **bezahltes** Apple-Entwicklerkonto, Developer-ID-Signatur, CloudKit-Container | **blockiert** — das bezahlte Programm ist noch nicht aktiv |

Der Unterschied ist nicht die Technik, sondern die **Kontoart**: CloudKit ist an ein bezahltes
Apple-Entwicklerkonto geknüpft — auf **beiden** Seiten. Die lokale Übertragung braucht weder
Konto noch Entitlements noch Cloud. Die Übertragung selbst ist also die leichteste Teilaufgabe;
die Hülle und die Signatur sind die schweren.

Die Zielsetzung „ohne Umweg über Dateien, Fotos oder Zwischenablage“ wird von **beiden** Stufen
vollständig erfüllt — auch von Stufe 1.

**Stand 12.12.2026:** Das bezahlte Apple-Entwicklerprogramm ist **noch nicht aktiv** (die
Team-ID in `_shared/config/Signing.local.xcconfig` ist leer). Stufe 2 (CloudKit) ist damit bis zum
Abschluss von Teil E blockiert; **der nächste Schritt ist Stufe 1** — Hülle, VisionKit-Scan und
lokale Übertragung. Die Hülle ist ohnehin der Löwenanteil und wird für Stufe 2 unverändert
weiterverwendet; nichts wird umsonst gebaut.

## 1. Was W5 technisch verlangt

Die geplante native iOS-Hülle (WKWebView + `CashCountKit`) nimmt den Beleg auf und übergibt ihn
an den Mac. Für die Aufnahme selbst ist VisionKit vorgesehen (`VNDocumentCameraViewController`,
iOS 13+): Kanten automatisch erkennen, Perspektive korrigieren, Bildqualität beurteilen. Für die
Übertragung gibt es zwei erprobte Mechanismen:

- **Netz-Framework** (`NWListener`, `NWBrowser`, `NWConnection`) — Punkt-zu-Punkt über WLAN,
  ohne Server, ohne Cloud. Als Transport gewählt, weil Multipeer Connectivity in macOS/iOS 27
  als veraltet markiert ist (E11).
- **CloudKit** — beide Geräte greifen auf dieselbe iCloud-Datenbank zu (private Database des
  eigenen Apple-IDs).

Beide Wege erfüllen die Vorgabe „kein Umweg“: Der Beleg wird auf dem iPhone aufgenommen und
taucht in der Mac-App auf — ohne Datei, ohne Fotomediathek, ohne Zwischenablage.

## 2. Die harte Grenze: CloudKit braucht ein bezahltes Konto

Apple führt CloudKit als Capability, die an die Mitgliedschaft gekoppelt ist. Die Roh-Tabellen
(geprüft am 12.12.2026) zeigen:

| Capability | iOS · ADP | iOS · ADEP | iOS · kostenlos | macOS · ADP | macOS · Developer ID | macOS · kostenlos |
| --- | --- | --- | --- | --- | --- | --- |
| iCloud: CloudKit | ✔ | ✔ | — | ✔ | ✔ | — |
| Push notifications | ✔ | ✔ | — | ✔ | ✔ | — |

„Kostenlos“ meint das kostenlose *Apple Developer*-Konto (Personal Team). Dort sind beide
Capabilities **nicht** verfügbar. Zwei Folgen:

1. **iOS-Seite:** Ohne bezahltes Konto lässt sich die Capability „iCloud: CloudKit“ gar nicht
   aktivieren — CloudKit ist auf dem iPhone also grundsätzlich ausgeschlossen.
2. **macOS-Seite:** Hier genügt die **Developer-ID-Signatur**, es braucht keinen Mac App Store.
   Das ist der übliche Weg für ausserhalb des Stores verteilte Mac-Apps.

Apples Einleitungsseite bestätigt dieselbe Voraussetzung: „Before you proceed, verify that your
Apple Developer Program membership is active and has admin permissions.“

**Befund im Repo:** Die Konfiguration ist auf ein bezahltes Konto ausgerichtet, aber noch nicht
darauf. `_shared/config/Signing.xcconfig:21-25` unterscheidet `SIGNING_PROFILE = FREE | PAID`
und vermerkt bei FREE ausdrücklich „kein iCloud“; gesetzt ist `PAID`. Die Team-ID ist noch
**leer** (`_shared/config/Signing.local.xcconfig`: `DEVELOPMENT_TEAM =`).

**Kurz:** W5-Cloud ist ein Ziel, das die Konto-Vorbereitung (Teil E) voraussetzt — nicht umgekehrt.

## 3. Was für CloudKit am Repo noch fehlt (Mac-Seite)

| Punkt | Fundstelle | Ist | Muss werden |
| --- | --- | --- | --- |
| Signatur | `desktop/scripts/build-mac.sh:145` | `codesign --force --sign -` (ad hoc) | `codesign --sign "Developer ID Application: …" --options runtime --timestamp` plus Notarisierung |
| Entitlements | `desktop/config/CashCount.entitlements:8-9` | nur `network.client` / `network.server` | zusätzlich `com.apple.developer.icloud-container-identifiers`, `com.apple.developer.icloud-services` = `CloudKit`, `aps-environment` |
| Provisioning | — | keins | `Contents/embedded.provisionprofile` mit dem iCloud-Container |
| Info.plist | `desktop/scripts/build-mac.sh:124`, `:136` | wird erzeugt, `LSMinimumSystemVersion` 12.0 | zusätzlich `UIBackgroundModes` (`remote-notification`), `NSLocalNetworkUsageDescription`, `NSBonjourServices`, `NSCameraUsageDescription` (W2) |
| iOS-Target | `src/` ist die PWA | kein Xcode-Projekt im Repo | eigener iOS-Target `de.sws.cashcount.ios` (`docs/account/NAMESPACE.md` §2.2) |
| CloudKit-Schema | — | — | Record-Typ `PendingReceipt`; Schema in die **Produktionsumgebung** deployen |

Der Build läuft heute über SwiftPM plus Shell-Skript, **ohne Xcode**. Ein eingebettetes
Provisioning-Profil und ein zweiter, iCloud-spezifischer Entitlements-Satz sind deshalb
**von Hand** in das Skript zu übernehmen — Xcode übernimmt das nicht für uns.

## 4. Stufe 1 — das Netz-Framework (lokal, ohne CloudKit)

Die lokale Übertragung braucht **keine** iCloud-Entitlements, **keinen** Container und **kein**
Konto. Der Preis sind zwei Info.plist-Einträge und eine Lebensregel:

- `NSLocalNetworkUsageDescription` — Apple technote TN3179: die Suche nach dem Mac läuft über
  Bonjour und fällt damit unter die lokale Netz-Zustimmung (iOS 14+, macOS 15+).
- `NSBonjourServices` — der Service-Typ als `_<typ>._tcp` (hier `_cc-receipts._tcp`).
- **Beide Apps müssen im Vordergrund laufen.** Wird eine App in den Hintergrund geschoben,
  endet die Sitzung; das ist der Hauptunterschied zur Cloud-Variante.

Die Sitzung ist verschlüsselt: die beiden Seiten tauschen einen vorläufigen Schlüssel aus
(X25519) und verschlüsseln danach jeden Rahmen mit ChaCha20-Poly1305 — im WLAN ist kein Beleg
mitlesbar. Es gibt keinen Schlüssel im Programm.

Für den Prototyp reicht die Installation der iOS-App per Xcode — auch mit kostenlosem Personal
Team (7-Tage-Profil; alle sieben Tage neu installieren). Notarisierung, CloudKit, Container und
Provisionierung entfallen vollständig.

Der Aufwand teilt sich ungleich: die iOS-Hülle ist der Brocken, die Übertragung ist ein
Transportmodul in `CashCountKit` (senden) plus ein Empfänger im Mac-Host (empfangen).

## 5. Stufe 2 — CloudKit

**Container.** Ein Container `iCloud.<Bundle-ID>`; beide Apps werden als erlaubte Apps
eingetragen (Mac `de.sws.cashcount.budget`, iOS `de.sws.cashcount.ios`).

**Private Database.** Die Datensätze sind nur für den angemeldeten Apple-ID sichtbar — kein
Dritter, kein gemeinsamer Container, kein fremder Dienst. Voraussetzung ist, dass auf beiden
Geräten derselbe Apple-ID angemeldet ist.

**Ablauf.**

1. iPhone: `CKRecord` `PendingReceipt` (uuid, JPEG-BLOB, `capturedAt`, Status `pending`) in die
   private Database schreiben.
2. Mac: `CKQuerySubscription` auf `PendingReceipt` — jede Änderung erzeugt eine
   Push-Nachricht; alternativ (schlichter) Abfrage beim Öffnen der App.
3. Mac: Datensatz laden → Bild an den vorhandenen `ReceiptService` → Auswertung → Prüfbildschirm
   → Buchen.
4. Nach erfolgreichem Buchen: Datensatz in der Cloud löschen. Es bleibt kein Stapel stehen.

**Push oder Abfrage.** `CKQuerySubscription` liefert Push; dafür braucht die App
`aps-environment` und den Background-Mode `remote-notification`. Ohne Push genügt die Abfrage
beim Öffnen — das spart zwei Entitlements und ist für den Anfang die unkompliziertere Variante.

**Entwicklungs- gegen Produktionsumgebung.** Aus Xcode gebaute Apps sprechen den
**Entwicklungs**-Container an, ausserhalb des Stores gebaute Apps den **Produktions**-Container.
Ein in der Entwicklung angelegtes Schema muss vor der ersten Verteilung in die Produktion
overtragen werden — sonst funktioniert die App beim Entwickler und beim Nutzer nicht.

**Kontingent.** Das bezahlte Programm enthält grosszügigen CloudKit-Speicher (Apple nennt „up to
1 PB“ je App). Für diesen Zweck ist das bedeutungslos: die Bilder liegen ohnehin nur bis zum
Buchen in der Cloud.

## 6. Was CloudKit an der Entscheidung E3 ändert

E3 („Der Bildinhalt reist nie mit den Daten“) bleibt für **Ledger, Geräte-Sync (GitHub) und
Export** unverändert — dort landet der Bildinhalt nach wie vor nie.

Neu und ausdrücklich: Auf dem Cloud-Weg verlässt das Bild das Gerät. Es landet in der privaten
iCloud-Datenbank des eigenen Apple-IDs (Apples eigene, verschlüsselte Infrastruktur, kein
Dritter) und wird nach dem Buchen gelöscht. Das ist eine bewusste, befristete Ausnahme von E3,
keine Aufweichung der GitHub-Regel.

## 7. Aufwand und Reihenfolge der Pakete

| Paket | Inhalt | Braucht das Konto? | Größenordnung |
| --- | --- | --- | --- |
| **R8a** | iOS-Hülle: Xcode-Target, WKWebView, App-Delegate, Bundle-ID `de.sws.cashcount.ios` | nein (Personal Team reicht für die Installation) | groß — der eigentliche Brocken |
| **R8b** | VisionKit-Scan: `VNDocumentCameraViewController`, Qualitätsprüfung, Bestätigung, Kompression auf 1600 px | nein | mittel |
| **R8c** | lokale Übertragung: Transport über das Netz-Framework in `CashCountKit`, Empfänger im Mac-Host | nein | klein |
| **R8d** | Cloud-Übertragung: CloudKit-Upload (iPhone), Subscription + Eingang (Mac) | **ja** | mittel, plus Container-/Profil-Arbeit |
| **R8e** | Abnahme: 3–5 echte Belege end-to-end, Kosten pro Beleg, Kurzbericht | je nach Weg | klein |

Die Reihenfolge ist bewusst: R8a und R8b sind der Nutzen, R8c macht den Zielablauf sofort
lauffähig, R8d ist die Ergänzung für „Mac steht nicht daneben“.

## 8. Risiken

- **Die iOS-Hülle ist der Löwenanteil.** Es gibt kein Xcode-Projekt im Repo; `src/` ist die PWA.
- **VisionKit läuft nur auf echten Geräten** (kein Simulator) und braucht die Kamera-Freigabe.
- **Lokale Sitzungen sind zerbrechlich** — Hintergrundaus, WLAN-Wechsel oder ein gesperrtes
  Gerät beenden die Verbindung; der Mac muss die App geöffnet haben.
- **Notarisierung** ist Teil E und gehört in denselben Strang wie die Developer-ID-Signatur.
- **Produktions-Schema vergessen** — der klassische CloudKit-Fehler: „läuft bei mir, läuft beim
  Nutzer nicht“.
- **Das Namenspräfix `de.sws`** muss im neuen Team registrierbar sein (offene Frage aus
  `docs/account/NAMESPACE.md`).
- **Datenschutz:** E3 wird auf dem Cloud-Weg verletzt (Abschnitt 6) — das ist eine Entscheidung des
  Nutzers, kein Detail.

## 9. Empfehlung

1. **R8a + R8b bauen** (iOS-Hülle, VisionKit) — sie sind der Nutzen und brauchen kein Konto.
2. **R8c (lokale Übertragung) folgt darauf** — damit ist „Beleg mit dem iPhone aufnehmen, ohne Umweg“
   erfüllt, ohne auf den Konto-Strang zu warten.
3. **R8d (CloudKit) als Folge von Teil E** — Container, Provisioning, Developer-ID-Signatur und
   Notarisierung sind derselbe Strang; CloudKit gehört dazu, statt daran vorbei geplant zu werden.

Wer das Konto ohnehin bezahlt, kann die Reihenfolge 2 und 3 tauschen: dann CloudKit zuerst.

## 10. Quellen

- Apple, Capability-Tabellen (Roh-HTML geprüft):
  [iOS](https://developer.apple.com/help/account/reference/supported-capabilities-ios/),
  [macOS](https://developer.apple.com/help/account/reference/supported-capabilities-macos/)
- Apple, [Enabling CloudKit in Your App](https://developer.apple.com/documentation/cloudkit/enabling-cloudkit-in-your-app)
  (Mitgliedschaft, Container `iCloud.<Bundle-ID>`, Push wird automatisch mitgesetzt)
- Apple, [TN3179 — Understanding local network privacy](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)
  (Bonjour, `NSLocalNetworkUsageDescription`, `NSBonjourServices`)
- Apple, [CKQuerySubscription](https://www.developer.apple.com/documentation/cloudkit/ckquerysubscription)
- Apple, [CloudKit](https://developer.apple.com/icloud/cloudkit/) und
  [Apple Developer Program — Membership Details](https://developer.apple.com/programs/whats-included/)
  (Speicher-Kontingent)
- Repo: `desktop/scripts/build-mac.sh:124`, `:136`, `:145` · `desktop/config/CashCount.entitlements:8-9` ·
  `_shared/config/Signing.xcconfig:21-25` · `docs/account/NAMESPACE.md`
