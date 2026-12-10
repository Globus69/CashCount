# CashCount Budget für Mac – Anleitung

**Stand: 10. Dezember 2026.** Die native Mac-App wird als `desktop/build/CashCount Budget.app` gebaut. Das bisherige App-Artefakt ist ein Zwischenstand; ein unveränderlicher Release-Pfad folgt erst nach technischer Freigabe. App-Start und GUI sind am 10.12.2026 am echten Fenster geprüft, der Abgleich mit zwei Geräten ist durchgeführt; die persönliche Gesamtabnahme bleibt offen. Die iPhone-Oberfläche bleibt unverändert; Budgetbedienung auf dem iPhone kommt später. Der Sync mit dem bestehenden iPhone-Kassenbuch gehört bereits zur Mac-Version.

## Erster Start

1. Nach Freigabe des fertigen Builds `CashCount Budget.app` öffnen. Ein neuer Desktop-Speicher enthält keine erfundenen Konten oder Buchungen.
2. **Einen** Startweg wählen:
   - **Vorhandenes CashCount-v2-Backup:** Zu „Einstellungen“ wechseln und unter „Import und Export“ bei „Backup auswählen“ die JSON-Datei wählen. Die Vorschau mit Konten und Buchungen prüfen, „Vollständigen Ersatz bestätigen“ aktivieren und „Geprüftes Backup importieren“ wählen. Im **leeren** Startfenster öffnet „Backup importieren“ stattdessen den nativen Dateidialog und übernimmt ein gültiges CashCount-v2- oder Desktop-v1-Backup direkt; dort gibt es keine gesonderte Vorschau. Ein altes CashCount-v1-Backup wird nicht angenommen. **Ein Import ersetzt den gesamten bisherigen Desktop-Datenbestand**, einschließlich Mac-Budgets; bei vorhandenem Stand vorher „Desktop-Backup als JSON exportieren“. Der native Einstieg ist vor der Releasefreigabe im fertigen Host-Build noch zu prüfen.
   - **Privater GitHub-Sync:** In „Einstellungen“ unter „Private GitHub-Synchronisierung“ das eigene private Repository als `Eigentümer/Name` und den selbst verwalteten Token eingeben, „Verbindung konfigurieren“, dann „Sync-Status abrufen“ und „Jetzt synchronisieren“. Vor einer Übernahme die angezeigte Richtung und den Datenstand prüfen. Repository und Token nur in der App selbst eingeben; sie werden für diese Anleitung weder benötigt noch abgefragt.
3. Nach dem Import oder der Übernahme in „Einstellungen“ die angezeigten Konten, Startwerte und Buchungsanzahl prüfen. Erst dann Monatspläne anlegen.

Die App speichert ihren Arbeitsstand **getrennt** von CashCount auf dem iPhone. Sie greift nicht auf die iPhone-Datenbank oder ein Browserprofil zu. Ein Desktop-Backup ist eine private Finanzdatei und sollte an einem selbst gewählten geschützten Ort liegen. Der GitHub-Token bleibt derzeit **nur während der laufenden App im Prozessspeicher**; nach einem Neustart kann eine erneute Eingabe nötig sein. Eine dauerhafte Anmeldung ist nicht zugesagt.

Beim Sync bleibt die vorhandene iPhone-Datei `cashcount-data.json` im Ledger-v2-Format. Die Mac-Budgets einschließlich der Desktop-Zuordnungen (`annotations[]`) liegen separat in `cashcount-budget-desktop.json`. Der iPhone-Sync übernimmt damit weiterhin Kassenbuchdaten; er zeigt und bearbeitet noch keine Mac-Budgets oder Desktop-Zuordnungen. Beide Dateien bilden zusammen den Mac-Stand. Bei **„Abbrechen“ im Konflikt** bleibt der Konflikt offen und es wird nichts überschrieben. **„Teilabschluss“** bedeutet: Die Ledgerdatei wurde übertragen, die Budgetdatei ist noch offen. Der private, repositorygebundene Sync-Checkpoint merkt dies mit `pendingBudget: true` und `version: 1` auch nach einem Neustart; danach erneut synchronisieren und den Status prüfen, bevor der Stand als vollständig gilt. Der Checkpoint gehört nicht ins Desktop-Backup. Der Abgleich zwischen zwei Geräten ist am 10.12.2026 durchgeführt: Push und Pull in beide Richtungen wurden am physischen iPhone und an der Mac-App bestätigt.

Aktueller [technischer Abschluss und App-Paket](release/PROJEKT-FORTSCHRITT.md): F01–F16 implementiert, persönliche Abnahme offen.

## Sync-Anzeige

Die Kopfzeile oben rechts und der Kreis neben dem Logo zeigen jederzeit, ob noch etwas auf den privaten Abgleich wartet. Nach einer lokalen Eingabe steht dort **„Lokal gespeichert · Sync nötig“** und der Kreis ist rot; nach einem erfolgreichen Abgleich **„Synchronisiert“** mit grünem Kreis. Ohne bekannten veröffentlichten Stand bleibt die Anzeige neutral („Lokal geladen“). Die Prüfung läuft offline und ersetzt den Abgleich nicht: Ein Sync wird weiterhin in **Einstellungen → Private GitHub-Synchronisierung** ausgelöst.

## Erfassen und Kontostart

Die App öffnet mit **Erfassen**: Ausgaben, Einnahmen oder Umbuchungen mit Betrag, Datum, Konto, Kategorie und Notiz eingeben. Unter „Geschäft, Ort und weitere Zuordnung“ sind zusätzliche Merkmale möglich. Neue Kategorien werden ausdrücklich angelegt und beim privaten Sync mit iOS abgeglichen.

Unter **Einstellungen → Konten zum Stichtag kalibrieren** wird der tatsächliche Kontostand zu Beginn des Starttags festgelegt. Konto, Startdatum und Eurobetrag eingeben, **Kalibrierung prüfen**, danach **Kalibrierung speichern**. Frühere Buchungen bleiben unverändert und werden im Anfangsbestand gegengerechnet; Buchungen am Starttag zählen danach. Der Anfangsbestand wird mit iOS synchronisiert.

## Budgetfunktionen bedienen (F01–F16)

1. **Gesamtmonatslimit:** Unter „Budget“ den Monat wählen, das „Gesamtlimit in Euro“ eingeben und „Monatsplan speichern“. Leer bedeutet **kein Limit**; `0` bedeutet ein echtes Nulllimit, bei dem jede Ausgabe eine Überschreitung ist.
2. **Kategorielimits:** Im selben Monatsplan Limits für gewünschte Ausgabenkategorien eintragen. Sie sind Teile des Gesamtlimits und erhöhen es nicht. Ausgaben ohne eigenes Kategorielimit zählen trotzdem zum Gesamt-Ist.
3. **Soll, Ist, Rest:** Oben unter „Soll, Ist und Rest“ Ausgaben und Überschreitung ablesen. Ein negativer Planrest zeigt die Überschreitung. **Planrest ist keine Gelddeckung und kein Kontostand.** Einnahmen und Umbuchungen verringern das Ausgaben-Ist nicht.
4. **Vorlagen und Historie:** Unter „Budget“ bei „Monatsvorlagen“ eine „Vorlage anlegen“ und mit „Vorlage auf diesen Monat anwenden“ ausdrücklich übernehmen; alternativ den Vormonat bewusst kopieren. Mit der Monatsnavigation alte Pläne ansehen. Ein neuer Monat übernimmt nichts automatisch.
5. **Jahreskosten und Ziele:** Unter „Ziele“ „Name“ und „Jahreskosten / Zielbetrag in Euro“ eingeben, „Fälligkeitsdatum“ bei Bedarf setzen und „Ziel anlegen“ wählen. Die „Jahreskostenrate (1/12, nur Plan)“ wird automatisch berechnet. Geht der Betrag nicht durch zwölf, zeigt „Centrest in der 12. Planrate“ den Zusatz und die letzte Rate: Bei 1,00 € sind es elfmal 0,08 € und zuletzt 0,12 €. Mit „Monatszuweisung speichern“ lassen sich Beträge virtuell vormerken; das schafft **kein zusätzliches Geld**. Beispiel: 600 € Jahreszahlung ergeben 50 € Planrate. „Durch Umschlag für dieses Ziel nachgewiesen“ zeigt nur reale Deckung zum **angezeigten heutigen lokalen Tag**; spätere Buchungen zählen heute noch nicht. Ziel, Fälligkeit und spätere echte Zahlung gehören zu **derselben** Verpflichtung; die Zahlung nur einmal als Ausgabe buchen und den Planposten über „Zielzuordnung (optional)“ und den Ist-Abgleich zuordnen.
6. **Planposten und Kalender:** Unter „Planung“ eine erwartete Ausgabe, Einnahme oder Umbuchung mit Termin erfassen. Der „Fälligkeitskalender“ zeigt offene Termine. Nach der echten Buchung unter „Ist-Buchung“ die passende Buchung wählen, bei „Teilbetrag in Euro“ den bewusst zuzuordnenden Betrag eingeben und „Mit Ist abgleichen“ wählen. Beispiel: Planposten 30,00 €, Buchung 10,00 €, zugeordneter Teilbetrag 5,00 € → „offen 25,00 €“. Der Rest bleibt im Plan sichtbar; die Buchung und der Planposten werden dabei nicht verändert. Leere, ungültige, null oder zu hohe Teilbeträge werden abgewiesen. „Abgleich abbrechen“ verwirft den Entwurf; nach einem Speicherfehler wird kein erfolgreicher Abgleich angezeigt. Ein Planposten selbst bucht kein Geld.
7. **30/90-Tage-Prognose:** Unter „Planung“ 30 oder 90 Tage wählen und den geschätzten End- und Tiefststand je Konto ansehen. Ausgangspunkt sind gebuchte Kontostände; offene Termine und Regeln sind Annahmen. Abgeglichene Zahlungen dürfen nicht nochmals als offene Zahlung zählen.
8. **Übertrag:** Unter „Budget“ für den **neuen** Monat „Aus“, „Nur positiver Rest“ oder „Rest und Fehlbetrag“ wählen und „Übertragsregel speichern“. Standard ist aus. Der Übertrag ändert nur den Plan, keinen Kontostand.
9. **Was wäre wenn?:** Unter „Planung“ einen offenen Termin wählen, Probebetrag oder Probetermin eingeben und „Szenario berechnen“. „Probe zurücksetzen“ beendet den Vergleich. Die Vorschau speichert keine geänderte Buchung und keinen neuen Basisplan.
10. **Gedeckte Umschläge:** Unter „Umschläge“ bei „Budgetrelevante Konten“ die tatsächlich finanzierenden Konten und die Überziehungsregel wählen, dann „Umschläge aktivieren“. Umschlag anlegen, Kategorien zuordnen und mit „Jetzt zuweisen“ Geld virtuell zuweisen. Über „Zielbezug (optional)“ ein bestehendes Ziel **ausdrücklich** mit höchstens einem Umschlag verknüpfen; Name oder Kategorie erzeugen diese Verknüpfung nicht. Nur der geprüfte Bestand der gewählten Konten und die tatsächliche Zuweisung können ein Ziel real decken. Monatslimit, Zielrate, Ziel-Monatszuweisung und erwartete Einnahmen sind keine Deckung. Umschläge ändern keine Kontostände; Zuweisungen lassen sich auch virtuell verschieben.
11. **Erstattungen:** Unter „Erstattungen“ eine **gebuchte** Einnahme einer **gebuchten** Ausgabe mit einem Teilbetrag zuordnen. Nur dieser Teil mindert die ausdrücklich als „Nettoausgaben“ bezeichnete Auswertung im Monat der Erstattung. Die ursprüngliche Bruttoausgabe und beide Buchungen bleiben bestehen. Eine Zuordnung darf weder Ausgabe noch Einnahme übersteigen und kann wieder gelöscht werden.
12. **Ausgaben & Zuordnung (F12, technisch abgeschlossen):** Der neue Screen **„Ausgaben“** zeigt Einzelbuchungen mit Standardfokus auf **Ausgaben** sowie optionalem Filter auf **Einnahmen** oder **Alle** (Umbuchungen bleiben getrennt). Multifilter (u. a. Zeitraum, Suche, Kategorie, Konto, Kostenart, Bereich, Geschäft, Ort, Umschlag und „Unklassifiziert“) sowie Gruppierungen (z. B. nach Geschäft, Ort, Kategorie oder Konto) weisen **Brutto**, **Erstattung** und **Netto** getrennt aus und zeigen den jeweiligen Umschlag-, Plan- und Erstattungsbezug. Per Inline-Einzelzuordnung mit Vorschlag-Chips lassen sich je Buchung **Kostenart** (`Fix` / `Variabel` / `Einmalig`), **Bereich** (`Privat` / `Beruflich`), **Geschäft**, **Ort**, freie **Tags** und eine **Desktop-Notiz** hinterlegen, ohne die Kassenbuch-Buchung selbst zu verändern. Unter **„Auswertungen“** fließen diese Angaben in Übersichten zu **Top-Geschäften**, **Top-Orten** und **Kostenart** ein.

## Verteilungsmatrix (F17, technisch abgeschlossen)

Der Screen **„Verteilung“** (Navigationseintrag direkt nach „Budget“) verteilt den verfügbaren Monatsbetrag (Gesamtlimit des Monats) auf Bereiche, Rücklagen sowie dauernde und wiederkehrende Ausgaben und zeigt die Planung in vier Reitern: **Verteilung** (Bereiche, gestapelter Balken, nicht Verplantes), **Monats-Matrix** (Bereich × Monat, Plan/Ist), **Prioritäts-Matrix** (Kostenart × Muss/Soll/Kann) und **Jahr** (Jahresplanung aus einem Monat). Bereiche und Posten lassen sich anlegen, umbenennen, ändern und löschen; Vorschläge, die Übernahme aus dem Vormonat und die Jahresplanung ergänzen sie. **Reine Planung:** keine Buchung, keine Änderung von Kontoständen, kein Eingriff in das mobile Ledger. Allokationen sind reine Planmarkierungen. Stand und Prüfbelege: [AUFGABEN.md](../AUFGABEN.md), Eintrag F17.

## Architektur und Desktop-Datenmodell

Die native macOS-App lädt `desktop/index.html` in WebKit mit Self-only-CSP. `desktop/ui/main.mjs` koordiniert Navigation, Snapshot-Zustand und Persistenz über `desktop/ui/native-bridge.mjs` und den nativen Swift-Host unter `desktop/native/`; es gibt keinen Browser-Datenbank-Fallback.

- **Core-Logik (`desktop/core/`):** Reine Cent-Berechnungen ohne direkte DOM- oder Speicherabhängigkeit: `model.mjs`, `budgets.mjs`, `goals.mjs`, `forecast.mjs`, `envelopes.mjs`, `funding.mjs`, `refunds.mjs`, `accounts.mjs`, `analytics.mjs`, **`expenses.mjs`** (Filterung, Gruppierung mit Brutto-/Erstattungs-/Nettosummen, Vorschläge sowie Umschlag-, Plan- und Erstattungsbezug je Buchung), `persistence.mjs` und `sync.mjs`.
- **UI-Screens (`desktop/ui/`):** `budgets-ui.mjs`, **`expenses-ui.mjs`** (Screen „Ausgaben“ mit Multifilter, Gruppierung und Inline-Einzelzuordnung inkl. Vorschlag-Chips), `analytics-ui.mjs`, `goals-ui.mjs`, `planning-ui.mjs`, `envelopes-ui.mjs`, `refunds-ui.mjs`, `settings-ui.mjs` sowie `charts.mjs` für CSP-konforme SVG-Diagramme.
- **Rückwärtskompatibles Datenfeld `annotations[]`:** Desktop-Zuordnungen je `transactionId` (`costType`, `scope`, `merchant`, `location`, `tags`, `note`) liegen im Desktop-Root (`budgetDesktopVersion: 1`) im optionalen Array `annotations[]`. Ältere Desktop-v1-Backups und Sync-Stände ohne `annotations[]` bleiben vollständig lesbar und werden beim Normalisieren mit `annotations: []` (sowie fehlenden `tags` als `[]`) ergänzt. Beim GitHub-Sync wird `annotations[]` ausschließlich über `cashcount-budget-desktop.json` abgeglichen; reine Änderungen an `annotations[]` lösen keinen Ledger-Write aus. Das mobile Ledger `cashcount-data.json` (CashCount v2) und die PWA unter `src/` bleiben unverändert.

## Freiwilliges zusätzliches Desktop-Konto

Unter „Einstellungen“ bleiben bestehende Konten nur zur Ansicht. Für ein freiwilliges Zusatzkonto „Neuer Kontoname“ und „Startwert in Euro“ ausfüllen und „Neues Konto anlegen“ wählen. Die App erzeugt eine dauerhafte ID; sie lässt sich vor dem ersten Speichern unter „Erweitert: dauerhafte Konto-ID“ ändern. Name und ID müssen jeweils eindeutig sein. „Erweitert: Konfiguration als JSON“ ist nur für die technische Bearbeitung mehrerer Zusatzkonten nötig. Synthetisches Beispiel:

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

`12345` bedeutet 123,45 €. Das Beispiel **nicht für echte Konten übernehmen**: eine eigene stabile ID und eigene Werte wählen. Vorhandene Konten, ihre IDs und ihre Startwerte nicht ändern. Ein zusätzlicher Name allein ist keine sichere Identität. Beim normalen Formular speichert „Neues Konto anlegen“ die Ergänzung; im erweiterten JSON-Editor heißt der Knopf „Kontenkonfiguration prüfen und speichern“. Die native Bridge hat dafür getrennte `loadAccountConfig`- und `saveAccountConfig`-Operationen; ihre Funktion im fertigen Host-Build gehört zur Integrationsabnahme.

## Wenn etwas nicht klappt

- **Backup abgelehnt:** Nur CashCount v2 oder CashCount Desktop v1 verwenden. Datei und angezeigte Vorschau prüfen; ein abgebrochener oder ungültiger Import darf den Desktop-Stand nicht teilweise ersetzen.
- **Sync-Konflikt:** Beide Stände prüfen, dann ausdrücklich einen vollständigen Stand wählen oder abbrechen. Nach App-Neustart Sync-Status vor dem Veröffentlichen erneut abrufen.
- **Teilabschluss oder Netzfehler:** Nicht als vollständigen Sync behandeln. Verbindung herstellen, „Jetzt synchronisieren“ erneut ausführen und beide Dateien beziehungsweise den Status prüfen.
- **Token oder Kontenkonfiguration nicht verfügbar:** Fehlercode und Handlung notieren, jedoch keine Zugangsdaten in Backups, Fehlerberichte oder Projektdateien kopieren. Der Host-Build ist vor Freigabe mit synthetischen Daten zu prüfen.

Der [synthetische Selbsttestplan](SELBSTTEST.md) trennt technische Prüfungen von Stefans späterem persönlichen Start-, Fenster-, Import-, Export- und Zwei-Geräte-Test.

## Quellenpaket und Release

`desktop/scripts/package-source.sh` erstellt unter `desktop/build/` ein zeitgestempeltes Quellen-ZIP und ein JSON-Manifest mit SHA-256 je Datei und für das ZIP. Es packt nur Desktop-Quellen, Dokumentation, Tests und die benötigte Iconquelle; der Inhalt des ZIP ist bei identischem Quellenstand bytegleich. Das Skript baut keine App. Die [Release-Checkliste](release/RELEASE-CHECKLIST.md) trennt Quellpaket, Headless-Build und den späteren persönlichen Test. Ein Paket während laufender Quellarbeiten ist kein finaler Release-Snapshot.
