# Namespaceschema und Konfliktmatrix

**Stand:** 2026-12-11 · **Zweig:** `account-prep` (CashCount) · **Gilt fuer:** CashCount,
HabitsHealth, App 3 (Vorlage) · **Zusammen mit:** `docs/account/IST-ANALYSE.md`

Dieses Dokument legt **verbindlich** fest, wie Apple-Kennungen in unseren Apps benannt werden,
und welche Konflikte zwischen CashCount, HabitsHealth und einer kuenftigen App 3 entstehen
koennten. Es ist die Referenz fuer Teil C (Signing-Konfiguration) und Teil E (Release-Pipeline).

---

## 1. Grundentscheidungen

| # | Entscheidung | Begruendung |
|---|---|---|
| N1 | **Das Praefix ist eine Variable** `ID_PREFIX`, nicht fest `de.sws`. | Ob `de.sws` im bezahlten Team konfliktfrei registrierbar ist, ist **nicht belegt** (IST-ANALYSE 10.3). Fest verdrahtete Praefixe erzeugen sonst stille Kollisionen mit fremden Teams. Standardwert `de.sws`, austauschbar **ohne Codeaenderung** (nur Build-Setting). |
| N2 | **Ein Apple-Identifier steht genau einmal je App** — an einer Stelle, aus der alle anderen abgeleitet werden. | Verhindert den Drift, den die IST-Analyse bei `de.sws.cashcount.budget` belegt (drei Fundstellen: `build-mac.sh:107`, `Storage.swift:406`, `freeze-release.sh:132`). |
| N3 | **Die Team-ID steht nie im Repo.** Nur in `Signing.local.xcconfig` (gitignoriert) bzw. im Keychain. | Leitschranke des Auftrags. Ausserdem: eine Team-ID im Repo ist nach dem Wechsel sofort falsch. |
| N4 | **Keychain-Eintraege bekommen immer eine explizite Access-Group.** | Die IST-Analyse belegt zwei HabitsHealth-Eintraege **ohne** `kSecAttrAccessGroup` (IST-ANALYSE 4.4, S6/S7). Sie liegen dadurch in der Default-Gruppe des Zertifikats und sind nach dem Teamwechsel **stillschweigend unerreichbar**. |
| N5 | **Der Datenordner der Mac-App wird nie an die Bundle-ID gekoppelt.** | `desktop/native/Storage.swift:406` nutzt die Bundle-ID als Ordnernamen — der teuerste stille Datenverlust der IST-Analyse (S1). |
| N6 | **Keine gemeinsame App Group** (Begruendung in Abschnitt 6). | Geringste Rechte, kein Team-Zwang, keine Verknuepfung der Produkte. |
| N7 | **Die Sync-Formate bleiben unveraendert** (Ledger v2, Budget v1). | Auftrag und Projektvertrag. Das Namespaceschema betrifft ausschliesslich Apple-Kennungen, nie Dateiinhalte. |
| N8 | **`ID_PREFIX = de.sws`** (entschieden, Q3). | Von der IST-Analyse als unbelegt markiert; der Nutzer hat die Beibehaltung entschieden. Die Variable bleibt trotzdem erhalten, damit eine spaetere Umstellung ohne Codeaenderung moeglich ist. |

---

## 2. Das Schema

### 2.1 Bausteine

    ID_PREFIX   = de.sws              (Default; Build-Setting, nicht im Code)
    APP_SLUG    = cashcount | habitshealth | <app3>

### 2.2 Bundle-IDs

| Regel | Muster | Beispiel |
|---|---|---|
| iOS-Haupt-App | `$(ID_PREFIX).$(APP_SLUG).ios` | `de.sws.habitshealth.ios` |
| macOS-Haupt-App | `$(ID_PREFIX).$(APP_SLUG).mac` | `de.sws.cashcount.mac` |
| Widget / Extension | `$(ID_PREFIX).$(APP_SLUG).<role>.<name>` | `de.sws.cashcount.widget.budget` |
| Haupt-App ohne Plattformsuffix | `$(ID_PREFIX).$(APP_SLUG)` | nur, wenn es genau eine Variante gibt |

**Warum der Plattformsuffix?** Ohne ihn ist die ID `de.sws.cashcount` mehrdeutig (iOS? macOS?
Widget?). Der Suffix macht die Zuordnung eindeutig und erlaubt spaeter eine zweite Variante
(z. B. `.iphone`/`.ipad` oder `.macos`), ohne die Haupt-ID umzubenennen.

**Plattformsuffix ist Pflicht**, sobald eine App mehr als eine Variante hat. Fuer eine
Single-Plattform-App ist er optional, aber wir setzen ihn trotzdem durchgaengig, damit das
Schema ueber alle drei Apps gleich aussieht.

### 2.3 Weitere Kennungen

| Art | Regel | Beispiel |
|---|---|---|
| App Group | `group.$(ID_PREFIX).$(APP_SLUG)` | `group.de.sws.cashcount` |
| Keychain Access Group | `$(AppIdentifierPrefix)$(ID_PREFIX).$(APP_SLUG)` | `TEAMID.de.sws.cashcount` |
| Keychain-Service (Eintrag) | `$(ID_PREFIX).$(APP_SLUG).<zweck>` | `de.sws.cashcount.github` |
| URL-Schema | `$(APP_SLUG)://` | `cashcount://` |
| Widget-Kind | `$(ID_PREFIX).$(APP_SLUG).widget.<name>` | `de.sws.cashcount.widget.budget` |
| App-Intent-Name | `$(ID_PREFIX).$(APP_SLUG).intent.<name>` | `de.sws.cashcount.intent.addExpense` |
| Notification-Kategorie | `$(ID_PREFIX).$(APP_SLUG).notification.<name>` | `de.sws.cashcount.notification.sync` |
| BGTask-Identifier | `$(ID_PREFIX).$(APP_SLUG).bgtask.<name>` | `de.sws.cashcount.bgtask.sync` |
| Logger-Subsystem | **= Bundle-ID der jeweiligen App** | `de.sws.cashcount.ios` |
| UserDefaults-Suite | `$(ID_PREFIX).$(APP_SLUG)` (nur wenn noetig) | `de.sws.cashcount` |

**Logger-Subsystem = Bundle-ID** ist die einfachste Regel, die garantiert, dass Logzeilen
eindeutig zuordenbar bleiben und beim Teamwechsel nichts mitgepflegt werden muss.

### 2.4 Abgeleitete Namen sind keine Freiheit

Alles oben ist **abgeleitet**. Eine App darf keinen eigenen Praefix erfinden. Das ist der
Punkt, an dem die IST-Analyse den Drift belegt hat: `de.sws.habitshealh` (Tippfehler) steht
heute in `ios/project.yml:3`, `:18`, in `Storage.swift:123`, `SyncSettings.swift:33` und in
der Doku — fuenf Stellen, drei Bedeutungen (Praefix, Bundle-ID, Keychain-Service).

---

## 3. Zuordnung je App

| Kennung | CashCount | HabitsHealth | App 3 (Vorlage) |
|---|---|---|---|
| iOS Bundle-ID | `de.sws.cashcount.ios` *(geplant)* | `de.sws.habitshealh.ios` **(heute)** → **neu: `de.sws.habitshealth.ios`** | `de.sws.<app3>.ios` |
| macOS Bundle-ID | `de.sws.cashcount.budget` **(heute, Legacy — bleibt unverändert, Q1)** | `de.sws.habitshealh.mac` **(heute)** → **neu: `de.sws.habitshealth.mac`** | `de.sws.<app3>.mac` |
| Widget-IDs | `de.sws.cashcount.widget.<name>` *(geplant)* | — | `de.sws.<app3>.widget.<name>` |
| App Group | `group.de.sws.cashcount` *(geplant, nur mit Widget)* | — (heute keine Extension) | `group.de.sws.<app3>` |
| Keychain Access Group | `TEAMID.de.sws.cashcount` *(geplant)* | `TEAMID.de.sws.habitshealth` *(neu — Pflicht, siehe N4)* | `TEAMID.de.sws.<app3>` |
| Keychain-Eintraege | `de.sws.cashcount.github` *(geplant)* | `de.sws.habitshealh.ios.pairing`, `…ios.github` **(heute)** → **neu: `de.sws.habitshealth.pairing`, `de.sws.habitshealth.github`** | `de.sws.<app3>.<zweck>` |
| URL-Schema | `cashcount://` *(geplant)* | `habitshealth://` *(geplant, heute keines)* | `<app3>://` |
| Logger-Subsystem | = Bundle-ID | = Bundle-ID | = Bundle-ID |
| Notification-/BGTask-IDs | `de.sws.cashcount.*` *(geplant)* | `de.sws.habitshealth.*` *(geplant)* | `de.sws.<app3>.*` |
| macOS-Datenordner | **nicht** an die Bundle-ID koppeln (N5) | **nicht** an die Bundle-ID koppeln | dito |

### 3.1 Die beiden Legacy-IDs — zwei getrennte Entscheidungen

**HabitsHealth (Tippfehler `habitshealh`)**
Umbenennen ist **kostenlos**, weil der App-Container ohnehin neu ist: Mit neuer Team-ID
entsteht ein neuer Container, auch bei identischer Bundle-ID (IST-ANALYSE S8). Die Daten
wandern also in jedem Fall ueber das Umzugspaket (Teil D). Der Tippfehler kostet dann nichts
und verschwindet fuer immer.

**CashCount macOS (Suffix `budget`)**
Hier ist die Lage anders: Die Daten liegen **nicht** im Container, sondern in
`~/Library/Application Support/de.sws.cashcount.budget/` — **teamunabhaengig**. Eine Umbenennung
der Bundle-ID laesst die alte App installiert (zwei Apps parallel) und stellt den alten
Datenordner leer. Dafuer gibt es keinen Nutzen.

> **Entschieden (Q1):** Die CashCount-macOS-Bundle-ID bleibt **unveraendert**
> `de.sws.cashcount.budget`. Sie wird als bewusste Legacy-Ausnahme dokumentiert. Der
> **Datenordner** wird von der Bundle-ID entkoppelt (Konstante `STORAGE_FOLDER_NAME`), und
> die idempotente Ordnermigration aus Teil D kommt als Schutznetz — damit ist ein spaeterer
> ID-Wechsel jederzeit gefahrlos.

> **Entschieden (Q2):** HabitsHealth bekommt die korrigierte ID `de.sws.habitshealth.ios`.
> Kosten ≈ 0, weil der Container teamwechselbedingt ohnehin neu ist. Die Keychain-Services
> werden analog auf `de.sws.habitshealth.pairing` und `de.sws.habitshealth.github` umgestellt
> und bekommen eine **explizite Access-Group** (Q4, N4). Betroffene Stellen:
> `ios/project.yml:3`, `:18`, `ios/HabitsHealh/Storage.swift:123`,
> `ios/HabitsHealh/SyncSettings.swift:33`, die Entitlements-Datei und die Doku.

---

## 4. Konfliktmatrix CashCount x HabitsHealth x App 3

Zeilen = Ressource, Spalten = App. "Konflikt?" bewertet **innerhalb eines Teams**
(unsere drei Apps im bezahlten Team).

| # | Ressource | CashCount | HabitsHealth | App 3 | Konflikt? | Aufloesung |
|---|---|---|---|---|---|---|
| K1 | iOS Bundle-ID | `…cashcount.ios` | `…habitshealth.ios` | `…<app3>.ios` | **nein** | eindeutige Slugs |
| K2 | macOS Bundle-ID | `…cashcount.budget` (Legacy) | `…habitshealth.mac` | `…<app3>.mac` | **nein** | Slugs eindeutig; Legacy-Ausnahme dokumentiert |
| K3 | Widget-/Extension-ID | `…cashcount.widget.*` | — | `…<app3>.widget.*` | **nein** | je App eigenes Praefix |
| K4 | App Group | `group.…cashcount` | — | `group.…<app3>` | **nein** | **bewusst getrennt** (N6) |
| K5 | Keychain Access Group | `TEAMID.…cashcount` | `TEAMID.…habitshealth` | `TEAMID.…<app3>` | **nein** | je App eigen; N4 erzwingt explizite Gruppe |
| K6 | Keychain-Eintrag (Service) | `…cashcount.github` | `…habitshealth.pairing`, `…habitshealth.github` | `…<app3>.<zweck>` | **nein** | eigene Zweck-Suffixe; **innerhalb** einer App eindeutig |
| K7 | Keychain-Account | `repository` | `repository` | frei | **nein** | der Keychain-Scope ist pro Access-Group getrennt |
| K8 | URL-Schema | `cashcount://` | `habitshealth://` | `<app3>://` | **nein** | Slug ohne Praefix; **nicht** `de.sws.` (URL-Schemas sind global) |
| K9 | Widget-Kind | `…cashcount.widget.*` | — | `…<app3>.widget.*` | **nein** | — |
| K10 | App-Intent-Name | `…cashcount.intent.*` | `…habitshealth.intent.*` | `…<app3>.intent.*` | **nein** | — |
| K11 | Notification-Kategorie | `…cashcount.notification.*` | `…habitshealth.notification.*` | `…<app3>.notification.*` | **nein** | — |
| K12 | BGTask-Identifier | `…cashcount.bgtask.*` | `…habitshealth.bgtask.*` | `…<app3>.bgtask.*` | **nein** | — |
| K13 | Logger-Subsystem | = eigene Bundle-ID | = eigene Bundle-ID | = eigene Bundle-ID | **nein** | Regel aus 2.3 |
| K14 | UserDefaults-Suite | `de.sws.cashcount` | `de.sws.habitshealth` | `de.sws.<app3>` | **nein** | heute keine genutzt (Negativbeleg IST-ANALYSE 4.4) |
| K15 | **Remote-Dateiname (GitHub)** | `cashcount-data.json`, `cashcount-budget-desktop.json` | eigene Sync-Dateien | eigene | **nein** | **Sync-Formate bleiben unveraendert** (N7) |
| K16 | **Team-Geraetelimit** (free) | 1 App | 1 App | 1 App | **ja — genau am Limit** | **3 Apps pro Geraet** ist die free-Grenze; die drei Apps wuerden sie exakt ausschoepfen. Jede Testvariante (Debug-Build, Widget, Light-Version) sprengt sie ⇒ **Argument fuer den bezahlten Account** |
| K17 | **App-ID-Limit** (free) | 2–3 (App + Widget + Group) | 1–2 | 2–3 | **ja — knapp** | free: **10 App-IDs je 7 Tage**; paid: deutlich mehr, kein 7-Tage-Ablauf |
| K18 | **Geräteregistrierung** (free) | 1 Geraet | 1 Geraet | 1 Geraet | **ja — knapp** | free: **3 Geraete je 7 Tage**; paid: **100 je Produktfamilie und Mitgliedschaftsjahr** |
| K19 | Profilgueltigkeit (free) | 7 Tage | 7 Tage | 7 Tage | **ja — Hauptproblem** | paid: **1 Jahr**. Das ist der eigentliche Ausloeser fuer den Umstieg |

**Hinweis zu K16–K19:** Diese Grenzen gelten fuer das **kostenlose Personal Team**, nicht fuer
den bezahlten Account. Sie sind der Grund fuer den Umstieg, aber kein Konflikt *innerhalb*
unseres Teams.

### 4.1 Konflikte **ausserhalb** unseres Teams (Praefix `de.sws`)

Das ist der eigentliche Grund fuer N1 (Praefix als Variable):

* Apple erlaubt **dasselbe Bundle-ID in zwei verschiedenen Teams**. Beide Apps sind dann
  technisch installierbar und signierbar.
* **Aber:** im **App Store** ist die Bundle-ID global eindeutig — zwei Teams mit derselben ID
  koennen nicht beide veröffentlichen. Auch **TestFlight** mit gleicher ID in zwei Teams
  fuehrt zu Konflikten in der Anzeige/Installation.
* Fuer die **Reverse-DNS-Konvention** ist `de.sws` zudem der Name eines persoenlichen
  Domaenen-Präfixes, nicht einer Organisation — fuer die Veroeffentlichung im App Store
  waere ein organisationsuebergreifendes Praefix sauberer.
* **Konsequenz:** `ID_PREFIX` wird im neuen Team **geprueft** (Abschnitt 7), und falls
  `de.sws` dort belegt oder unpassend ist, wird der Wert **einmalig** in
  `Signing.local.xcconfig` bzw. `project.yml` geaendert. Der Code bleibt unberuehrt.

---

## 5. Was wird uebergeordnet geloest, was bleibt je App getrennt

### 5.1 Uebergeordnet (zentral, in `/Users/SWS/DEVELOP/_shared/config/`)

| Gegenstand | Ort | Bemerkung |
|---|---|---|
| `ID_PREFIX` | zentrale Signing-Konfiguration | Standard `de.sws`, austauschbar ohne Codeaenderung |
| `TEAM_ID` | **nur** `Signing.local.xcconfig` (gitignoriert) | nie im Repo, nie im Log |
| `DEVELOPMENT_TEAM`, `CODE_SIGN_STYLE` | zentrale Konfiguration | je App uebersteuerbar |
| Namensregeln (dieses Dokument) | `docs/account/NAMESPACE.md` | verbindlich |
| Ableitung der App-IDs | zentrale Konfiguration + App-Build-Settings | eine Quelle je App |
| Signing-Pruefung | `scripts/account/check-signing.sh` | prueft FREE- und PAID-Profil |
| Versionsstamm | `MARKETING_VERSION` / `CURRENT_PROJECT_VERSION` zentral, **mit App-Override** | eine Zahl je Release, aber pro App ueberschreibbar |
| Release-Pipeline | `scripts/release/` (ExportOptions, Notarisierung) | ein Ort, zwei Apps |
| Entitlements-Vorlagen | je App, **mit gemeinsamen Bausteinen** | getrennt, weil Capabilities je App verschieden sind |

### 5.2 Je App getrennt (bleibt in der App)

| Gegenstand | Warum getrennt |
|---|---|
| Die konkrete Bundle-ID | jede App hat ihre eigene; zentrale Datei liefert nur Praefix + Slug |
| Entitlements-Datei | Capabilities unterscheiden sich (HealthKit nur HabitsHealth, `network.client` nur Mac) |
| Datenformate (Ledger v2, Budget v1, `mobile-state.json`) | **unveraendert** (N7); Vertrag ist pro App |
| Datenordner / Container-Pfade | pro Plattform verschieden; **nicht** an die Bundle-ID koppeln (N5) |
| Keychain-Eintraege | je App eigener Zweck; **explizite Access-Group** (N4) |
| Sync-Vertrag, Konfliktlogik | pro App eigenes Protokoll |
| Test-/Freigabeprozesse | pro Produkt |
| Produktentscheidungen | gehoeren nicht in eine gemeinsame Konfiguration |

**Abgrenzungsregel:** *Gemeinsam ist, was **technisch** identisch ist (Praefix, Signatur,
Versionsregel, Release-Werkzeuge). Getrennt ist, was **fachlich** verschieden ist (Daten,
Entitlements, Verträge).*

---

## 6. Entscheidung zur gemeinsamen App Group

**Entscheidung: KEINE gemeinsame App Group. Standard: jede App hat ihre eigene Gruppe.**

### 6.1 Begruendung

| # | Argument | Gewicht |
|---|---|---|
| A1 | **Eine App Group erzwingt ein gemeinsames Team.** Alle Mitglieder der Gruppe werden mit demselben Team signiert. Eine spaeter noetige Trennung (z. B. App 3 in einer anderen Organisation) waere dann ein **Datenverlust**, kein Umbau. | hoch |
| A2 | **Least privilege.** CashCount verwaltet Geld, HabitsHealth Gesundheitsdaten. Eine gemeinsame Gruppe giebe jeder App Lese- und Schreibzugriff auf den Container der anderen. Beide Produkte sind privat und offline-first — Datenschutz ist hier kein Nice-to-have. | hoch |
| A3 | **Kein gemeinsamer Datenvertrag vorhanden.** Ledger v2, Budget v1 und `mobile-state.json` sind verschiedene Formate mit verschiedenen Versionen. Ein gemeinsamer Container ohne gemeinsames Format erzeugt nur eine zweite, schlecht spezifizierte Kopplung. | hoch |
| A4 | **Entitlement-Fehler sind still.** Eine App, deren Profil die App-Group-Entitlement nicht enthaelt, bekommt `containerURL == nil` — der typische Fehler ist „die Daten sind weg", nicht „die Capability fehlt". (Dieselbe Fehlerklasse wie die Keychain-Access-Group, IST-ANALYSE S9.) | mittel |
| A5 | **Die App Groups sind ein Team-Register.** Jede Gruppe verbraucht im kostenlosen Team eine der 10 App-IDs je 7 Tage (K17). | mittel |
| A6 | **Fehlende iOS-Huelle.** Die CashCount-iOS-Huelle existiert noch nicht. Eine Gruppe fuer eine App zu reservieren, die es nicht gibt, erzeugt Registrierungsaufwand ohne Nutzen. | mittel |

### 6.2 Der erlaubte Ausnahmefall

**Wenn** ein spaeteres **Dashboard**-App mehrere Apps' Snapshots lesen soll, **dann**:

* eine eigene Gruppe `group.$(ID_PREFIX).snapshots` anlegen — **nicht** die Gruppen der
  Apps zusammenlegen;
* jede App schreibt **nur** ihre eigene Datei `snapshots/<app>.json`;
* die Leserechte werden **per Konvention** durchgesetzt (jede App liest ausschliesslich
  fremde Snapshot-Dateien, nie die Quelldaten; die Dashboard-App ist der einzige Leser);
* das ist **zusaetzlich** zu den app-eigenen Gruppen, **nicht** statt deren.

### 6.3 Was das **nicht** bedeutet

* **Nein** zu `group.de.sws.shared` als Sammelgruppe.
* **Nein** zu einem Keychain-Shared-Secrets-Container ueber Apps hinweg.
* **Nein** zu einem gemeinsamen „App-Framework"-Container, in den alle Apps ihre Dateien legen.

---

## 7. Registrierungsliste fuer das neue Team

### 7.1 App-IDs (im bezahlten Team anzulegen)

| App ID | App | Capabilities | Bemerkung |
|---|---|---|---|
| `de.sws.habitshealth.ios` | HabitsHealth iOS | **HealthKit** | **Vor** dem ersten Profil aktivieren, sonst bricht die Signierung ab (IST-ANALYSE H4) |
| `de.sws.cashcount.ios` | CashCount iOS | App Groups (falls Widget) | geplant; erst anlegen, wenn die Huelle existiert |
| `de.sws.cashcount.widget.<name>` | CashCount Widget | App Groups | pro Widget eine ID |
| `group.de.sws.cashcount` | CashCount App Group | — | nur wenn Widget/Extension kommt |
| `group.de.sws.habitshealth` | HabitsHealth App Group | — | nur falls Extension kommt |
| `group.de.sws.snapshots` | optional | — | nur mit Dashboard-App (Abschnitt 6.2) |

**Fuer die macOS-Apps ist keine App-ID noetig**, solange sie ueber **Developer ID** verteilt
werden: `de.sws.cashcount.budget` und `de.sws.habitshealth.mac` brauchen fuer Developer-ID-
Notarisierung **keinen** App-ID-Eintrag und **keine** Geraeteregistrierung. Eine App-ID
entsteht erst, wenn eine der folgenden Absichten greift: Mac App Store, Mac Catalyst oder
eine Sandbox-Pflicht, die eine registrierte Gruppe verlangt.

### 7.2 Geraete

| Geraet | Registrierung |
|---|---|
| `00008120-0006583011F0201E` (bestehendes iPhone 14 Pro Max) | **neu** im bezahlten Team — Personal-Team-Registrierungen sind teamgebunden |
| weitere Testgeraete | frei bis 100 je Produktfamilie und Mitgliedschaftsjahr |

### 7.3 Budget gegen die Grenzen

| Ressource | free (heute) | paid (Ziel) | Belegtes Budget |
|---|---|---|---|
| App-IDs | 10 je 7 Tage, laufen ab | kein 7-Tage-Ablauf | 6 geplant (Abschnitt 7.1) — **passt** |
| Geraete | 3 je 7 Tage | 100 je Produktfamilie/Jahr | 1–2 — **passt** |
| Apps pro Geraet | 3 | keine engere Grenze | 3 (CashCount iOS, HabitsHealth, App 3) — **exakt am Limit** |
| Profilgueltigkeit | 7 Tage | 1 Jahr | — |
| TestFlight | nein | ja | — |
| Mac-Notarisierung | Developer-ID-Zertifikat unabhaengig vom Portal moeglich, aber ohne Developer-Portal kein selbstsigniertes Notarisierungs-Ticket | ja | — |

**Belegquellen:** Apple, „Developer account overview"
(<https://developer.apple.com/help/account/basics/about-your-developer-account/>):
free: „You can register up to 10 App IDs, which expire after 7 days. You can register up to 3
devices, which expire after 7 days. You can install up to 3 apps per device."
Apple, „Devices overview" (<https://developer.apple.com/help/account/devices/devices-overview/>):
paid: „up to 100 … per product family, per membership year".
Apple, „Supported capabilities" (iOS/macOS): siehe IST-ANALYSE Abschnitt 8.

> **Nicht belegt:** Die exakte Zahl registrierbarer App-IDs im bezahlten Account war auf den
> geprueften Apple-Seiten **nicht** angegeben. Sie ist im Portal nachzulesen; fuer die
> Planung (6 IDs) ist sie ohnehin nicht limitierend.

---

## 8. Entscheidungen (getroffen am 2026-12-11)

Alle fuenf offenen Punkte sind entschieden. Die Entscheidungen sind **verbindlich** fuer die
Umsetzung in Teil C–G.

| # | Frage | **Entscheidung** | Auswirkung |
|---|---|---|---|
| **Q1** | CashCount-macOS-Bundle-ID: `de.sws.cashcount.budget` behalten oder auf `de.sws.cashcount.mac` umstellen? | **Behalten.** | Legacy-Ausnahme, wird dokumentiert. Teil D baut die Ordnermigration nur als **Schutznetz** (Datenordner wird von der Bundle-ID entkoppelt). |
| **Q2** | HabitsHealth-Bundle-ID: Tippfehler `de.sws.habitshealh.ios` → `de.sws.habitshealth.ios` korrigieren? | **Ja, korrigieren.** | Kosten ≈ 0 (Container ist teamwechselbedingt ohnehin neu). Betrifft `ios/project.yml:3`, `:18`, `Storage.swift:123`, `SyncSettings.swift:33`, die Entitlements-Datei und die Doku. |
| **Q3** | Praefix: `de.sws` uebernehmen oder organisationsneutral waehlen? | **`de.sws` setzen.** | `ID_PREFIX = de.sws` wird der Default in der zentralen Signing-Konfiguration. Die Variable bleibt erhalten — Umstellung ohne Codeaenderung moeglich. Im Portal vor der Registrierung pruefen, ob der Praefix dort belegt ist. |
| **Q4** | Keychain Access Group fuer HabitsHealth explizit setzen? | **Ja.** | `keychain-access-groups`-Entitlement + Registrierung der Gruppe `TEAMID.de.sws.habitshealth` im Portal + Codeaenderung in `Storage.swift`/`SyncSettings.swift`. Verhindert den stillen Token-Verlust bei jedem Teamwechsel. |
| **Q5** | Snapshot-Gruppe `group.de.sws.snapshots` jetzt anlegen? | **Nein.** | Erst mit dem Dashboard-Projekt (Abschnitt 6.2). Spart eine App-ID und vermeidet eine ungenutzte Gruppe. |

**Zusammengefasst fuer Teil C:** Praefix `de.sws`; CashCount-macOS-Bundle-ID unveraendert;
HabitsHealth auf `de.sws.habitshealth.*` umgestellt; Keychain mit expliziter Access-Group;
keine gemeinsame App Group.

---

## 9. Verbindliche Regeln fuer die Umsetzung (Teil C–G)

1. **Keine hart kodierten `de.sws.*`-Zeichenketten** in neuem Code. Alle Apple-Kennungen
   kommen aus Build-Settings bzw. einer generierten Datei.
2. **Eine Quelle je Identifier je App.** Die Generierung (Teil C) erzeugt alle abgeleiteten
   Namen daraus.
3. **Keine Team-ID im Repo**, auch nicht als Beispiel mit echtem Wert. Nur Platzhalter
   (`DEVELOPMENT_TEAM = ` in der eingecheckten Datei) und der lokale Wert in
   `Signing.local.xcconfig` (gitignoriert).
4. **Keychain-Eintraege immer mit expliziter Access-Group** (N4).
5. **Datenordner nie an die Bundle-ID koppeln** (N5); Umzug idempotent machen.
6. **Sync-Formate bleiben unveraendert** (N7). Das Namespaceschema betrifft nur Apple-Kennungen.
7. **Neue Kennungen sofort in dieser Datei eintragen** — sonst driftet das Schema.
8. **Pruefung vor jedem Release:** `scripts/account/check-signing.sh` muss fuer FREE und PAID
   durchlaufen (Teil C/E).
