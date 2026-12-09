# Unabhängige Finanzabnahme (synthetische Daten)

> Historischer Reviewstand. Aktuelle technische Abnahme einschließlich F12, korrigierter Befunde und Prüfzahlen: [Projektfortschritt](../release/PROJEKT-FORTSCHRITT.md) und [F12-Abnahme](F12-ABNAHME.md). Frühere Testzahlen und Socket-Sperren unten gelten für die jeweils damaligen Läufe. Persönliche Freigabe bleibt offen.

Historischer Einzelteststand: 2026-12-09. Quelle der Sollregeln: `desktop/CONTRACT.md` und `docs/budget-planung-2026-12-09/12-ENTSCHEIDUNG.md`. Einzeltest: `node --test desktop/tests/acceptance/financial-invariants.test.mjs`.

## Damaliger Abnahmestand · 09.12.2026, 10:57 EET

**F01–F11 synthetisch implementiert und geprüft; keine App-/persönliche Releasefreigabe.** Die frühere 8/8-Finanzabnahme und 18/18-Nachprüfung unten sind gezielte ältere Belege. Der jüngste belegte Node-Gesamtlauf nach QS-03-Fix ist `npm --prefix desktop test`, **Exit 0, 222/222**; der gezielte Sechs-Screen-Test ist **Exit 0, 2/2** (`desktop/build/chef-round/all-screens-fix/review.md`). Der vorherige Vollverifikationsbericht mit 221/222 ist Altstand.

Die drei später gefundenen Finanzbefunde aus `desktop/build/chef-round/financial/review.md` sind geschlossen: **F05** berechnet reale Zieldeckung mit lokalem `asOfDate` bis zum angezeigten heutigen Tag; eine zukünftige Einnahme ist heute keine Deckung. Die Jahreskostenplanung weist den Centrest in der zwölften Rate aus (1,00 € = elfmal 0,08 € plus 0,12 €). Gezielte Tests: Ziele/Funding **26/26, Exit 0**, unabhängige Ziel-UI-Grenzfälle **3/3, Exit 0** (`goals-fix/review.md`, `goal-regression/review.md`). **F06** verlangt im Ist-Abgleich einen positiven, geprüften Teilbetrag; Plan 30,00 €, Buchung 10,00 €, Link 5,00 € lässt 25,00 € offen und verändert die Ledger-Buchung nicht. Planning/Forecast **23/23, Exit 0** (`planning-fix/review.md`). Diese Läufe verwenden synthetische Daten und lokale Kalendertage; Centbeträge bleiben sichere Integer.

Die vollständige Native-Suite bleibt beim lokalen Socket mit `POSIX EPERM`, Exit **133**, blockiert. Der gezielte Journaltest **25/25 PASS** ersetzt sie nicht. App-Build und PERS01/PERS02 (persönliche GUI-/Zwei-Geräte-Abnahme) sind offen. Der alte `20261209T085013Z`-Quell-ZIP-Hash gilt wegen Acceptancefix und Dokumentänderungen nicht für den finalen Stand. **Keine Releasefreigabe.**

## Historischer Einzeltest

**8 von 8 Akzeptanztests bestanden.** Die Tests verwenden ausschließlich erfundene Daten und die synthetische Integrationsfixture aus `desktop/tests/integration/fixtures.mjs`. Ihr Ledger-Baseline-Hash (SHA-256 über `JSON.stringify(baseline)`) war bei dieser Prüfung `db671c4002ddaa29c9cf8d49f52ee2b9d4cf07366deeb8689cee8da5d3662caa`. Der Test vergleicht den Hash vor und nach Budgetauswertung; er liest keine mobile App-Datei.

| Prüfpunkt | Unabhängige Sollgleichung | Ergebnis |
| --- | --- | --- |
| Monats- und Kategorierahmen | 100000 − (26000 + 23000 + 10000) = 41000; Kategoriegrenzen addieren nichts | Bestanden |
| Fehlendes und Null-Limit | `null` bleibt ohne Rest; `0 − Ist` ist negativ | Bestanden |
| Übertrag mit fehlendem Februarplan | Januarrest 6000 darf nicht in März springen; Märzrest 8000 − 3000 = 5000; April 6000 + 5000 = 11000 | Bestanden |
| Historische Rückdatierung | Neue Januar-Zuordnung ergibt Januar 3000, März 8000, April 14000; Eingaben bleiben unverändert | Bestanden |
| Erstattung im Folgemonat | Februar-Netto 1000 − ausdrücklich verknüpfte 5000 = −4000; Januar bleibt 8000 | Bestanden |
| Stichtag, bereits gebuchte Regel, Transfer | Istbestand enthält Buchungen bis zum Stichtag; gebuchte Regel erzeugt keinen zweiten Abfluss; interner Transfer ändert Gesamtsaldo um 0 | Bestanden |
| Umschläge und mehrere Zweckreserven | Istgeld = frei + verbleibender Umschlag + 40000 + 20000; Ausgabe reduziert Istgeld und Umschlagrest, nicht nochmals freies Geld | Bestanden |
| Prognose für mehrere Zwecke | Zusätzlich zu geplanten Ausgaben nur `max(0, Reserve − offene Ausgabe)` je Zweck abziehen | Bestanden |
| **Expliziter Teilabgleich** | Plan 3000, gebuchte Ausgabe 1000, Link **500**: offen 3000 − 500 = **2500** | Bestanden |

## Korrektur und Nachprüfung

`forecastDesktop` übergibt jetzt den ausdrücklich verknüpften `amountCents` und `occurrenceDate` an die Prognoserechnung. Der volle gebuchte Betrag bleibt im Ist-Startsaldo; nur der Linkbetrag vermindert den offenen Plan. Ohne Teilbetrag gilt weiterhin der volle Buchungsbetrag. Ein gebuchtes Ziel darf nicht gleichzeitig mehrere Planereignisse entlasten. Ein Teiltransfer bewegt beide Einzelkonten genau einmal und ändert den Gesamtsaldo nicht.

Nachprüfung: `node --test desktop/tests/forecast.test.mjs desktop/tests/acceptance/financial-invariants.test.mjs` — **18 bestanden, 0 fehlgeschlagen** (10 Prognose- und 8 Finanzabnahmetests). Die Prognosetests decken zusätzlich Stichtag, Sonntag `0`, Februar-Kappung für Ankertag `31`, verschobenen Regeltermin, Teiltransfer, doppelte Links, unveränderte Eingaben und den bisherigen Vollabgleich ab. App-GUI, echte Konten, mobile Daten, Sync und Live-Deployment wurden in dieser isolierten Finanzabnahme nicht geprüft.
