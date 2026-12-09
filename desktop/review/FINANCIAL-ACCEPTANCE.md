# Unabhängige Finanzabnahme (synthetische Daten)

Stand: 2026-12-09. Quelle der Sollregeln: `desktop/CONTRACT.md` und `docs/budget-planung-2026-12-09/12-ENTSCHEIDUNG.md`. Einzeltest: `node --test desktop/tests/acceptance/financial-invariants.test.mjs`.

## Ergebnis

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
