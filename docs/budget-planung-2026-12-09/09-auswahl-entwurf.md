# Budgetplanung: erster Auswahlentwurf

Stand: 09.12.2026 · **Nur Analyse und Planung.** Die folgenden Funktionen sind Vorschläge für eine spätere Auswahl, keine freigegebenen Produktanforderungen. Ziel ist eine einfache Budgethilfe für private, nichtkommerzielle Nutzung. Geldbeträge bleiben in Cent; Budgets und Rücklagen sind Planwerte und ändern keinen tatsächlichen Kontostand.

## Gesicherter Iststand und Voraussetzung

- **Vorhanden:** Vier Konten (Bar, Sparda, Revolut, Mercedes) stehen in [`config.js`](../../src/js/config.js); [`ensureSeed`](../../src/js/db.js) ergänzt beim Start Konten aus `CONFIG.accounts.list`, die anhand ihres Namens noch fehlen. Bestehende Konten und Anfangsbestände werden bei diesem Abgleich nicht überschrieben. Ein weiteres Konto lässt sich damit schon per `config.js` ergänzen. Namensänderungen wären für diesen namensbasierten Abgleich keine sichere Methode zum Umbenennen.
- **Vorhanden:** Einnahmen, Ausgaben, Kategorien, Konten, Umbuchungen und wiederkehrende Regeln; Transfers zählen nicht als Einnahme/Ausgabe ([`ITERATION.md`](../../ITERATION.md), [`KONZEPT.md`](../KONZEPT.md)).
- **Vorhanden:** Monatsstatistik mit Einnahmen, Ausgaben, Saldo, Kategorien und Sechsmonatstrend sowie eine dreimonatige **Bestandsprognose allein aus aktiven wiederkehrenden Regeln** ([`app.js`](../../src/js/app.js)). Ein Budgetlimit, Rücklagenziel oder Szenario ist im geprüften App-Code nicht ersichtlich.
- **Zwingender Bestandsschutz für jede Stufe:** Die vier vorhandenen Konten, ihre IDs und Bestände, Buchungen und Transfers bleiben unverändert. Ein neu konfiguriertes Konto wird additiv angelegt; Planwerte ändern weder Buchungen noch Kontostände. Für neue persistierte Planwerte sind Backup und optionaler Geräte-Sync mitzudenken, ohne echte Nutzerdaten für die Planung zu lesen.

**Aufwandsskala:** S = kleine Erweiterung bestehender Auswertung; M = neues Planmodell und Oberfläche; L = mehrere verknüpfte Berechnungen und zusätzliche Prüfungen. Relative Einschätzung, keine Zeitzusage. Die Abnahmekriterien beschreiben spätere Umsetzung; sie wurden hier nicht getestet.

## A · Grundbudget (kleinster sinnvoller Start)

| Nr. | Auswählbare Funktion | Nutzen | Aufwand | Abhängigkeit | Abnahme bei späterer Umsetzung |
| --- | --- | --- | --- | --- | --- |
| **1** | Monatliches Gesamtausgabenbudget in Euro festlegen und ändern | Ein privater monatlicher Ausgabenrahmen wird sichtbar. | M | Neues Planwertmodell; Kontenbestandsschutz | Für einen Monat wird ein positiver Centwert gespeichert; die tatsächlich gebuchten Ausgaben dieses Monats werden korrekt dagegen gerechnet. Einnahmen und Transfers verändern den Budgetverbrauch nicht. |
| **2** | Monatsbudget je Blatt-Kategorie festlegen | Erkennbar, welche Ausgabenart den Rahmen verbraucht. | M | 1; vorhandene Kategorie-IDs | Pro gewählter Blatt-Kategorie werden gebuchte Ausgaben des Monats genau einmal gezählt. Nicht budgetierte und archivierte Kategorien bleiben nachvollziehbar; die Summe der Kategorieziele wird nicht fälschlich als zusätzliches Geld dargestellt. |
| **3** | Verbrauch, Restbetrag und Überschreitung in der Monatsübersicht anzeigen | Sofortiges Feedback ohne zusätzliche Buchungsschritte. | S | 1; für Kategoriezeilen 2 | Anzeige stimmt mit Monatsgrenzen und Centwerten überein; bei fehlendem Budget steht „nicht festgelegt“, bei Überschreitung ein klarer negativer Rest. |

**Empfohlener erster Schnitt:** 1 und 3; 2 ergänzt die gewünschte Detailtiefe. Vorhandene Monatsstatistik wird wiederverwendet, aber Budgetwerte selbst sind neu.

## B · Planung und Rücklagen

| Nr. | Auswählbare Funktion | Nutzen | Aufwand | Abhängigkeit | Abnahme bei späterer Umsetzung |
| --- | --- | --- | --- | --- | --- |
| **4** | Monatliche geplante Einnahmen und Ausgaben erfassen | Kommende Monate lassen sich vor der Buchung überschlagen. | M | A-Grundlage für Vergleich; neues Planwertmodell | Planwerte sind klar als Planung markiert und vom gebuchten Ist getrennt. Monatswechsel, Änderung und Löschung funktionieren; Buchungen und Kontostände bleiben unverändert. |
| **5** | Virtuelle Rücklagenziele mit Zielbetrag und monatlicher Rate | Größere private Ausgaben können über Monate vorbereitet werden. | M | 4 für Monatsplanung | Ziel, bisher zugeordneter Planbetrag und fehlender Betrag sind nachvollziehbar. Eine virtuelle Zuordnung erzeugt weder Transfer noch Ausgabe und verändert keinen Kontostand. |
| **6** | Optionaler Budgetübertrag in den Folgemonat | Nicht verbrauchter Rahmen kann bewusst weitergenutzt werden. | M | 1–3; festgelegte Monatsgrenzen | Übertrag ist ausdrücklich ein- oder ausschaltbar, wird nur einmal angewandt und bleibt getrennt vom tatsächlichen Kontostand sichtbar. Negative Reste werden nach einer vorab festgelegten, sichtbaren Regel behandelt. |

**Reihenfolge:** 4 vor 5; 6 ist unabhängig von Rücklagen und sollte nur gewählt werden, wenn monatliche Budgets tatsächlich fortgeschrieben werden sollen.

## C · Erweiterte Prognose und Szenarien

| Nr. | Auswählbare Funktion | Nutzen | Aufwand | Abhängigkeit | Abnahme bei späterer Umsetzung |
| --- | --- | --- | --- | --- | --- |
| **7** | Planprognose für mehrere Monate mit Ist, wiederkehrenden Regeln und manuellem Plan | Zeigt mögliche Budgetlücken frühzeitig. | L | 4; vorhandene Regeln und Bestandsprognose | Annahmen und Zeitraum werden angezeigt. Bereits gebuchte wiederkehrende Einträge werden nicht doppelt gezählt; Plan- und Istwerte sowie Bestandsprognose bleiben unterscheidbar. Ohne ausreichende Daten wird keine Scheingenauigkeit behauptet. |
| **8** | Temporäre Was-wäre-wenn-Szenarien für Betrag oder Zeitpunkt | Auswirkungen einer geplanten größeren Ausgabe lassen sich vergleichen. | M–L | 7 | Änderungen im Szenario wirken nur auf die Vorschau. Verlassen oder Zurücksetzen stellt die Ausgangsansicht wieder her; Buchungen, Konten und gespeicherter Plan bleiben unverändert. |

## Auswahl für CHEF

**Eine einfache Umsetzungsfrage nach der Gesamtsynthese:** „Welchen Umfang soll ich zuerst umsetzen: **A** Grundbudget (Nr. 1–3), **A+B** zusätzlich Planung/Rücklagen (Nr. 1–6) oder **A+B+C** zusätzlich Prognose/Szenarien (Nr. 1–8)?“ Einzelne Nummern können als abweichende Auswahl genannt werden. Diese Frage wird hier nur vorbereitet; es wird kein Dialog geöffnet.

## Grenzen dieses Entwurfs

Die Aufwandsschätzung und die Reihenfolge sind Empfehlungen aus dem dokumentierten Iststand und einer lesenden Codeprüfung. Sie enthalten keine Prüfung mit realen Finanzdaten, keinen Browserlauf, keine App-Builds und keine Freigabe zur Implementierung. Eine finale Auswahl kann nach den übrigen Analysen angepasst werden.
