# Vorschlag: Budgetbedienung auf dem iPhone

**Status:** Analyse und Planung für private, nichtkommerzielle Nutzung. Keine Funktion ist damit zur Umsetzung beschlossen. Die bestehende schnelle Buchung und alle vorhandenen Konten bleiben unverändert. Ein zusätzliches Konto soll weiterhin über `config.js` ergänzbar sein; die Budgetansicht verändert weder Konten noch Anfangsbestände.

## Begriffe und Rechenregeln für die Oberfläche

| Anzeige | Bedeutung |
| --- | --- |
| **Kontostand** | Tatsächlich gebuchter Bestand der Konten, durchlaufend über Monate. Transfers ändern nur die beteiligten Konten. |
| **Monatsrahmen** | Selbst gesetzte Obergrenze für die geplanten Ausgaben eines Monats, unabhängig vom Kontostand. |
| **Verplant** | Summe der Kategorienbudgets plus geplanter Monatsbeiträge zu Jahreszielen. Das ist eine Planung, keine Abbuchung. |
| **Noch zu verplanen** | Monatsrahmen minus Verplant. Ein negativer Wert zeigt eine überplante Monatssumme. |
| **Ist** | Im gewählten Monat tatsächlich gebuchte Ausgaben der Kategorie; Transfers und noch nicht erzeugte wiederkehrende Buchungen zählen nicht. |
| **Im Budget verfügbar** | Kategorienbudget minus Ist. Kann negativ werden; sagt nichts über verfügbares Geld auf einem Konto aus. |

Ein Jahresziel zeigt **„geplanter Beitrag“**, nicht „angespart“, solange kein gesonderter Nachweis für wirklich zurückgelegtes Geld existiert. Für ein Ziel vorgemerkte Beträge dürfen nicht zusätzlich als frei verplanbar erscheinen. Einnahmen und Bestandsprognosen bleiben separat beschriftete Informationen; sie erhöhen einen manuell gesetzten Monatsrahmen nicht stillschweigend.

## Platzierung und kompakte Text-Wireframes

Der Einstieg **„Budget“** liegt als Eintrag in **„Mehr“**; ein optionaler, kleiner Hinweis in „Erfassen“ führt dorthin. Die bestehende Navigation mit fünf Bereichen, Betragseingabe, Schnellbeträgen, Kategorie- und Kontoauswahl sowie der ständig erreichbare Speichern-Knopf behalten ihren Platz. Nach einer Buchung kann eine kurze Zeile das verbleibende Kategorienbudget zeigen, ohne die Buchung zu sperren.

```text
ERFASSEN (unveränderte Hauptaufgabe)
Kontostand gesamt                 1.850 €
[ Betrag ] [Schnellbeträge] [Ausgabe/Einnahme]
[ Kategorie ] [ Konto ] [ Datum / Notiz ]
[           Speichern           ]
Optional darunter: Im Budget verfügbar: 275 €  → Budget
```

```text
BUDGET · Dezember 2026                [‹] [›]
Monatsrahmen                       2.000 €
Verplant                           1.700 €
Noch zu verplanen                    300 €
Kontostand gesamt (separat)        1.850 €
[ Monatsplan ändern ] [ Ziel hinzufügen ]
Kategorien       Budget       Ist      Im Budget verfügbar
Einkauf            400 €     125 €           275 €
…
```

```text
KATEGORIE · Einkauf · Dezember 2026
Budget                         [ 400,00 € ]
Ist                                125,00 €
Im Budget verfügbar                275,00 €
[ Speichern ]  [ Zurück ]
Hinweis bei Erhöhung: Noch zu verplanen sinkt um die Differenz.
```

Die Beträge im Wireframe sind ein **fiktives, rechnerisch stimmiges Beispiel**: 2.000 € Monatsrahmen, 1.500 € Kategorienbudgets und 200 € Zielbeiträge ergeben 1.700 € Verplant und 300 € Noch zu verplanen. Der gezeigte Kontostand ist unabhängig davon.

## Sechs Kernabläufe zur Auswahl

1. **Budget starten:** In „Mehr → Budget“ „Monatsplan anlegen“ öffnen, Monat wählen, Monatsrahmen in Euro eingeben, speichern. Die Seite erklärt knapp: „Planung ändert keinen Kontostand.“ **Leer:** Ohne Plan „Für Dezember gibt es noch keinen Monatsplan“ mit primärem Startknopf; Ist-Buchungen bleiben sichtbar. **Fehler:** Leerer, ungültiger oder negativer Betrag erhält eine Meldung direkt am Feld; bei lokalem Speicherfehler bleibt die Eingabe stehen und „Erneut speichern“ ist möglich.
2. **Monatsplan aufbauen:** Auf der Budgetseite „Monatsplan ändern“ wählen, Monatsrahmen und die Summe „Verplant / Noch zu verplanen“ sehen; optional den Vormonat als bearbeitbare Vorlage übernehmen. Übernahme fordert eine sichtbare Vorschau und ersetzt keinen bestehenden Plan ohne Bestätigung. **Leer:** Ohne Vormonat beginnt ein leerer Plan. **Fehler:** Überplanung wird sofort als negativer Rest mit Text erklärt; Speichern bleibt als bewusste Entscheidung möglich, da ein Plan keine Zahlung blockiert.
3. **Kategorienbudget festlegen:** Aus der Kategorienliste eine buchbare Blatt-Kategorie öffnen, Betrag eingeben und speichern. Die Auswahl folgt der vorhandenen zweistufigen Kategorieordnung; Eltern mit Unterkategorien zeigen nur eine zusammengefasste Ansicht, damit Ausgaben nicht doppelt gezählt werden. **Leer:** „Noch kein Budget für diese Kategorie“ und „Budget festlegen“; Ist darf trotzdem angezeigt werden. **Fehler:** Ungültige Eingabe wird am Feld erklärt; eine archivierte oder nicht mehr vorhandene Kategorie wird als historische Zuordnung lesbar gezeigt und kann nicht neu beplant werden, bis eine gültige Kategorie gewählt ist.
4. **Jahresrücklage/Ziel planen:** „Ziel hinzufügen“, Name, Zielbetrag, Zielmonat und geplanter Monatsbeitrag eingeben; in der Monatsplanung erscheint der Beitrag unter „Verplant“. Eine einfache Rechenhilfe darf einen Monatsbeitrag vorschlagen, die Person bestätigt den Wert. **Leer:** „Noch keine Ziele“ mit „Ziel hinzufügen“. **Fehler:** Zielmonat vor dem Startmonat oder ungültiger Betrag wird direkt am Feld erklärt. Reicht der Monatsrahmen nicht, erscheint „Noch zu verplanen“ negativ; weder Kontostand noch tatsächlich angespartes Geld werden daraus abgeleitet.
5. **Soll/Ist beim Buchen prüfen:** Die normale schnelle Buchung bleibt der kürzeste Weg. Nach Speichern einer Ausgabe aktualisiert die Budgetansicht „Ist“ und „Im Budget verfügbar“ der gewählten Kategorie; Bearbeiten/Löschen einer Buchung korrigiert diese Werte. Bei Einnahmen und Transfers erfolgt keine Zuordnung zu Ausgabenbudgets. **Leer:** Für eine nicht beplante Kategorie steht „Kein Budget festgelegt“, neben den tatsächlichen Ausgaben. **Fehler:** Überschreitung wird mit Betrag und Text „Budget um … überschritten“ sichtbar; die Buchung bleibt möglich. Scheitert das Speichern der Buchung, wird keine neue Ist-Summe behauptet.
6. **Plan anpassen und Monat wechseln:** Im Budget einen Monat wählen, einzelne Beträge ändern und die Auswirkungen auf „Verplant“ sowie „Noch zu verplanen“ vor dem Speichern sehen. Alte Monatspläne und Buchungen bleiben beim Wechsel erhalten; ein neuer Monat startet leer oder aus einer bewusst gewählten Vorlage. **Leer:** Für einen neuen Monat erscheint „Noch kein Plan“ statt einer stillschweigenden Fortschreibung. **Fehler:** Beim Verlassen ungespeicherter Änderungen erscheint „Änderungen verwerfen / Weiter bearbeiten“; nach einem fehlgeschlagenen lokalen Speichern bleiben Werte zur erneuten Eingabe erhalten.

## Bedienung und Offline-Verhalten

- Einspaltige Ansicht, große Schaltflächen und klar beschriftete Eingabefelder für Daumenbedienung; Beträge als Ziffern mit deutschem Komma. Monatswechsel und Zurück sind auch ohne Wischgeste erreichbar.
- Werte werden nicht nur durch Farbe unterschieden: „Noch zu verplanen“, „Im Budget verfügbar“ und „überschritten“ stehen als Text neben dem Betrag. Reihenfolge von Fokus und Überschriften ist nachvollziehbar; Hinweise und Fehler sind am zugehörigen Feld lesbar.
- Ein bestätigter Plan wird lokal gespeichert und ist offline nutzbar. Falls der bestehende optionale Geräte-Sync später Budgetdaten einbezieht, muss die Ansicht lokalen Speicherstand, ausstehende Synchronisierung und Konflikt eindeutig anzeigen; ein ungeklärter Konflikt darf keine scheinbar aktuelle Gesamtsumme vortäuschen. Die konkrete Sync- und Datenmodellentscheidung gehört in die spätere Umsetzungsauswahl.

## Offene Produktentscheidungen vor der Umsetzung

- Soll ein Monatsrahmen nur manuell gesetzt werden oder darf eine Einnahmenprognose als **Vorschlag** dienen?
- Soll ein Jahresziel lediglich geplante Beiträge führen oder zusätzlich nachweisbare tatsächliche Rücklagen mit eigener Buchungslogik? Bis dahin keine Anzeige „angespart“.
- Soll der optionale Budgethinweis in „Erfassen“ standardmäßig sichtbar sein oder nur nach Aktivierung eines Monatsplans?
