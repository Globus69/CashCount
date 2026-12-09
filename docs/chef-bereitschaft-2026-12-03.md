# CashCount-Bereitschaft — 03.12.2026

## Umfang und Ausgangslage

- Eigentum und Änderungen ausschließlich im Repository `CashCount`; keine echten Finanzdaten verwendet, kein Commit und kein Push.
- Im Repository existiert keine `AGENTS.md`. Gelesen: `README.md`, `ITERATION.md`, `CLAUDE.md` und PWA-Quellen. In `ITERATION.md` ist „Neu“ leer; dokumentierter Stand: Iterationen 0–9, Service Worker v12.
- Git zu Beginn: `master...origin/master`, sauberer Arbeitsbaum (`git status --short --branch`, Exitcode 0).

## Befunde und Änderung

- Manifest: `display: standalone`, relativer Start und Scope, vorhandene Icons. Die 15 Pfade der App-Shell existieren; lokale HTML-Referenzen auf JS, CSS, Icons und Manifest sind enthalten.
- Reproduzierter kleiner Datenintegritätsfehler: `Money.parse('1e309')` ergab `Infinity`; ein zu großer Centbetrag wurde ebenfalls akzeptiert. `js/money.js` verwirft nun nicht endliche Eingaben und Centbeträge außerhalb des sicheren Ganzzahlbereichs (`null`). Normale deutsche Beträge bleiben unverändert parsebar.
- Wegen der Änderung einer ausgelieferten Datei: `service-worker.js` von `cashcount-v12` auf `cashcount-v13` erhöht. Keine neuen App-Shell-Dateien.

## Prüfungen und Exitcodes

| Prüfung | Ergebnis | Exitcode |
| --- | --- | ---: |
| `node --check` für `js/*.js` und `service-worker.js` (8 Dateien) | Syntax OK | 0 |
| Synthetische Money-/CSV-Assertions (10 Assertions; u. a. Komma, Tausenderpunkt, `Infinity`, zu großer Centbetrag, CSV-Escaping) | bestanden | 0 |
| PWA-Shell-/HTML-/Manifestprüfung (15 Cache-Pfade, Referenzen, Icons, Standalone, Version) | bestanden | 0 |
| `git diff --check` | keine Whitespace-Fehler | 0 |
| Erster lokaler HTTP-Smoketest über Testskript | Server nicht erreichbar | 1 |
| Wiederholter HTTP-Smoketest per Subprozess | Socket-Verbindung nicht möglich | 1 |
| HTTP-Server im selben Python-Prozess | `PermissionError: [Errno 1] Operation not permitted` beim Socket-Bind | 1 |

## Offene Punkte

- Ein vollständiger Browser-/iPhone-PWA-Lauf einschließlich Service-Worker-Installation und Offline-Neustart konnte in dieser Shell wegen der Socket-Sperre nicht verifiziert werden. Dies ist ein Umgebungsblocker, kein durch die statischen Prüfungen belegter App-Fehler.
- Git am Ende: nur `src/js/money.js` und `src/service-worker.js` geändert; dieser Bericht neu. Kein Commit/Push.
