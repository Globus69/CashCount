# Nächster Schritt: das bezahlte Apple-Entwicklerprogramm

**Stand:** 12.12.2026 · **Zweig:** `account-prep` · **Zugehörig:** `docs/account/IST-ANALYSE.md`,
`docs/account/NAMESPACE.md`, `docs/receipts/UEBERTRAGUNG.md`

Dieser Schritt ist **eigenständig vom Konto**, aber **Voraussetzung für den Hauptweg** der
Belegübertragung: Seit der Entscheidung **E15 (12.12.2026)** gehen die Belege über die private
iCloud-Datenbank zum Mac, das lokale Netz ist der Notweg (E15,
`docs/receipts/ENTSCHEIDUNGEN.md`). CloudKit braucht eine Team-ID, einen Container und ein
bereitgestelltes Schema — ohne das bezahlte Programm gibt es keine Cloud-Übertragung.

Die App-Erfahrung blockiert das trotzdem nicht: Scannen, Kopplung und die Übertragung im lokalen
Netz laufen heute mit dem kostenlosen Team. Das Konto bringt zusätzlich die Mac-Signatur
(Developer ID, Notarisierung) und beendet die 7-Tage-Neuinstallation.

## Was das Konto bringt

| | **kostenloses Team (jetzt)** | **bezahltes Programm** |
| --- | --- | --- |
| Profil der iOS-App | **7 Tage** — danach neu bauen und neu installieren | **1 Jahr** |
| Team-ID | persönlich (`LWN26GD4AC`), keine eigenen IDs reservierbar | eigene Team-ID, eigene App-IDs, eigene Entitlements |
| TestFlight | nein | ja — verteilbare Beta ohne App Store |
| Notarisierung (Mac) | nein | ja — Developer ID + Hardened Runtime |
| iCloud / CloudKit | nein | ja (private Datenbank) |
| Push | nein | ja |
| Grenzen | 3 App-IDs je Gerät, 10 neue IDs je 7 Tage, 3 Geräte je 7 Tage | keine |
| Kosten | keine | 99 USD je Mitgliedschaftsjahr (lokal abgerechnet, abhängig von der Region) |

Quelle: Apple — „Become a member“ und „Membership Details“ (developer.apple.com/programs/enroll/
bzw. /programs/whats-included/, abgerufen 12.12.2026). Die Capability-Tabelle in
`docs/account/IST-ANALYSE.md` §8 belegt, welche Fähigkeiten es im kostenlosen Tier nicht gibt.

## Der Zeitdruck: die 7-Tage-Profile

- Die **HabitsHealth**-App hat ein 7-Tage-Profil, das am **18.12.2026 07:35 UTC** abläuft.
- Die **CashCount-iOS-App** nutzt dasselbe Team; ihr Profil läuft am **19.12.2026** ab.

Nach diesem Datum startet die installierte App nicht mehr (das Profil ist abgelaufen). Sie muss
neu gebaut und neu installiert werden — mit dem kostenlosen Team also **alle sieben Tage**. Bei zwei
Apps und einem Mac ist das unbrauchbar. Das ist der praktische Grund, das Programm zu kaufen,
nicht der Cloud-Weg.

## Was ohne Konto schon läuft (und deshalb nicht wartet)

Diese Wege laufen heute und bleiben bestehen — sie sind der Notweg, wenn die Cloud gerade nicht
da ist:

- Die iPhone-App: Hülle, PWA, VisionKit-Scan, PIN-Kopplung, lokale Übertragung über das
  Netz-Framework — alles mit dem kostenlosen Team.
- Die Mac-App: Anzeige des PIN, Prüfbildschirm, Auswertung, Buchen.
- Der GitHub-Abgleich der Bestände zwischen Geräten.

## Die Schritte nach dem Kauf

1. **Einschreiben** auf developer.apple.com/programs/enroll/ — Apple-ID mit Zwei-Faktor,
   Namens- und Adressangaben, Zustimmung zur Lizenz. Die Prüfung durch Apple dauert üblicherweise
   ein bis zwei Werktage.
2. **Team-ID notieren** (zehn Zeichen). Sie steht **nie** im Repository — sie kommt in
   `_shared/config/Signing.local.xcconfig` (gitignoriert) in die Zeile `DEVELOPMENT_TEAM =`.
   Der Pfad steht in `ios/config/Signing.xcconfig` und `desktop/config/Signing.xcconfig` bereits
   bereit; nichts am Code muss geändert werden.
3. **Prüfen:** `scripts/account/check-signing.sh --profile paid` muss ohne Fehler durchlaufen.
   (Im Zustand vom 12.12.2026 meldet er zwei Fehler: fehlende Team-ID im lokalen Profil und die
   Team-ID in zwei Doku-Sätzen der IST-Analyse — letzteres ist als K7 dokumentiert und wird mit
   dem Umstieg bereinigt.)
4. **Neu bauen und installieren:** der Gerätebuild mit `CASHCOUNT_DEVELOPMENT_TEAM=<Team-ID>`
   `ios/scripts/build-ios.sh --device <UDID>`. Danach gilt das Profil ein Jahr, nicht sieben Tage.
5. **Mac-App (Teil E):** Developer-ID-Zertifikat ausstellen, Hardened Runtime aktivieren,
   `notarytool` und Stapel. Erst dann lässt sich die Mac-App ohne Gatekeeper-Sperre verteilen.
6. **Erst danach die Cloud (Stufe 2, der Hauptweg nach E15):** iCloud-Container
   `iCloud.de.sws.cashcount` anlegen, beide Bundle-IDs (`de.sws.cashcount.budget`,
   `de.sws.cashcount.ios`) freigeben, CloudKit-Schema entwickeln und bereitstellen. Das Modell und
   die Regeln liegen schon im `CashCountKit` (`CloudReceiptStore.swift`); offen sind die
   Container-Anbindung, die Subscription und der Eingang am Mac.

## Was beim Wechsel bricht — und was nicht

Die Regeln stehen in `docs/account/NAMESPACE.md` (N1–N8) und sind so gebaut, dass der Wechsel
**keine Daten kostet**:

- **Die Bundle-IDs bleiben** `de.sws.*` (N8) — die Apps bleiben dieselben.
- **Die Sync-Formate bleiben** Ledger v2 und Budget v1 (N7) — die Datenbestände bleiben
  lesbar.
- **Der Datenordner der Mac-App hängt nicht an der Bundle-ID** (N5) — der Bestand bleibt,
  auch wenn die Kennung wechselt.
- **Die Team-ID steht nie im Repo** (N3) — der Wechsel ist ein Eintrag in einer lokalen Datei.

Was tatsächlich neu gemacht werden muss: die **Keychain-Einträge** der HabitsHealth-App haben
heute keine Access-Group (S6/S7 in der IST-Analyse) und sind im neuen Team **nicht mehr
lesbar** — das Token muss einmal neu gekoppelt werden. Das ist eine einmalige Handlung.

## Die offene organisatorische Frage

Vor dem Kauf ist eine Entscheidung zu treffen:

- **Einzelperson** — schnell, ohne Firmennachweis. Reicht für Developer ID, TestFlight und
  CloudKit.
- **Organisation** — nötig, wenn die App später über den App Store unter einem Firmennamen
  erscheinen soll oder wenn Rechnungen an eine Firma gehen.

Für die persönliche Nutzung ist die Einzelperson ausreichend; die Entscheidung kann später
geändert werden (die App-IDs bleiben erhalten).

## Was nach dem Kauf noch offen ist

- Die Entscheidung **WLAN oder Cloud** (`docs/receipts/UEBERTRAGUNG.md`): mit bezahltem Konto
  ist CloudKit nur noch Arbeit, aber keine, die etwas brennt.
- Der iCloud-Container-Name und die Freigabe der beiden Bundle-IDs.
- Teil E der Release-Pipeline: Developer ID, Hardened Runtime, Notarisierung.
