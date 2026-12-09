# Headless Screen-Abnahme · 09.12.2026

> Historischer Reviewstand. Aktuelle technische Abnahme einschließlich F12, korrigierter Befunde und Prüfzahlen: [Projektfortschritt](../release/PROJEKT-FORTSCHRITT.md) und [F12-Abnahme](F12-ABNAHME.md). Frühere Testzahlen und Socket-Sperren unten gelten für die jeweils damaligen Läufe. Persönliche Freigabe bleibt offen.

## Vertrags- und Quellstand

Maßgeblich sind `desktop/CONTRACT.md` (Desktop-Root `budgetDesktopVersion: 1`), `desktop/UI-CONTRACT.md`, `desktop/native/BRIDGE.md` (Bridge v1) und die elf Abnahmekriterien aus `docs/budget-planung-2026-12-09/12-ENTSCHEIDUNG.md`. Laufzeit: Node `v26.11.0`, npm `11.20.0`. Die Prüfungen verwenden nur künstliche Finanzwerte, den minimalen Test-DOM und eine Native-Bridge als Mock. Keine GUI, Profile, Schlüssel, Tokens oder Live-Daten wurden benutzt.

Quell-Snapshot als SHA-256 (gekürzt auf zwölf Hex-Zeichen, Stand der Prüfläufe):

| Datei | SHA-256-Anfang |
| --- | --- |
| `ui/main.mjs` | `740f4140fa2e` |
| `ui/budgets-ui.mjs` | `b2e2f2f9f8d0` |
| `ui/goals-ui.mjs` | `05b0c307c3a4` |
| `ui/planning-ui.mjs` | `48b84d3c489e` |
| `ui/envelopes-ui.mjs` | `05e4d89b267f` |
| `ui/refunds-ui.mjs` | `ba94aad3ee6c` |
| `ui/settings-ui.mjs` | `062ab47b8a8cb` |
| `core/model.mjs` | `818538836f9c` |
| `core/funding.mjs` | `bcc2adc5d697` |
| `core/sync.mjs` | `042f9c99c03d` |
| `native/BRIDGE.md` | `617b791254d8` |
| `tests/acceptance/all-screens.test.mjs` | `7ea57b7b8d28` |
| `tests/acceptance/test-dom.mjs` | `7b2dff6b02d5` |

## Echte DOM-Bedienkette

`all-screens.test.mjs` startet mit leerem Desktop-Root, lädt `loadAccountConfig(null)` und importiert bewusst ein synthetisches mobiles Ledger-v2-Backup. Die Shell ruft `replaceState({data})` mit nativer Vorsicherung des vorherigen Roots auf. Gewöhnliche Edits laufen über `saveState`; Export und Reload prüfen den bestätigten Snapshot. Der Mock unterstützt auch `saveAccountConfig`, `loadSyncState(null)` und `saveSyncState({state})` für das Bridge-v1-Protokoll. Die Checkpoint-Datei gehört zum Repository und führt `pendingBudget` als Boolean; ein Core-`version`-Feld wird nicht nativ gespeichert. Die eigentliche Sync-Wiederaufnahme prüft die gesonderte Acceptance-Suite.

Die sechs Screens werden über Navigation bedient. Die Kette prüft Gesamt- und Kategorielimit samt Ist/Rest (1–3), explizit angelegte Vorlage, neuen Monat ohne stillen Plan und bewusste Übernahme (4), Ziel mit rein virtueller 50-€-Zuweisung (5), Planposten und Ist-Abgleich (6), 30/90-Tage-Prognose (7), positiven Übertrag aus 140 € Vormonatsrest in den Folgemonat (8), nur temporäres Szenario (9), aus echtem Istbestand gedeckten 60-€-Umschlag mit ausdrücklichem Zielbezug (10) und Teil-Erstattung (11). Der Prognose-Gesamtwert beträgt 677,50 € vor dem Abgleich und 690,00 € danach. Die 50-€-Planrate erzeugt keine reale Reserve: Nach 60 € Umschlagzuweisung sind bei 690 € Istbestand noch 630 € unzugewiesen; die Zielansicht zeigt die 60 € als nachgewiesene Deckung getrennt von der virtuellen Zuweisung.

Das importierte Ledger mit IDs, Buchungen und Quellwerten bleibt nach allen Aktionen und nach dem Reload gleich. Keine Geheimfeldnamen erscheinen im gespeicherten oder exportierten Root. Ungültige Formulare und ein synthetischer nativer Speicherfehler lassen den letzten bestätigten Root unverändert.

## Ergebnis und Grenzen

| Prüfung | Ergebnis |
| --- | --- |
| `node --test desktop/tests/acceptance/all-screens.test.mjs` | 2/2 bestanden |
| `node --test desktop/tests/acceptance/*.test.mjs` | 27/27 bestanden |
| `npm test --prefix desktop` | 189/189 bestanden |

Beide vollständigen Läufe wurden nach der letzten Teständerung erneut grün ausgeführt. Die vollständige Suite prüft unter anderem die synthetische `pendingBudget`-Wiederaufnahme über nativen Save/Load, Sync-Konflikte und die getrennte Budgetdatei. Reale macOS-Dateidialoge, WebKit und persönlicher GitHub-Abgleich sind damit nicht abgenommen. In dieser Screen-Abnahme blieb kein reproduzierbarer Produktfehler offen.
