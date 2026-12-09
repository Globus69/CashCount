# F12 · Ausgaben & Zuordnung: technische Abnahme

**09.12.2026.** Ausschließlich synthetische Daten; aktuelle Gesamtbelege im [Projektfortschritt](../release/PROJEKT-FORTSCHRITT.md).

## Umfang

Einzelbuchungen mit Ausgabenfokus und Einnahmen-/Alle-Filter, Monat/Alle Monate, Suche, Kategorie, Konto, Umschlag, Kostenart, Bereich, Geschäft, Ort, Tag und Unklassifiziert. Gruppierung nach Geschäft, Ort, Kategorie, Konto, Kostenart und Bereich mit getrennten Brutto-/Erstattungs-/Nettosummen. Inline-Editor und Vorschlag-Chips; Metadaten bleiben im Desktop-Root und ausschließlich in `cashcount-budget-desktop.json`.

Kostenart bedeutet Fix/Variabel/Einmalig, Bereich Privat/Beruflich; weitere Merkmale sind freie Tags. Die erste Stufe bearbeitet einzelne Buchungen. Automatische Sammelzuordnung ist kein Bestandteil dieser Version.

## Korrigierter Randfall

Ein importiertes Tag `Obst, Gemüse` war vertragsgemäß ein einzelnes Tag. Der Editor serialisierte es jedoch ungequotet und zerlegte es beim nächsten Speichern in zwei Tags – auch bei einer reinen Notizänderung. Der neue Regressionstest schlug vor der Korrektur reproduzierbar fehl.

Editor und Core verwenden nun dieselbe Parser-/Formatierlogik für kommagetrennte Listen mit gequoteten Tags. Innere Anführungszeichen werden verdoppelt. Unvollständige Quotes bleiben im Entwurf und verhindern jede Speicherung; ein Vorschlag-Chip verwirft den unvollständigen Entwurf nicht. Speicherung bleibt ein Array, ohne Datenvertrags- oder mobile Formatänderung.

Drei Regressionstests prüfen Roundtrip einschließlich Unicode und Quotes, Bearbeiten mit Vorschlägen sowie unvollständige Eingaben ohne Write und spätere Korrektur. Die vorhandenen Integrationsprüfungen belegen Budget-only-Push, unveränderte Ledgerdatei, identischen Pull und ältere Budgetdateien ohne `annotations`.

## Bedienlauf und Grenze

In einer lokalen Browser-Demo wurden Ausgaben geöffnet, eine Desktop-Notiz gespeichert, beide komplexen Tags unverändert angezeigt, nach Geschäft gruppiert und die Auswertungen mit Top-Geschäften/-Orten/-Tags geöffnet. Ausschließlich synthetische Fixture, Speicher im Arbeitsspeicher und deaktivierte Datei-/GitHub-Aktionen. Die persönliche native GUI- und Zwei-Geräte-Abnahme nach [SELBSTTEST](../SELBSTTEST.md) bleibt offen.

Die Ausgabenansicht benennt ihr Netto als Lebenszeitbetrachtung der ausgewählten Originalausgaben einschließlich späterer Erstattungen. Die Monatsauswertung behält das bisherige Buchungsmonat-Prinzip bei; es wurde keine Finanzrechnung verändert.
