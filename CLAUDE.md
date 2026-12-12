# CLAUDE.md — CashCount

Projekt-Anweisungen für die Arbeit an dieser Codebasis.

## Agenten
Schicke immer so viele deiner besten Agenten los wie für die Iteration die Umsetzung notwendig und sinnvoll sind

## Was ist das?
**CashCount** ist ein lokales Kassenbuch aus drei Teilen, ohne eigenes Backend:

1. **PWA** (`src/`) für das iPhone: schnelle Eingabe, offline, IndexedDB. Läuft in Safari *und* eingebettet in der iOS-App.
2. **Mac-App „CashCount Budget"** (`desktop/`): Budgets, Ziele, Umschläge, Verträge, Revolut-Import, Belegprüfung. JS-Kern `desktop/core`, Oberfläche `desktop/ui`, Swift-Hülle `desktop/native` (WKWebView, Speicher, Bridge).
3. **iOS-App** (`ios/`): zeigt die PWA, scannt Belege (VisionKit) und schickt sie verschlüsselt über das lokale Netz an den Mac (`desktop/native/CashCountKit`, PIN-Kopplung). Der Mac wertet sie mit der Claude-API aus.

Datenabgleich iPhone ↔ Mac über ein privates GitHub-Repo (`cashcount-data.json` + `cashcount-budget-desktop.json`). Analyse und Fixplan: [docs/ANALYSE-2026-12-12.md](docs/ANALYSE-2026-12-12.md).

Vollständiges Konzept: [docs/KONZEPT.md](docs/KONZEPT.md). Fortschritt/Roadmap: [ITERATION.md](ITERATION.md).

## Eckdaten
- **Sprache/Währung:** Deutsch, Euro (€).
- **Plattform:** iPhone Safari, „Zum Home-Bildschirm" installiert, Standalone/Vollbild.
- **Stack:** Vanilla HTML/CSS/JS, **kein Build-Step**. PWA via `manifest.webmanifest` + `service-worker.js`.
- **Speicher:** IndexedDB. **Geldbeträge immer als Integer in Cent.**

## Projektstruktur
```
CashCount/
├── CLAUDE.md            # diese Datei
├── ITERATION.md        # Roadmap, Entscheidungen, offene Punkte
├── README.md           # Kurzüberblick + Setup
├── docs/
│   └── KONZEPT.md      # ausführliches Konzept & Datenmodell
└── src/                # die eigentliche PWA (das, was gehostet wird)
    ├── index.html
    ├── kategorien.html # Kategorien-Editor (Desktop), verlinkt aus "Mehr"
    ├── manifest.webmanifest
    ├── service-worker.js
    ├── css/styles.css
    ├── js/
    │   ├── config.js   # << zentrale Konfiguration; vom User frei editierbar (inkl. "wishes")
    │   ├── app.js      # UI/Steuerung
    │   ├── catconfig.js# Logik des Kategorien-Editors
    │   ├── db.js       # IndexedDB-Wrapper (inkl. Seeding/Migration)
    │   ├── exporter.js # CSV-Export & JSON-Backup (iOS-Teilen-Sheet)
    │   ├── sync.js     # optionaler Geräte-Sync über privates GitHub-Repo
    │   └── money.js    # Geld-Formatierung/Parsing (Cent <-> Anzeige)
    └── icons/          # App-Icons (PWA)
desktop/                # Mac-App: core/ (Logik), ui/ (Oberfläche), native/ (Swift, CashCountKit),
                        # tests/ (node --test), scripts/ (build-mac.sh, verify-release.sh), release/, review/
ios/                    # iOS-App: Sources/CashCountiOS, project.yml (XcodeGen), scripts/build-ios.sh
scripts/                # dashboard-update.sh (Mac-App bauen + nach build/ installieren)
```

## Prüfen vor jedem Commit
- `cd desktop && npm test` (alle Node-Tests, inkl. PWA-Laufzeit und Sync gegen den Mac-Kern)
- `cd desktop/native/CashCountKit && swift test` und `desktop/native/test-headless.sh`
- `cd desktop && ./scripts/verify-release.sh` muss `STATUS=PASS` melden. Bei Änderungen an `src/` vorher `desktop/release/mobile-sources.json` nachziehen.
- Brücke Swift ↔ JS: Rümpfe von `callAsyncJavaScript` sind immer Aufruf-Ausdrücke (`fn(name, detail)`), native Ereignisse kommen auf `window` (Test: `desktop/tests/native-bridge-chain.test.mjs`).

## Konventionen
- **Geld:** intern `amountCents` (Integer). Anzeige/Parsing nur über `js/money.js`.
- **IDs:** UUID-Strings.
- **Datum:** ISO-Strings (`YYYY-MM-DD`).
- **Kein** Framework/Build ohne Rücksprache — Einfachheit ist Designziel.
- **Offline-first:** Jede neue Datei, die ausgeliefert wird, muss im Service-Worker-Cache berücksichtigt werden (Cache-Versionsnummer erhöhen).
- UI für **Daumenbedienung**: große Touch-Ziele, wenige Taps pro Eintrag.

## Wichtige Regeln für die Zusammenarbeit
- **Fragen an den User IMMER über das Spokenly-Diktat-Tool** stellen (`mcp__spokenly__ask_user_dictation`), nie als reiner Text.
- **Immer nur EINE Frage nach der anderen stellen.** Fasse im Dialog niemals mehrere Fragen zusammen — eine Frage, Antwort abwarten, dann die nächste.
- **Spokenly-Dialog NIEMALS selbstständig abbrechen oder schließen.** Diese Regel ist dauerhaft und immer gültig:
  - Warte **immer und ausschließlich** auf die echte Eingabe-Bestätigung des Anwenders.
  - Behandle den Dialog **nie** als beantwortet, bevor der Anwender die Frage tatsächlich beantwortet **und** den Dialog konkret selbst geschlossen hat.
  - Es kommt vor, dass der Anwender noch nicht fertig geantwortet hat und der Dialog vom System eigenständig geschlossen wird — **das darf nicht mehr passieren.** Verhindere dies und warte, bis der Anwender fertig ist und selbst bestätigt/schließt.
- Nach Änderungen an `src/`: kurz prüfen, ob Service-Worker-Cache-Liste & Version aktualisiert werden müssen.

## Testen / Lokal ausführen
Statisches Hosting genügt. Lokal z. B.:
```
cd src && python3 -m http.server 8080
```
Dann im Browser `http://localhost:8080` öffnen. Für iPhone-Test: gleiche URL über lokale IP im WLAN, oder auf GitHub Pages/Netlify deployen (siehe KONZEPT.md §6).
