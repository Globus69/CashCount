# Ist-Analyse: Apple-Entwickler-Account, Umstieg vor Go-live

**Stand:** 2026-12-11 · **Zweig:** `account-prep` (CashCount) · **Methode:** ausschliesslich Lesen
(Read/Grep), kein Build, keine Dateianderung, kein Git-Befehl mit Schreibwirkung.

**Zweck:** Alle Fundstellen erfassen, die sich beim Umstieg vom kostenlosen Personal Team
auf den bezahlten Apple-Entwickler-Account (Einzelperson, **neue Team-ID**) aendern oder brechen.
Jede Fundstelle ist mit `Datei:Zeile` belegt. Risikoklassen:

| Klasse | Bedeutung |
|---|---|
| **HART** | Build, Signierung oder App-Start bricht sofort und sichtbar ab. |
| **STILL** | Daten- oder Zugriffsverlust ohne Fehlermeldung; die App wirkt "frisch". |
| **KOSMETISCH** | Kein Einfluss auf Funktion oder Daten; nur Doku/Optik. |

**Repros:** `/Users/SWS/DEVELOP/CashCount` (Hauptprojekt, PWA + native macOS-App),
`/Users/SWS/DEVELOP/HabitsHealth` (zweite App, native iOS + macOS). App 3 existiert noch nicht
und dient nur als Vorlage.

---

## 0. Kurzfazit

1. **CashCount ist heute kein Apple-Developer-Client.** Die eigentliche App ist eine PWA
   (`src/`, Web-App, Daten im Browser-IndexedDB). Sie braucht **keinen** Apple-Account.
2. **Die native macOS-App (`desktop/`) ist ad-hoc signiert** (`codesign --force --sign -`).
   Sie hat **keine** Team-ID, **kein** Xcode-Projekt, **keine** Entitlements. Der Umstieg ist hier
   kein "Umstellen", sondern das **erste Einfuehren** einer echten Signatur (Developer ID +
   Hardened Runtime + Notarisierung).
3. **Die native iOS-Huelle fuer CashCount existiert im Repo nicht.** Kein `ios/`-Verzeichnis,
   kein CashCountKit, kein Widget, kein App-Group-Entitlement, kein `native-state.json`.
   Alles dazu ist **Plan**, nicht Bestand. Jede Aussage dazu unten ist als Planung gekennzeichnet.
4. **HabitsHealth iOS ist der einzige heute wirklich teamgebundene Apple-Client.** Kein
   `DEVELOPMENT_TEAM` im Repo (teamunabhaengig, gut), aber **HealthKit-Entitlement**,
   **zwei Keychain-Eintraege ohne Access-Group** und der **App-Container mit `mobile-state.json`**
   sind die drei echten Teamwechsel-Brisen.
5. **Der teuerste Fehler in CashCount ist ein anderer als die Signatur:** Die Bundle-ID
   `de.sws.cashcount.budget` hat **Doppelrolle** — Code-Signatur-Identitat *und* Name des
   Application-Support-Ordners (`desktop/native/Storage.swift:406`). Aendert sich die ID,
   startet die App **stillschweigend mit leerem Bestand**.
6. **Fuer das kostenlose Team fehlt keine benoetigte Capability.** Beide Projekte brauchen
   aktuell nur HealthKit (iOS) bzw. nichts (macOS) — beides ist im free-Tier verfuegbar
   (Abschnitt 8). Die Grenzen des free-Teams (7 Tage Profil, 3 Apps/Geraet, 10 App-IDs/7 Tage)
   sind trotzdem der eigentliche Grund fuer den Umstieg.

---

## 1. CashCount PWA (`src/`) — kein Apple-Bezug

Die PWA laeuft als Web-App (live: `https://globus69.github.io/CashCount/`). Sie hat **keine**
Bundle-ID, **keine** Entitlements, **kein** Keychain, **keine** Signatur. Apple-Account
irrelevant — ausser die App wird spaeter nativ umhuellt.

| Merkmal | Fundstelle | Befund | Risiko |
|---|---|---|---|
| Datenhaltung | `src/js/db.js:5` | IndexedDB `DB_NAME = 'cashcount'`, `DB_VERSION = 2` | KOSMETISCH |
| Stores | `src/js/db.js:5-6` | settings, accounts, categories, transactions, transfers, recurring (6) | KOSMETISCH |
| Export-Format | `src/js/db.js:258-268` | `exportAll()` = `{meta:{app:'CashCount',version:2,exportedAt}, settings, accounts, categories, transactions, transfers, recurring}` | KOSMETISCH |
| Import | `src/js/db.js:277-322` | strikt validierend, atomar (`tx.abort()`) | KOSMETISCH |
| Token | `src/js/sync.js:13`, `:12`, `:28-29` | `cc-sync-token` / `cc-sync-repo` **im Klartext in localStorage** | KOSMETISCH (fuer Apple), aber Sicherheitsrelevant |
| Token im UI | `src/js/app.js:1174-1176` | Token wird im Klartext zurueck ins Formularfeld geschrieben | KOSMETISCH |
| Bearer-Header | `src/js/sync.js:58-64` | `Authorization: Bearer <token>` | KOSMETISCH |
| Sync-Datei | `src/js/sync.js:10` | nur `cashcount-data.json` (Ledger v2) | KOSMETISCH |
| Sync-URL | `src/js/sync.js:55-57` | `https://api.github.com/repos/{repo}/contents/{file}` | KOSMETISCH |
| Push-Vergleich | `src/js/sync.js:83-89`, `:90-113` | kanonischer `stable()`-Vergleich, kein Schein-Commit | KOSMETISCH |
| Pull | `src/js/sync.js:114-120` | **ersetzt** den lokalen Bestand | STILL (Konflikt per `window.confirm`, `src/js/sync.js:139-145`) |
| Intervall | `src/js/sync.js:19`, `:20` | 5 min / 8 s Debounce | KOSMETISCH |
| Service Worker | `src/service-worker.js:5`, `:6-24`, `:26-31`, `:33-40`, `:43-48` | `CACHE_VERSION = 'cashcount-v15'`, App-Shell 17 Eintraege, `cache.addAll` atomar, cache-first | KOSMETISCH |
| Manifest | `src/manifest.webmanifest` | `name` "CashCount — Kassenbuch", `short_name` CashCount, `display standalone`, **kein `id`-Feld** | KOSMETISCH |
| Touch-Icon | `src/index.html:12` | 180 px, **nicht** im Manifest | KOSMETISCH |
| Ortslernen | `src/js/places.js:3-4`, `:52-57` | Radius 50 m, max. Genauigkeit 75 m, `enableHighAccuracy`, 8 s Timeout | KOSMETISCH |
| Ort am Datensatz | `src/js/app.js:813-814`, `:805` | `transactions[].place`; **kein** separater `places`-Store; Ort bei jedem Speichern neu erfragt | KOSMETISCH |
| Backup-Datei | `src/js/exporter.js:65-68` | `cashcount-backup-<ts>.json` | KOSMETISCH |
| **Nicht vorhanden** | — | sessionStorage, WebCrypto/Keychain, `sync-journal.json`, `cashcount-budget-desktop.json` (nur Desktop), Push-API, eigenes URL-Schema, `de.sws.*`-Zeichenketten, App-UUID-Namensraeume, Analytics/Sentry, `navigator.storage.persist()`, Bridge `window.cashCountNative` | — |

**Konsequenz fuer den Umstieg:** Die Daten der PWA haengen am **Web-Origin**, nicht an einer
Bundle-ID. Eine WKWebView in einer nativen Huelle hat einen eigenen Website-Data-Store und
sieht die Browser-Daten **nicht**. Ohne Export/Import geht kein Bestand mit. Verlustfreier Weg:
`cashcount-data.json` per Sync in die native Instanz ziehen und ueber `DB.importAll` einlesen
(gleiche IDs, `meta.version: 2`). **Konfigurationsverlust bleibt:** Token, Repo,
`cc-sync-enabled` und `cc-place-enabled` muessen neu gesetzt werden.

---

## 2. CashCount macOS-App (`desktop/`) — ad-hoc signiert, kein Team

### 2.1 Identitaet, Signatur, Provisioning

| Merkmal | Fundstelle | Befund | Risiko |
|---|---|---|---|
| Bundle-ID (Erzeugung) | `desktop/scripts/build-mac.sh:107` | `CFBundleIdentifier = de.sws.cashcount.budget` — **einzige** Erzeugungsstelle (Plist ist ein Heredoc im Skript, `:101-117`) | HART |
| Bundle-ID (Datenordner) | `desktop/native/Storage.swift:406` | `base.appendingPathComponent("de.sws.cashcount.budget", isDirectory: true)` | **STILL (Datenverlust)** |
| Bundle-ID (Freeze-Waechter) | `desktop/scripts/freeze-release.sh:132` | harte Zusicherung `CFBundleIdentifier != 'de.sws.cashcount.budget'` → `PLIST_INVALID` | HART (laut) |
| Bundle-ID (Doku) | `desktop/native/BRIDGE.md:31`, `desktop/NATIVE.md:3` | nennt `~/Library/Application Support/de.sws.cashcount.budget/` | KOSMETISCH |
| Signaturart | `desktop/scripts/build-mac.sh:120` | `codesign --force --sign -` → **ad-hoc**, keine Identitaet, kein Team | **HART (Hauptpunkt)** |
| Signaturpruefung | `desktop/scripts/build-mac.sh:121`, `desktop/scripts/freeze-release.sh:142-145` | `codesign --verify --strict` — prueft nur die eigene Signatur | KOSMETISCH |
| `DEVELOPMENT_TEAM` | — | **nicht vorhanden** (kein Xcode-Projekt) | — |
| `CODE_SIGN_STYLE` / `CODE_SIGN_IDENTITY` | — | **nicht vorhanden** | — |
| Provisioning-Profil | — | **nicht vorhanden** (kein `.mobileprovision`, kein `.provisionprofile`) — fuer macOS auch nicht noetig | — |
| Hardened Runtime | — | **nicht vorhanden** (kein `--options runtime`, kein `com.apple.security.runtime`) | HART (neu) |
| `spctl` / `notarytool` / `stapler` | — | **nicht vorhanden** | HART (neu) |
| Version | `desktop/scripts/build-mac.sh:108`, `:109` | `CFBundleVersion = 1`, `CFBundleShortVersionString = 1.0` (hart, nicht per Build-Setting) | KOSMETISCH |
| ATS | `desktop/scripts/build-mac.sh:115` | `NSAllowsLocalNetworking = true` (einzige Ausnahme) | KOSMETISCH |
| Build | `desktop/scripts/build-mac.sh:66-73` | `xcrun swiftc -swift-version 5 -O` ohne Xcode, ohne Entitlements, ohne Team-Flags | HART (hier einbauen) |

### 2.2 Entitlements

Es existiert **keine** `.entitlements`-Datei im ganzen `desktop/`-Baum. Die Info.plist wird
ausschliesslich als Heredoc erzeugt.

| Entitlement | Status | Erforderlich ab | Risiko |
|---|---|---|---|
| `com.apple.security.network.client` | **nicht vorhanden** | Developer ID + Hardened Runtime. Ohne das schlaegt **jeder** GitHub-Sync fehl (`GitHubTransport.swift:38`, `:69`, `:186`) | HART |
| `com.apple.security.network.server` | nicht vorhanden | nur bei App-Sandbox; dann bricht der lokale HTTP-Server ab (`Host.swift:71-72` → `NSApp.terminate`) | HART (falls Sandbox) |
| `com.apple.security.app-sandbox` | nicht vorhanden (Sandbox **aus**) | optional — **wird sie aktiviert, wandert der Datenroot** in `~/Library/Containers/<bundleID>/Data/...` → stiller Datenverlust | STILL |
| `com.apple.security.files.user-selected.read-write` | nicht vorhanden | bei Sandbox fuer Import/Export-Panels (`Host.swift:117`, `:238`, `:278`) | HART (falls Sandbox) |
| `keychain-access-groups`, `application-groups` | nicht vorhanden | kein Keychain, kein App-Group-Zugriff | KOSMETISCH |

### 2.3 Hart kodierte Kennungen

| Art | Fundstelle | Wert | Risiko |
|---|---|---|---|
| Dispatch-Queue-Label | `desktop/native/LocalHTTPServer.swift:6` | `de.sws.cashcount.budget.http` | KOSMETISCH (kein Entitlement) |
| Bridge-Name | `desktop/native/Host.swift:22`, `:34`, `:78` | `cashCountBridge` | KOSMETISCH |
| Remote-Dateinamen | `desktop/core/sync.mjs:4-5`, `desktop/native/GitHubTransport.swift:23` | `cashcount-data.json`, `cashcount-budget-desktop.json` | KOSMETISCH (GitHub, kein Apple) |
| Export-Dateiname | `desktop/native/Host.swift:279` | `CashCount-Budget-Backup.json` | KOSMETISCH |
| Datenformat-Version | `desktop/native/Storage.swift:58`, `:369`, `desktop/core/model.mjs:218`, `:230` | `budgetDesktopVersion = 1` | KOSMETISCH (Datenformat, **keine** Bundle-Version) |
| **Nicht vorhanden** | — | URL-Schemes (`CFBundleURLTypes`), UserDefaults-Suites (0 Treffer `UserDefaults` im ganzen `desktop/`), Logger-Subsysteme (`os_log`/`Logger`), BGTask-IDs, Notification-Kategorien, Widget-Kinds, App-Intent-Namen, `NSExtension`, `ITSAppUsesNonExemptEncryption` | — |

### 2.4 Speicherorte und Verhalten beim Teamwechsel

| Pfad | Fundstelle | Verhalten beim Teamwechsel |
|---|---|---|
| `~/Library/Application Support/de.sws.cashcount.budget/` | `Storage.swift:405-406` | **bleibt identisch**, solange die Bundle-ID gleich bleibt |
| `desktop-state.json` | `Storage.swift:399` | Hauptbestand (Budget, Plaene, Ziele, Umschlaege) |
| `account-config.json` | `Storage.swift:400` | Zusatzkonten |
| `sync-state.json` | `Storage.swift:401` | Sync-Checkpoint pro `owner/repo` — **geht verloren** ⇒ naechster Sync ohne Baseline ⇒ Revisionskonflikt |
| `sync-journal.json` | `Storage.swift:402` | offene Sync-Transaktion — **geht verloren** ⇒ Blockade "offenes Sync-Journal" |
| `before-import.json` | `Storage.swift:460` | Import-Backup — fehlt nach Pfadwechsel |
| Rechte | `Storage.swift:409-423` | Verzeichnis `0700`, Dateien `0600` (`:875`), `chmod`/`mkdir` mit `0o700` (`:420`, `:422`) |
| Elternpruefung | `Storage.swift:413-419` | `st_uid == getuid()` + Symlink-Abwehr ⇒ fremdes/umbenanntes Elternverzeichnis ⇒ Startabbruch mit Meldung |
| Journal-Rechtepruefung | `Storage.swift:595` | `st_mode & 0o077 != 0` ⇒ Sync-Journal unlesbar |
| WebKit-Daten | `desktop/native/Host.swift:54` | `websiteDataStore = .nonPersistent()` ⇒ **keine** persistenten Cookies/IndexedDB der WebView |
| Browser-Fallback | `desktop/core/persistence.mjs:4`, `:97` | `cashcount-budget-desktop-v1` in IndexedDB — die Host-App nutzt den Native-Bridge-Pfad, nicht IndexedDB |
| Lokaler Server | `desktop/native/LocalHTTPServer.swift:15`, `:38` | bindet nur an `127.0.0.1`, dynamischer Port; `BridgeValidation.swift:68` verlangt exakt `http://127.0.0.1:<port>` |

**Kernaussage:** Beim Teamwechsel **ohne** Bundle-ID-Aenderung bleibt der Datenbestand der Mac-App
**unangetastet** — die Daten liegen nicht in einem Sandbox-Container, sondern im
Application-Support-Ordner des Benutzers. Wird die ID geaendert oder die Sandbox aktiviert,
startet die App mit leerem Bestand, ohne Fehlermeldung. Deshalb: **Bundle-ID der Mac-App
unveraendert lassen** (sie haengt an keiner Team-ID) und die Datenordner-Kopplung zu einer
Konstante machen.

### 2.5 Token- und Geheimnisbehandlung

| Punkt | Fundstelle | Befund |
|---|---|---|
| Token nur im Arbeitsspeicher | `desktop/native/GitHubTransport.swift:20`, `:52`, `:32`, `:214` | lebt in der langlebigen `GitHubTransport`-Instanz des Hosts; ueberlebt **keinen** Neustart |
| einziger Austritt | `desktop/native/GitHubTransport.swift:105` | `Bearer <token>` als HTTP-Header |
| kein Token-Leak ueber die Bridge | `desktop/native/GitHubTransport.swift:59`, `desktop/SYNC.md:17` | `getConfig` liefert `{repo,configured}` ohne Token |
| Geheimfeld-Abwehr | `desktop/native/Storage.swift:293`, `:670`, `desktop/core/persistence.mjs:8`, `desktop/core/sync.mjs:6`, `:16` | Geheimfelder werden aus Exporten/Journals entfernt bzw. abgewiesen |
| **Keychain** | — | **nicht verwendet** (`SecItem`/`kSecClass` 0 Treffer) ⇒ **kein** teamgebundener Access-Group-Verlust auf dem Mac |
| Session | `desktop/native/GitHubTransport.swift:26` | `URLSession(configuration: .ephemeral)` — kein URL-Cache, keine Cookies |

**Merksatz fuer spaeter:** Soll die Mac-App kuenftig den Token persistent im Keychain halten,
wird die Access-Group `$(AppIdentifierPrefix)<TEAMID>.<bundleID>` — ein Teamwechsel loescht dann
still den Eintrag. Deshalb entweder **kein** Keychain (Status quo) oder eine **bewusst
teamuebergreifende** Access-Group mit ausdruecklichem Migrationspfad.

---

## 3. CashCount iOS-Huelle — **geplant, nicht im Repo**

Verifiziert: `ls ios` → **kein Verzeichnis**. Im gesamten Repo existiert **keine** Swift-Datei
ausserhalb von `desktop/native/`. Damit sind die im Auftrag genannten Bausteine
(CashCountKit, App Group `group.de.sws.cashcount`, `native-state.json`,
`widget-snapshot.json`, `inbox.json`, Keychain `de.sws.cashcount.github`, Widget, App Intents)
**Planungsgegenstand, kein Bestand**. Entsprechend ist fuer diese Huelle derzeit **nur** zu
belegen: welche Kennungen sie benoetigen wird und wie sie beim Teamwechsel reagieren.

| Geplante Kennung | Zweck | Risiko beim Teamwechsel |
|---|---|---|
| `de.sws.cashcount.ios` (Bundle-ID) | iOS-App | STILL — neue App-ID im neuen Team; alte App-Records gehoeren dem alten Team |
| `group.de.sws.cashcount` (App Group) | gemeinsamer Container fuer Widget + Bridge | STILL — Gruppe ist **teamgebunden**; im neuen Team neu registrieren, sonst `containerURL` = nil |
| `de.sws.cashcount.github` (Keychain-Service) | Token | STILL — Access-Group haengt am Team; Token neu eingeben (Plan: siehe Teil D) |
| `native-state.json` (App-Group-Container) | Daten | STILL — **im Gruppencontainer**, wandert mit der Gruppe; Umzugspaket noetig |
| `widget-snapshot.json` | Widget-Daten | STILL — gleiche Gruppe |
| `inbox.json` | Eingangsqueue | STILL — gleiche Gruppe |
| Widget-Kind / App-Intent-Namen | WidgetKit / App Intents | KOSMETISCH — Namen sind frei waehlbar; **nur** eindeutig halten |
| Notification-IDs / BGTask-IDs | — | KOSMETISCH — frei waehlbar; **nur** eindeutig halten |
| `NSLocationWhenInUseUsageDescription` | Ortslernen (PWA hat sie bereits) | HART — Pflicht-Usage-String, sonst Absturz bei Ortabfrage |

---

## 4. HabitsHealth iOS — der einzige teamgebundene Bestand

### 4.1 Identitaet, Signatur, Provisioning

| Merkmal | Fundstelle | Befund | Risiko |
|---|---|---|---|
| Bundle-ID (Quelle) | `ios/project.yml:18` | `PRODUCT_BUNDLE_IDENTIFIER: de.sws.habitshealh.ios` (Debug und Release identisch, kein `configs:`-Block) | STILL |
| Bundle-ID (generiert) | `ios/HabitsHealh.xcodeproj/project.pbxproj:215`, `:232` | dieselbe ID | STILL |
| `bundleIdPrefix` | `ios/project.yml:3` | `de.sws.habitshealh` — wird **nicht** in die ID eingerechnet | KOSMETISCH |
| `CODE_SIGN_STYLE` | `ios/project.yml:10`, `project.pbxproj:271`, `:336` | `Automatic` — kein festes Profil, kein manuelles Signieren | KOSMETISCH (positiv) |
| `DEVELOPMENT_TEAM` | — | **nicht vorhanden** (repo-weit 0 Treffer) ⇒ **kein Repo-Edit beim Teamwechsel noetig** | — |
| `PROVISIONING_PROFILE_*` | — | **nicht vorhanden** (repo-weit 0 Treffer) | — |
| `CODE_SIGN_IDENTITY` | `project.pbxproj:209`, `:226` | `"iPhone Developer"` (Legacy-Name, Xcode 7) | KOSMETISCH — bei `Automatic` ueberschreibt Xcode |
| `TARGETED_DEVICE_FAMILY` | `ios/project.yml:9` vs. `project.pbxproj:217`, `:234` | Projekt `1`, Target `"1,2"` ⇒ **effektiv iPhone + iPad** | KOSMETISCH, inkonsistent |
| `MARKETING_VERSION` / `CURRENT_PROJECT_VERSION` | — | **nicht vorhanden**; `Info.plist:9-10` hart auf `1.0` / `1` | KOSMETISCH |
| Team-ID im Repo | `docs/mobile-sync/06-github-abgleich.md:240`, `docs/ABSCHLUSS.md:51` | `LWN26GD4AC` nur in zwei Doku-Saetzen; dort auch „Profil gueltig bis 18.12.2026 07:35 UTC" | KOSMETISCH (Doku veraltet) |
| `*.mobileprovision` | `.gitignore:26` | **nicht versioniert** ⇒ Profil wird ausschliesslich lokal/Xcode verwaltet | — |

### 4.2 Entitlements

| Entitlement | Fundstelle | Status | Risiko |
|---|---|---|---|
| `com.apple.developer.healthkit` | `ios/HabitsHealh/HabitsHealh.entitlements:5` **und** `ios/project.yml:25` | **vorhanden** (Doppeldeklaration) | **HART** — ohne HealthKit-Capability in der neuen App-ID bzw. im neuen Profil bricht die Signierung ab |
| `keychain-access-groups` | — | **nicht vorhanden** (Negativbeleg: `kSecAttrAccessGroup` 0 Treffer in `ios/` und `sync-core/`) | STILL (siehe 4.4) |
| `application-groups` / `group.de.sws.habitshealh` | — | **nicht vorhanden** (0 Treffer) — heute auch nicht noetig, da es keine Extensions gibt | KOSMETISCH |
| App Sandbox | — | nicht vorhanden (auf iOS implizit) | — |
| `com.apple.developer.networking.client/server` | — | nicht vorhanden | — |
| `get-task-allow`, `aps-environment` | — | nicht vorhanden (kein Push) | — |

### 4.3 Info.plist

| Schluessel | Fundstelle | Befund | Risiko |
|---|---|---|---|
| `CFBundleIdentifier` | `ios/HabitsHealh/Info.plist:6` | `$(PRODUCT_BUNDLE_IDENTIFIER)` — Variable, kein hart kodierter Wert | KOSMETISCH (positiv) |
| `CFBundleShortVersionString` | `:9` | `1.0` hart kodiert (nicht `$(MARKETING_VERSION)`) | KOSMETISCH |
| `CFBundleVersion` | `:10` | `1` hart kodiert | KOSMETISCH |
| `NSHealthShareUsageDescription` | `:12` | vorhanden; Anzeigename wird im HealthKit-Dialog gezeigt | KOSMETISCH |
| `NSHealthUpdateUsageDescription` | — | **nicht vorhanden** — zulaessig, weil die App nur liest (`HealthImport.swift:45`, `:86`: `toShare: []`) | KOSMETISCH |
| `NSLocalNetworkUsageDescription` | `:13` | vorhanden (LAN-Verbindung zum Mac); braucht **kein** Entitlement | KOSMETISCH |
| `CFBundleURLTypes`, `UIBackgroundModes`, `ITSAppUsesNonExemptEncryption` | — | **nicht vorhanden** | KOSMETISCH |

### 4.4 Hart kodierte Kennungen und Speicherorte

| Art | Fundstelle | Befund | Risiko |
|---|---|---|---|
| Keychain-Service (Paarung) | `ios/HabitsHealh/Storage.swift:123` | `"de.sws.habitshealh.ios.pairing"`, Account = Geraete-UUID (`:125`) | **STILL** |
| Keychain-Zugriff ohne Access-Group | `Storage.swift:127-129`, `:138-141`, `:148-150` | **kein `kSecAttrAccessGroup`** ⇒ Eintrag liegt in der Default-Gruppe des Zertifikats = `LWN26GD4AC.de.sws.habitshealh.ios` | **STILL** — im neuen Team **nicht mehr lesbar** ⇒ `TokenVault.get` → nil ⇒ `missingToken` (`AppModel.swift:97`, `:192`, `:282`, `:431`) ⇒ **erneutes Koppeln noetig** |
| Keychain-Service (GitHub) | `ios/HabitsHealh/SyncSettings.swift:33` | `"de.sws.habitshealh.ios.github"` | **STILL** |
| Keychain-Zugriff ohne Access-Group | `SyncSettings.swift:39-41`, `:50-53`, `:60-62` | dito ⇒ `SyncTokenVault.get()` → nil ⇒ `missingToken`; Sync **stillschweigend aus** (`AppModel.swift:31`, `:245`, `:352`) | **STILL** — Token neu eingeben (`AppModel.swift:309-320`) |
| Keychain-Account fest | `SyncSettings.swift:34` | `"repository"` | KOSMETISCH |
| Datei-Schutz | `Storage.swift:133`, `SyncSettings.swift:45` | `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` | KOSMETISCH |
| App-Container | `Storage.swift:94-95`, `:96`, `:109` | `Application Support/HabitsHealth/mobile-state.json`; Container an **Bundle-ID + Team** gebunden; `isExcludedFromBackup = true` (`:101`) ⇒ **kein Migrationspfad** | **STILL** — `mobile-state.json` (Warteschlange, Snapshot, Kopplung, Sync-Konfiguration) **verliert sich ohne Fehler**; `Storage.swift:112` liefert leere `LocalState()` ⇒ App wirkt „frisch" |
| Start-Gate | `Storage.swift:103-106` | `guard … isExcludedFromBackup == true else { throw MobileError.dataCorrupt }` | HART (nur bei Verzeichnis-Verhaltenswechsel) |
| Datei-Schutzklasse | `Storage.swift:107-108`, `:118` | `completeUnlessOpen` / `.completeFileProtectionUnlessOpen` | KOSMETISCH |
| **Nicht vorhanden** | — | UserDefaults-Suites (0 Treffer), URL-Schemes (`CFBundleURLTypes` fehlt, `Views.swift:374` ist nur ein Eingabefeld), Notification-/BGTask-IDs (0 Treffer in `ios/` + `sync-core/`), Logger-Subsysteme (`os_log`/`Logger` 0 Treffer), Widgets/Extensions, App Intents | — |
| `Bundle.main.bundleIdentifier` | — | in `ios/` nicht verwendet; `HealthImport.swift:175` nutzt `HKSource.bundleIdentifier` (Datenquelle, nicht die eigene App) | KOSMETISCH |

**Merksatz:** Der Keychain-Verlust ist der einzige Teamwechsel-Fehler, der sich durch einen
**Code-Edit** beheben laesst — mit expliziter `kSecAttrAccessGroup` und einem
`keychain-access-groups`-Entitlement, das im neuen Team registriert sein muss. Alles andere
ist ein Portal-/Xcode-Vorgang.

### 4.5 Build-, Freeze- und Release-Vektor

| Punkt | Fundstelle | Befund | Risiko |
|---|---|---|---|
| Freeze vor jedem Build | `release/build-local.sh:23` | `release/freeze.py <manifest> --copy-to <source>` ⇒ SHA-256 ueber alle Quellen | HART fuer den Release-Prozess |
| hashgepinnte teamrelevante Dateien | `release/freeze.py:58`, `:66`, `:68`, `:77` | `project.pbxproj`, `.entitlements`, `Info.plist`, `project.yml` | HART — jede teamwechsel-bedingte Aenderung bricht `freeze --check` |
| Inventar-Erweiterung | `release/freeze.py` (`files()`) | neue Dateien unter `ios/` (z. B. zusaetzliche Entitlements-Datei) ⇒ „Neue Quell-/Testdatei nicht im Freeze-Inventar" | HART — `SOURCES` **vor** dem Anlegen erweitern |
| pbxproj wird neu erzeugt | `release/build-local.sh:37-38` | `xcodegen generate --spec project.yml` ⇒ Hand-Edits an der `pbxproj` gehen verloren ⇒ **Quelle der Wahrheit ist `ios/project.yml`** | KOSMETISCH, aber wichtig |
| iOS-Build signiert nicht | `release/build-local.sh:39-42` | `CODE_SIGNING_ALLOWED=NO build` ⇒ Pipeline braucht **kein** Team | KOSMETISCH (positiv) — erzeugt aber bewusst unsignierte Artefakte (`:46`) |
| Artefakt-Hashes | `release/build-local.sh:24-25`, `:46-47` | `ditto` + `shasum -a 256` ⇒ jede Quellaenderung invalidiert die alten Pruefsummen | HART fuer die Pruefkette |
| macOS-Build | `scripts/build-mac.sh:26`, `:37`, `:33` | `CFBundleIdentifier = de.sws.habitshealh.mac`, `codesign --force --deep --sign -` (ad-hoc), ATS `NSAllowsLocalNetworking` | KOSMETISCH — **kein** Developer-Team beteiligt |
| macOS-Gate | `release/build-local.sh:29-34` | `validate-bundle.py`, `plutil -lint`, `codesign --verify --deep --strict` | KOSMETISCH |
| Token dateibasiert (Mac/CLI) | `scripts/setup-sync-token.sh:18-19`, `:54-55`, `scripts/github-secret.sh:18-19`, `:49-50` | `~/.habitshealh/sync-token-<mac|iphone>.txt`, `~/.habitshealh/github-<pass|2fa>.txt`, `chmod 600`, Ordner `700` | KOSMETISCH — teamneutral, aber **ein weiterer Token-Ort** |

---

## 5. Sammeluebersicht: alle Apple-Kennungen im Bestand

| Kennung | Wert | Repo | Art | Teamgebunden |
|---|---|---|---|---|
| Bundle-ID (Mac) | `de.sws.cashcount.budget` | CashCount | Code-Signatur **und** Datenordner | nein, aber ID-Wechsel = Datenverlust |
| Bundle-ID (iOS, geplant) | `de.sws.cashcount.ios` | — | Plan | ja (App-ID) |
| Bundle-ID (Mac, HabitsHealth) | `de.sws.habitshealh.mac` | HabitsHealth | Code-Signatur (ad-hoc) | nein |
| Bundle-ID (iOS) | `de.sws.habitshealh.ios` | HabitsHealth | App-ID | ja |
| App Group (geplant) | `group.de.sws.cashcount` | — | Plan | ja |
| Keychain-Service | `de.sws.habitshealh.ios.pairing` | HabitsHealth | Keychain | ja (Default-Access-Group) |
| Keychain-Service | `de.sws.habitshealh.ios.github` | HabitsHealth | Keychain | ja (Default-Access-Group) |
| Keychain-Service (geplant) | `de.sws.cashcount.github` | — | Plan | ja |
| Queue-Label | `de.sws.cashcount.budget.http` | CashCount | Dispatch-Queue | nein |
| Team-ID | `LWN26GD4AC` | HabitsHealth | nur Doku | — |
| **Nicht vorhanden** | URL-Schemes, Widget-Kinds, App-Intent-Namen, Notification-IDs, BGTask-IDs, Logger-Subsysteme, UserDefaults-Suites | alle | — | — |

---

## 6. Release-Verifikation — was heute geprueft wird und was fehlt

| Pruefung | Fundstelle | Zustand |
|---|---|---|
| `plutil -lint` | `desktop/scripts/build-mac.sh:119`, `desktop/scripts/freeze-release.sh:142` | vorhanden |
| `codesign --verify --strict` | `desktop/scripts/build-mac.sh:121`, `desktop/scripts/freeze-release.sh:142-145` | vorhanden — prueft **nur** die eigene Signatur |
| Bundle-ID-Zusicherung | `desktop/scripts/freeze-release.sh:132-135` | vorhanden — **lauter** Waechter gegen ID-Drift |
| Ressourcen-Set + SHA-256 | `desktop/scripts/freeze-release.sh:147-167`, `:85-98` | vorhanden |
| Veraltungs-Waechter | `desktop/scripts/freeze-release.sh:186-192` | vorhanden (`STALE_APP`, mtime-Vergleich) — **wichtig**, wenn `build-mac.sh` umgebaut wird |
| Import-/Export-Vollstaendigkeit | `desktop/scripts/verify-release.sh:109-145` | vorhanden |
| Syntaxpruefung | `desktop/scripts/verify-release.sh:148-167` | vorhanden |
| Unveraenderter Quellstand | `desktop/scripts/verify-release.sh:170-249` | vorhanden |
| Node- + Native-Tests | `desktop/scripts/verify-release.sh:179-238` | vorhanden |
| Mobile-Baseline | `desktop/scripts/verify-release.sh:56`, `:61`, `:83-84` | vorhanden (fest verdrahtete Baseline `16cdb72`) |
| **Team-ID in der Signatur** | — | **FEHLT** (`codesign -dv --verbose=4`) |
| **Hardened Runtime** | — | **FEHLT** |
| **Entitlement-Abgleich** | — | **FEHLT** (`codesign -d --entitlements`) |
| **Notarisierung** | — | **FEHLT** (`xcrun notarytool`, `xcrun stapler validate`) |
| **Gatekeeper** | — | **FEHLT** (`spctl -a -vv`) |

**Bewertung:** Die Release-Verifikation prueft heute **keine** Signaturqualitaet. Beim Umstieg
muss sie um Team-ID, Hardened Runtime, Entitlements, Notarisierungs-Ticket und Gatekeeper
erweitert werden (Teil E).

---

## 7. Risikoregister

### 7.1 HART — bricht beim Wechsel sofort ab

| # | Fundstelle | Ursache | Behebung |
|---|---|---|---|
| H1 | `desktop/scripts/build-mac.sh:120` | ad-hoc `codesign --sign -` ⇒ nicht distributabel, nicht notarisierbar | Developer-ID-Identitaet + `--options runtime` + `--timestamp` + Entitlements-Datei |
| H2 | `desktop/scripts/build-mac.sh:66-73` | Build ohne Xcode ⇒ keine Signatur-Build-Settings | Signier-Schritt ins Skript; Team-ID als Platzhalter-Variable |
| H3 | fehlende Entitlements (ganz `desktop/`) | Hardened Runtime ohne `com.apple.security.network.client` ⇒ **jeder** GitHub-Sync scheitert | `desktop/native/CashCount.entitlements` anlegen |
| H4 | `ios/HabitsHealh/HabitsHealh.entitlements:5` + `ios/project.yml:25` | HealthKit-Entitlement ohne Capability im neuen Profil ⇒ Signierung bricht ab | HealthKit-Capability **vor** dem ersten Profil in der neuen App-ID aktivieren |
| H5 | kein `DEVELOPMENT_TEAM` (HabitsHealth) | altes Personal-Team-Profil gilt nur fuer `LWN26GD4AC` und laeuft am 18.12.2026 07:35 UTC ab ⇒ ohne neues Profil: „No profiles for 'de.sws.habitshealh.ios' were found" | Team in Xcode setzen, Bundle-ID anlegen, mit `-allowProvisioningUpdates` neu provisionieren — **kein Repo-Edit noetig** |
| H6 | `release/freeze.py:58`, `:66`, `:68`, `:77` | hashgepinnte Dateien ⇒ jede teamrelevante Aenderung bricht `freeze --check` | Manifest neu erzeugen, `release/build/*.sha256` neu schreiben |
| H7 | `release/freeze.py` (`files()`) | neue Dateien unter `ios/` ⇒ „nicht im Freeze-Inventar" | `SOURCES` **vor** dem Anlegen erweitern |
| H8 | `desktop/scripts/freeze-release.sh:132` | harte Bundle-ID-Zusicherung | ID-Konstante mitziehen (muss mitziehen, sonst Absicht) |
| H9 | `desktop/scripts/freeze-release.sh:186-192` | mtime-Vergleich ⇒ nach Umbau von `build-mac.sh` `STALE_APP` | Build nach Skriptaenderung ausfuehren |
| H10 | `ios/HabitsHealh/Storage.swift:103-106` | Start-Gate auf `isExcludedFromBackup` | Start-Gate auf dem Geraet pruefen, bevor gewechselt wird |
| H11 | `desktop/native/Host.swift:71-72` | `NSApp.terminate(nil)` bei Serverfehler | Server-Fehlerursachen (Sandbox `network.server`) beachten |
| H12 | `desktop/native/BridgeValidation.swift:68` | exakte Host/Port-Bindung `127.0.0.1:<port>` | keine Aenderung an Host/Port ohne Folge in `Host.swift` |
| H13 | `desktop/scripts/build-mac.sh:108` | `CFBundleVersion = 1` | Notarisierung braucht eine Build-Version; `1.0.0` ist ueblich (pruefen) |
| H14 | `desktop/native/Host.swift:117`, `:238`, `:278` | Datei-Panels ohne Sandbox-Entitlement | nur bei Sandbox-Aktivierung relevant |

### 7.2 STILL — Daten- oder Zugriffsverlust ohne Fehlermeldung

| # | Fundstelle | Ursache | Auswirkung |
|---|---|---|---|
| S1 | `desktop/native/Storage.swift:406` | Bundle-ID = Datenordnername | **Datenverlust** bei ID-Wechsel; App startet leer, alter Ordner bleibt verwaist |
| S2 | `desktop/native/Storage.swift:405` + App-Sandbox | Datenroot wandert in `~/Library/Containers/<bundleID>/Data/...` | stiller Datenverlust + Keychain-/TCC-Reset |
| S3 | `desktop/native/Storage.swift:401` | `sync-state.json` (Checkpoint) faellt aus | naechster Sync ohne Baseline ⇒ Revisionskonflikt |
| S4 | `desktop/native/Storage.swift:402`, `:595` | `sync-journal.json` faellt aus | offene Sync-Transaktion ⇒ Blockade "offenes Sync-Journal" |
| S5 | `desktop/native/Storage.swift:460` | `before-import.json` faellt aus | kein Import-Backup |
| S6 | `ios/HabitsHealh/Storage.swift:123`, `:127-129`, `:138-141`, `:148-150` | Keychain-Default-Access-Group | **Paarungs-Token unerreichbar** ⇒ erneutes Koppeln noetig |
| S7 | `ios/HabitsHealh/SyncSettings.swift:33`, `:39-41`, `:50-53`, `:60-62` | dito | **GitHub-Token unerreichbar** ⇒ Sync still aus ⇒ Token neu eingeben |
| S8 | `ios/HabitsHealh/Storage.swift:94-95`, `:96`, `:109`, `:101` | App-Container an Team gebunden, kein Backup | `mobile-state.json` **verliert sich ohne Fehler** ⇒ App wirkt frisch |
| S9 | geplante App Group `group.de.sws.cashcount` | Gruppe ist teamgebunden | `containerURL` = nil ⇒ Widget + Bridge ohne Daten (geplant) |
| S10 | geplanter Keychain `de.sws.cashcount.github` | Access-Group haengt am Team | Token-Verlust (geplant) |
| S11 | `src/js/sync.js:114-120`, `:139-145` | Pull **ersetzt** den lokalen Bestand; Konflikt nur ueber `window.confirm` | bei unaufmerksamer Bestaetigung geht der lokale Bestand verloren |
| S12 | `src/js/sync.js:13`, `:28-29`, `src/js/app.js:1174-1176` | Token im Klartext in localStorage | Token geht beim Geraetewechsel/Containerwechsel verloren; Neusetzen noetig |

### 7.3 KOSMETISCH

| # | Fundstelle | Fund |
|---|---|---|
| K1 | `ios/HabitsHealh/Info.plist:9-10` | `CFBundleShortVersionString = 1.0`, `CFBundleVersion = 1` hart kodiert |
| K2 | `desktop/scripts/build-mac.sh:108-109` | dieselbe Thematik fuer die Mac-App |
| K3 | `ios/project.yml:9` vs. `project.pbxproj:217`, `:234` | `TARGETED_DEVICE_FAMILY` inkonsistent (effektiv iPhone + iPad) |
| K4 | `project.pbxproj:209`, `:226` | `CODE_SIGN_IDENTITY = "iPhone Developer"` (Legacy) |
| K5 | `desktop/native/LocalHTTPServer.swift:6` | Queue-Label mit Bundle-ID |
| K6 | `desktop/native/BRIDGE.md:31`, `desktop/NATIVE.md:3` | Doku nennt den Datenordner mit Bundle-ID |
| K7 | `docs/mobile-sync/06-github-abgleich.md:240`, `docs/ABSCHLUSS.md:51` | Team-ID `LWN26GD4AC` und Ablaufdatum 18.12.2026 in der Doku |
| K8 | `desktop/release/RELEASE-CHECKLIST.md:34`, `desktop/release/PROJEKT-FORTSCHRITT.md:94` | „ad hoc signiert, keine Notarisierung" — nach dem Wechsel zu aktualisieren |
| K9 | `desktop/scripts/verify-release.sh:56` | hart verdrahtete Baseline `16cdb72` (kein Apple-Bezug, aber releasekritisch) |
| K10 | `ios/HabitsHealh/SyncSettings.swift:34` | Keychain-Account `"repository"` fest |
| K11 | `desktop/native/Host.swift:279`, `build-mac.sh:105-106` | Anzeigenamen |

---

## 8. Apple-Faehigkeiten: kostenloses Team vs. bezahlter Account

**Empirische Grundlage** (nicht angenommen):

* iOS — <https://developer.apple.com/help/account/reference/supported-capabilities-ios/>
  (Spalten: ADP | ADEP | Apple Developer (free)):
  **im free-Tier verfuegbar:** App Groups, Background Modes, Data Protection, HealthKit,
  HomeKit, Keychain Sharing, Maps.
  **nicht verfuegbar:** Push Notifications, iCloud (alle Varianten), Associated Domains,
  Sign in with Apple, Network Extensions, Personal VPN, In-App Purchase, App Attest.
* macOS — <https://developer.apple.com/help/account/reference/supported-capabilities-macos/>
  (Spalten: ADP | Developer ID | Apple Developer):
  Die Spalte **Developer ID** enthaelt u. a. **App Sandbox** und **Hardened Runtime**.
  Die Haken-Zeichen der Original-Tabelle sind im Textextract leer; der Spalteninhalt wurde
  ueber Sekundaerquellen abgesichert und ist in diesem Dokument als solcher gekennzeichnet.

**Folgerung fuer unsere drei Projekte:**

| Benoetigte Capability | CashCount | HabitsHealth | free-Tier ausreichend? |
|---|---|---|---|
| HealthKit | nein (geplant: nein) | **ja** (`ios/HabitsHealh/HabitsHealh.entitlements:5`) | **ja** — HealthKit ist im free-Tier verfuegbar |
| App Groups | geplant (`group.de.sws.cashcount`) | nein | **ja** — App Groups sind im free-Tier verfuegbar |
| Keychain Sharing | geplant | **nein** (nur Default-Group) | **ja** |
| Background Modes | nein | nein | entfaellt |
| Data Protection | implizit (iOS) | ja (`Storage.swift:107-108`) | **ja** |
| Push / iCloud / IAP | nein | nein | entfaellt |
| App Sandbox + Hardened Runtime (macOS) | **ja, geplant** (Developer ID) | optional | **ja** fuer Sandbox; Hardened Runtime mit Developer ID |

**Bedeutung:** Das **FREE-Profil muss keine bestehende Capability deaktivieren** — das entfaellt
eine der groessten Sorgen beim Teamwechsel. Was der bezahlte Account bringt, sind:

1. **TestFlight** (im free-Tier nicht vorhanden) ⇒ verteilbare iOS-Beta ohne App-Store.
2. **Notarisierung** (Developer ID + Hardened Runtime + `notarytool`) ⇒ verteilbare Mac-Beta
   ohne Gatekeeper-Sperre.
3. **Aufhebung der free-Grenzen:** 7 Tage Profilgueltigkeit, max. 3 Apps (IDs) pro Geraet,
   max. 10 neue App-IDs je 7 Tage, max. 3 Geraete je 7 Tage.
4. **Eigene Team-ID** ⇒ eigene App-ID-/Bundle-ID-Reservierung, eigene Entitlements,
   eigene Access-Groups.

**Freie-Team-Grenzen, die den Umstieg praktisch ausloesen:** Das Profil der HabitsHealth-App
laeuft am **18.12.2026 07:35 UTC** ab (alte 7-Tage-Profile). Ohne Bezahlteam muss alle 7 Tage
neu provisioniert und neu installiert werden — bei zwei apps und einem Mac ist das unbrauchbar.

---

## 9. Was sich beim Teamwechsel aendert bzw. bricht — Gesamtlijst

| # | Stelle | Aenderung beim Wechsel | Risiko | Handgriffe |
|---|---|---|---|---|
| 1 | `ios/project.yml:10` (HabitsHealth) | Team in Xcode/Signing setzen | HART | 1 (Portal + Xcode) |
| 2 | neue App-ID `de.sws.habitshealh.ios` im bezahlten Team | **neu registrieren**, HealthKit-Capability aktivieren | HART | 2 (Portal) |
| 3 | `ios/HabitsHealh/HabitsHealh.entitlements:5` | unveraendert, aber **Profil muss HealthKit enthalten** | HART | 1 |
| 4 | `ios/HabitsHealh/Storage.swift:123` | Keychain-Eintrag unerreichbar | STILL | Token neu eingeben / Koppeln |
| 5 | `ios/HabitsHealh/SyncSettings.swift:33` | Keychain-Eintrag unerreichbar | STILL | Token neu eingeben |
| 6 | `ios/HabitsHealh/Storage.swift:94-109` | `mobile-state.json` unerreichbar | STILL | Umzugspaket (Teil D) |
| 7 | `release/freeze.py:58,66,68,77` | Hashes invalidieren | HART | Manifest neu erzeugen |
| 8 | `release/freeze.py` (`files()`) | neue Datei-Liste | HART | `SOURCES` vorher erweitern |
| 9 | `desktop/scripts/build-mac.sh:107` | **unveraendert lassen**; Team kommt in die **Signatur**, nicht in die ID | STILL (bei Aenderung) | 1 Konstante + Generierung |
| 10 | `desktop/scripts/build-mac.sh:120` | ad-hoc → Developer ID + `--options runtime` + `--timestamp` | HART | Teil E |
| 11 | `desktop/scripts/build-mac.sh:66-73` | Build braucht Entitlements-Datei | HART | Teil C/E |
| 12 | `desktop/native/Storage.swift:406` | **unveraendert lassen** (Datenordner!) | STILL (bei Aenderung) | Konstante + Daten-Migrationspfad |
| 13 | `desktop/scripts/freeze-release.sh:132` | haelt die ID fest ⇒ schuetzt vor S1 | HART (laut) | mitziehen |
| 14 | `desktop/scripts/verify-release.sh` | Signaturpruefungen ergaenzen | HART (fehlend) | Teil E |
| 15 | `src/` (PWA) | **kein** Apple-Bezug ⇒ kein Eingriff | — | — |
| 16 | geplante iOS-Huelle + Widget | App-ID, App Group, Keychain neu registrieren | STILL | Teil D/C |
| 17 | `docs/mobile-sync/06-github-abgleich.md:240`, `docs/ABSCHLUSS.md:51` | Team-ID/Profil-Datum aktualisieren | KOSMETISCH | Doku-Commit |
| 18 | `desktop/release/RELEASE-CHECKLIST.md:34`, `PROJEKT-FORTSCHRITT.md:94` | „keine Notarisierung" aktualisieren | KOSMETISCH | Doku-Commit |

**Merksatz fuer die Reihenfolge:** Die Portal-/Xcode-Schritte (1, 2) sind unumgaenglich und
extern. Alles, was wir im Repo vorbereiten koennen (3–16) ist **Add-on**, nicht Ersatz.

---

## 10. Nicht aus dem Repo belegbar (Unsicherheiten)

1. **Ob das bezahlte Team HealthKit im Profil erhaelt** — Portalfrage, nicht im Repo
   entscheidbar. Der kritischste Einzelpunkt (H4).
2. **Ob `de.sws.habitshealh.ios` bzw. `de.sws.cashcount.*` im neuen Team konfliktfrei
   registrierbar ist** — nicht belegt; die IDs waren bereits unter `LWN26GD4AC` vergeben.
3. **Ob `de.sws` als Praefix im neuen Team belegt ist** — nicht belegt; daher Schema mit
   `ID_PREFIX` als Variable (Teil B).
4. **Container-Neuvergabe bei Teamwechsel trotz identischer Bundle-ID** — Apple-Plattformverhalten,
   hier als **Hochrisiko-Inference** gefuehrt (S8), mit Code-Negativbeleg (kein App-Group-Container,
   kein Backup) abgesichert.
5. **HealthKit-Neuzustimmung nach Teamwechsel** — Inference; im Code nur
   `requestAuthorization(toShare: [], read:)` (`HealthImport.swift:45`, `:86`).
6. **Ob das Geraet `00008120-0006583011F0201E` im neuen Team neu registriert werden muss** —
   Personal-Team-Registrierungen sind teamgebunden.
7. **Verhalten von `codesign --verify --strict` nach dem Umbau** (Developer ID + Runtime +
   Entitlements) — plausibel, aber **nicht ausgefuehrt** (kein Build in dieser Analyse).
8. **Welcher Bundle-Name im neuen Team fuer `de.sws` frei ist** — siehe Teil B.
9. **Nicht geprueft:** `backend/`, `mac/`, `ui/`, `demo/`, `integration/` in HabitsHealth
   (keine Apple-Teamrelevanz), sowie die Prosa-Dateien `docs/` und `analyse/` in HabitsHealth.

---

## 11. Belegte Testbasis

| Suite | Kommando | Ergebnis (2026-12-11) |
|---|---|---|
| CashCount Node-Tests | `cd desktop && npm test` | **510 / 510 gruen**, ca. 5,4 s |
| CashCount native Swift-Tests | `desktop/native/test-headless.sh` | im Rahmen dieser Analyse **nicht** neu gemessen (Stand: unveraendert, kein Code angefasst) |
| HabitsHealth | `release/build-local.sh --mac|--ios-device` | nicht neu gemessen (kein Code angefasst) |

> Hinweis: Die im Auftrag genannten Zahlen (Node 302, Swift 272) sind aelter als der Stand.
> Aktuell sind es **510** Node-Tests. Die Swift-/Native-Zahl wird in Teil E neu gemessen.

---

## 12. Grenzen dieser Analyse

* Keine Datei angelegt, geaendert oder geloescht; kein Build; kein Git-Befehl mit Schreibwirkung.
* Die Analyse stuetzt sich auf Quelltext und Apple-Dokumentation. **Portalzustand, echte
  Signaturen und installierte Apps wurden nicht inspiziert** (keine Anmeldung, keine
  Zahlung, keine Portalregistrierung — Leitschranke des Auftrags).
* Geplante Bausteine (CashCount iOS, Widget, App Intents) sind als **Plan** gekennzeichnet und
  tragen keine Fundstelle, weil sie im Repo nicht existieren.
* `desktop/build/` (generierte Artefakte) wurde bewusst nicht ausgewertet; Aussagen gelten
  fuer die Quellen.
