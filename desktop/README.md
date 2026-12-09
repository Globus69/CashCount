# CashCount Budget für Mac – Anleitung

**Stand: 9. Dezember 2026.** Die native Mac-App wird als `desktop/build/CashCount Budget.app` gebaut. Das endgültige Artefakt und sein persönlicher Start sind noch abzunehmen. Die iPhone-Oberfläche bleibt unverändert; Budgetbedienung auf dem iPhone kommt später. Der Sync mit dem bestehenden iPhone-Kassenbuch ist bereits für die Mac-Version vorgesehen.

## Erster Start

1. Nach Freigabe des fertigen Builds `CashCount Budget.app` öffnen. Ein neuer Desktop-Speicher enthält keine erfundenen Konten oder Buchungen.
2. **Einen** Startweg wählen:
   - **Vorhandenes CashCount-v2-Backup:** Zu „Einstellungen“ wechseln, dort unter „Import und Export“ die JSON-Datei auswählen. Die Vorschau mit Konten und Buchungen prüfen und den vollständigen Ersatz ausdrücklich bestätigen. Auch „Backup importieren“ im leeren Startfenster führt über den nativen, geprüften Import für CashCount v2 oder Desktop v1. Ein altes CashCount-v1-Backup wird nicht angenommen. **Ein Import ersetzt den gesamten bisherigen Desktop-Datenbestand**, einschließlich Mac-Budgets; vorher bei Bedarf „Desktop-Backup als JSON exportieren“. Diese Startfenster-Bridge ist vor der Releasefreigabe noch im fertigen Host-Build zu prüfen.
   - **Privater GitHub-Sync:** In „Einstellungen“ unter „Private GitHub-Synchronisierung“ das eigene private Repository als `Eigentümer/Name` und den selbst verwalteten Token eingeben, „Verbindung konfigurieren“, dann „Sync-Status abrufen“ und „Jetzt synchronisieren“. Vor einer Übernahme die angezeigte Richtung und den Datenstand prüfen. Repository und Token nur in der App selbst eingeben; sie werden für diese Anleitung weder benötigt noch abgefragt.
3. Nach dem Import oder der Übernahme in „Einstellungen“ die angezeigten Konten, Startwerte und Buchungsanzahl prüfen. Erst dann Monatspläne anlegen.

Die App speichert ihren Arbeitsstand **getrennt** von CashCount auf dem iPhone. Sie greift nicht auf die iPhone-Datenbank oder ein Browserprofil zu. Ein Desktop-Backup ist eine private Finanzdatei und sollte an einem selbst gewählten geschützten Ort liegen. Der GitHub-Token bleibt derzeit **nur während der laufenden App im Prozessspeicher**; nach einem Neustart kann eine erneute Eingabe nötig sein. Eine dauerhafte Anmeldung ist nicht zugesagt.

Beim Sync bleibt die vorhandene iPhone-Datei `cashcount-data.json` im Ledger-v2-Format. Die Mac-Budgets liegen separat in `cashcount-budget-desktop.json`. Der iPhone-Sync übernimmt damit weiterhin Kassenbuchdaten; er zeigt und bearbeitet noch keine Mac-Budgets. Beide Dateien bilden zusammen den Mac-Stand. Bei **„Abbrechen“ im Konflikt** bleibt der Konflikt offen und es wird nichts überschrieben. **„Teilabschluss“** bedeutet: Die Ledgerdatei wurde übertragen, die Budgetdatei ist noch offen. Erneut synchronisieren und den Status prüfen, bevor der Stand als vollständig gilt. Eine echte Synchronisierung zwischen zwei Geräten wurde noch nicht persönlich geprüft.

## Die elf Budgetfunktionen bedienen

1. **Gesamtmonatslimit:** Unter „Budget“ den Monat wählen, das „Gesamtlimit in Euro“ eingeben und „Monatsplan speichern“. Leer bedeutet **kein Limit**; `0` bedeutet ein echtes Nulllimit, bei dem jede Ausgabe eine Überschreitung ist.
2. **Kategorielimits:** Im selben Monatsplan Limits für gewünschte Ausgabenkategorien eintragen. Sie sind Teile des Gesamtlimits und erhöhen es nicht. Ausgaben ohne eigenes Kategorielimit zählen trotzdem zum Gesamt-Ist.
3. **Soll, Ist, Rest:** Oben unter „Soll, Ist und Rest“ Ausgaben und Überschreitung ablesen. Ein negativer Planrest zeigt die Überschreitung. **Planrest ist keine Gelddeckung und kein Kontostand.** Einnahmen und Umbuchungen verringern das Ausgaben-Ist nicht.
4. **Vorlagen und Historie:** Im Budgetbereich eine „Monatsvorlage“ anlegen und für einen neuen Monat ausdrücklich übernehmen; alternativ den Vormonat bewusst kopieren. Mit der Monatsnavigation alte Pläne ansehen. Ein neuer Monat übernimmt nichts automatisch.
5. **Jahreskosten und Ziele:** Unter „Ziele“ einen Zweck, Zielbetrag, Monatsrate und gegebenenfalls Fälligkeit anlegen. „Virtuelle Monatszuweisung“ zeigt vorgemerkte Beträge, **kein zusätzliches Geld**. Beispiel: 600 € Jahreszahlung mit 50 € monatlicher Planung. Ziel, Fälligkeit und spätere echte Zahlung gehören zu **derselben** Verpflichtung; die Zahlung nur einmal als Ausgabe buchen und passend zuordnen.
6. **Planposten und Kalender:** Unter „Planung“ eine erwartete Ausgabe, Einnahme oder Umbuchung mit Termin erfassen. Der „Fälligkeitskalender“ zeigt offene Termine. Nach der echten Buchung den Posten mit der passenden „Ist-Buchung“ abgleichen; ein Planposten selbst bucht kein Geld.
7. **30/90-Tage-Prognose:** Unter „Planung“ 30 oder 90 Tage wählen und den geschätzten End- und Tiefststand je Konto ansehen. Ausgangspunkt sind gebuchte Kontostände; offene Termine und Regeln sind Annahmen. Abgeglichene Zahlungen dürfen nicht nochmals als offene Zahlung zählen.
8. **Übertrag:** Unter „Budget“ für den **neuen** Monat „Aus“, „Nur positiver Rest“ oder „Rest und Fehlbetrag“ wählen und „Übertragsregel speichern“. Standard ist aus. Der Übertrag ändert nur den Plan, keinen Kontostand.
9. **Was wäre wenn?:** Unter „Planung“ einen offenen Termin wählen, Probebetrag oder Probetermin eingeben und „Szenario berechnen“. „Probe zurücksetzen“ beendet den Vergleich. Die Vorschau speichert keine geänderte Buchung und keinen neuen Basisplan.
10. **Gedeckte Umschläge:** Unter „Umschläge“ zuerst die tatsächlich finanzierenden Konten und die Überziehungsregel wählen. Dann Umschläge anlegen, Kategorien zuordnen und Beträge zuweisen oder zwischen Umschlägen verschieben. Nur der geprüfte Bestand der gewählten Konten deckt Zuweisungen; Monatslimits und erwartete Einnahmen tun das nicht. Umschläge und Zielrücklagen sind virtuell und ändern keine Kontostände.
11. **Erstattungen:** Unter „Erstattungen“ eine **gebuchte** Einnahme einer **gebuchten** Ausgabe mit einem Teilbetrag zuordnen. Nur dieser Teil mindert die ausdrücklich als „Nettoausgaben“ bezeichnete Auswertung im Monat der Erstattung. Die ursprüngliche Bruttoausgabe und beide Buchungen bleiben bestehen. Eine Zuordnung darf weder Ausgabe noch Einnahme übersteigen und kann wieder gelöscht werden.

## Freiwilliges zusätzliches Desktop-Konto

Unter „Einstellungen“ bleiben bestehende Konten nur zur Ansicht. Eine zusätzliche Desktop-Konfiguration braucht für **jedes neue Konto** eine dauerhaft eindeutige ID, einen eindeutigen Namen und einen Anfangswert als ganzen Centbetrag. Synthetisches Beispiel für das JSON-Feld „Konfiguration als JSON“:

```json
{
  "additionalAccounts": [
    {
      "id": "beispiel-konto-2026-001",
      "name": "Beispielkonto Urlaub",
      "startBalanceCents": 12345
    }
  ]
}
```

`12345` bedeutet 123,45 €. Das Beispiel **nicht für echte Konten übernehmen**: eine eigene stabile ID und eigene Werte wählen. Vorhandene Konten, ihre IDs und ihre Startwerte nicht ändern. Ein zusätzlicher Name allein ist keine sichere Identität. Die Konfiguration wird erst mit „Kontenkonfiguration prüfen und speichern“ gespeichert. Die native Bridge hat dafür getrennte `loadAccountConfig`- und `saveAccountConfig`-Operationen; ihre Funktion im fertigen Host-Build gehört zur Integrationsabnahme.

## Wenn etwas nicht klappt

- **Backup abgelehnt:** Nur CashCount v2 oder CashCount Desktop v1 verwenden. Datei und angezeigte Vorschau prüfen; ein abgebrochener oder ungültiger Import darf den Desktop-Stand nicht teilweise ersetzen.
- **Sync-Konflikt:** Beide Stände prüfen, dann ausdrücklich einen vollständigen Stand wählen oder abbrechen. Nach App-Neustart Sync-Status vor dem Veröffentlichen erneut abrufen.
- **Teilabschluss oder Netzfehler:** Nicht als vollständigen Sync behandeln. Verbindung herstellen, „Jetzt synchronisieren“ erneut ausführen und beide Dateien beziehungsweise den Status prüfen.
- **Token oder Kontenkonfiguration nicht verfügbar:** Fehlercode und Handlung notieren, jedoch keine Zugangsdaten in Backups, Fehlerberichte oder Projektdateien kopieren. Der Host-Build ist vor Freigabe mit synthetischen Daten zu prüfen.

Der [synthetische Selbsttestplan](SELBSTTEST.md) trennt technische Prüfungen von Stefans späterem persönlichen Start-, Fenster-, Import-, Export- und Zwei-Geräte-Test.

## Quellenpaket und Release

`desktop/scripts/package-source.sh` erstellt unter `desktop/build/` ein zeitgestempeltes Quellen-ZIP und ein JSON-Manifest mit SHA-256 je Datei und für das ZIP. Es packt nur Desktop-Quellen, Dokumentation, Tests und die benötigte Iconquelle; der Inhalt des ZIP ist bei identischem Quellenstand bytegleich. Das Skript baut keine App. Die [Release-Checkliste](release/RELEASE-CHECKLIST.md) trennt Quellpaket, Headless-Build und den späteren persönlichen Test. Ein Paket während laufender Quellarbeiten ist kein finaler Release-Snapshot.
