# CashCount Budget für Mac – persönlicher Selbsttest

**Stand: 9. Dezember 2026.** Die folgenden Schritte sind eine Anleitung für einen späteren persönlichen Test. Ein Agent hat die App-Oberfläche, echte Profile, echte Finanzdaten und den Sync zwischen zwei Geräten **nicht** geöffnet oder geprüft. Das bisherige App-Artefakt ist ein Zwischenstand; der unveränderliche Release-Pfad folgt nach der technischen Freigabe. Für diesen Test muss ein **fertiger regulärer Build** vorliegen; ein Host-Platzhalter ist keine fertige App.

## Nur mit erfundenen Daten beginnen

Für die automatisierten Tests existiert die künstliche Vorlage `desktop/tests/integration/fixtures.mjs`: „Test Bargeld“, „Test Giro“, erfundene Buchungen und feste Test-IDs. Daraus kann ein CashCount-v2-Beispielbackup erzeugt werden. Der folgende Befehl schreibt ausschließlich in einen neu angelegten temporären Ordner und liest keine privaten Daten:

```sh
cd /Users/SWS/DEVELOP/CashCount
node --input-type=module -e 'import { mkdtempSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { copyBaseline } from "./desktop/tests/integration/fixtures.mjs"; const dir = mkdtempSync(join(tmpdir(), "cashcount-budget-demo-")); const file = join(dir, "nur-synthetisch-cashcount-v2.json"); writeFileSync(file, JSON.stringify({ meta: { app: "CashCount", version: 2 }, ...copyBaseline() }, null, 2)); console.log(file);'
```

Den ausgegebenen Dateipfad nur für den **bewussten manuellen Import** verwenden. Es gibt derzeit **keinen zugesicherten Demo- oder Testroot-Startbefehl** für die native App. **Wichtig: Ein Import ersetzt den gesamten Desktop-Datenbestand.** Deshalb diesen manuellen Durchgang nur in einem ausdrücklich isolierten macOS-Testkonto oder auf einer noch leeren Desktop-Installation ausführen. In einem bereits genutzten Desktop-Profil vorher das Desktop-Backup exportieren, dessen Ablage prüfen und den Ersatz nur nach eigener Entscheidung bestätigen. Das Beispielbackup niemals in das private produktive GitHub-Repository synchronisieren.

## Persönliche Prüffolge mit der Testvorlage

| Schritt | Handlung | Erwartung |
| --- | --- | --- |
| 1. Start | Fertige `CashCount Budget.app` öffnen, ohne Backup. | Leerer Desktop-Start bietet Import oder Sync; keine erfundenen Bestandskonten. |
| 2. Import | Unter „Einstellungen“ bei „Backup auswählen“ das CashCount-v2-Beispielbackup wählen, Vorschau lesen, „Vollständigen Ersatz bestätigen“ aktivieren, dann „Geprüftes Backup importieren“. „Backup importieren“ im leeren Startfenster gesondert an einem wieder leeren Testroot prüfen: Der native Dateidialog übernimmt dort direkt, ohne zweite Vorschau. | Vier Testkonten und fünf Testbuchungen werden angezeigt; iPhone bleibt unverändert. Abbruch der Auswahl ändert nichts. Bei vorhandenem Stand muss `replaceState` vor dem Ersatz die bisherige Datei sichern; ein Sicherungsfehler darf nichts ersetzen. |
| 3. Budget 1–3 | März 2026 wählen: Gesamtlimit 1.000 €, Lebensmittel 300 €, Mobilität 200 € speichern. | Bruttoausgaben 590 €, Planrest 410 €, Lebensmittelrest 40 €, Mobilität −30 €. Die 50 € Testeinnahme und 80 € Umbuchung ändern das Ausgaben-Ist nicht. |
| 4. Vorlage 4 | Eine Vorlage mit den Märzwerten anlegen, April zunächst ansehen und dann die Vorlage bewusst übernehmen. | Vor der Übernahme kein still kopierter Aprilplan; März bleibt lesbar. |
| 5. Ziel 5 | Unter „Ziele“ Name und „Jahreskosten / Zielbetrag in Euro“ mit 600 € eingeben; „Fälligkeitsdatum“ wahlweise leer lassen oder setzen und „Ziel anlegen“. Danach mit „Monatszuweisung speichern“ eine virtuelle Zuweisung erfassen. | Die App zeigt automatisch 50 € „Jahreskostenrate (1/12, nur Plan)“. Kein Konto erhält diesen Betrag und keine zweite Ausgabe entsteht. Die vorhandene Aprilzahlung von 600 € nur einmal zuordnen. |
| 6. Planung 6–7 | Für die vorhandene Aprilzahlung einen passenden Planposten anlegen und abgleichen. Zusätzlich einen neuen synthetischen Termin innerhalb der nächsten 30 Tage anlegen und 30/90 Tage vergleichen. | Der historische Abgleich zählt die Zahlung nicht nochmals als offen. Der neue Termin erscheint im Kalender und in der Prognose als Schätzung. |
| 7. Übertrag 8 | Für April nacheinander „Aus“, „Nur positiver Rest“ und „Rest und Fehlbetrag“ prüfen. | Die Regel gilt für den Übergang in April; Testkontostände bleiben gleich. |
| 8. Probe 9 | Bei einem offenen Termin Betrag oder Datum testweise ändern, dann Probe zurücksetzen. | Nur die Vorschau ändert sich; danach gilt wieder der gespeicherte Basisplan. |
| 9. Umschläge 10 | Unter „Umschläge“ Test Giro bei „Budgetrelevante Konten“ wählen, Überziehungsregel setzen und „Umschläge aktivieren“. Einen Umschlag anlegen, über „Zielbezug (optional)“ ausdrücklich mit dem Ziel aus Schritt 5 verknüpfen und mit „Jetzt zuweisen“ einen Betrag zuweisen. Auch einen unverknüpften Umschlag prüfen. | Nur der gedeckte Rest des ausdrücklich verknüpften Umschlags zeigt reale Zieldeckung. Die 50 € Planrate und eine virtuelle Ziel-Monatszuweisung erzeugen keine Deckung. „Verfügbar“ bezieht sich auf vorhandenes Testgeld; Überdeckung wird abgelehnt oder ausdrücklich als Defizit gezeigt. Kontostände bleiben gleich. |
| 10. Erstattung 11 | Die vorhandene Testeinnahme von 50 € mit der Testausgabe „Lebensmittel“ von 260 € über einen Teilbetrag von 20 € verknüpfen und wieder lösen. | Die Nettoausgaben für März sinken vorübergehend von 590 € auf 570 €; Bruttoausgaben bleiben 590 €. Überzahlung wird verhindert. |
| 11. Export | „Desktop-Backup als JSON exportieren“, Zielort selbst wählen und Datei dort prüfen. | Vollständiger Desktop-Stand; Datei privat aufbewahren. Keinen echten Token hineinkopieren. |
| 12. Fenster | App-Fenster schließen und erneut öffnen. | Zuletzt bestätigter Desktop-Stand ist wieder da; ein unbestätigter Dialog hat nichts ersetzt. |
| 13. Zusatzkonto | Unter „Einstellungen“ nur mit synthetischen Werten „Neuer Kontoname“ und „Startwert in Euro“ ausfüllen, „Erweitert: dauerhafte Konto-ID“ bei Bedarf ansehen, „Neues Konto anlegen“ wählen. „Erweitert: Konfiguration als JSON“ nur separat mit synthetischen Zusatzkonten prüfen. | Neue eindeutige ID, Name und Cent-Startwert erscheinen; bestehende vier Konten samt IDs und Startwerten bleiben unverändert. |

## Persönlicher Sync-Schritt mit eigenen Geräten

Erst nach den synthetischen Schritten und mit einem **separat gesicherten echten Bestand** durchführen. Repository und Token ausschließlich selbst in der App eingeben; sie gehören nicht in diesen Plan oder einen Agentenbericht.

Vor diesem Schritt muss die technische Abnahme die nativen `loadAccountConfig`-/`saveAccountConfig`-Operationen, den repositorygebundenen `loadSyncState`-/`saveSyncState`-Checkpoint und die Privacy-Prüfungen mit rein synthetischen Daten bestanden haben. Der Bericht darf nur Teststatus und Fehlercodes enthalten, keine persönlichen Werte. Falls einer dieser Punkte offen ist, den persönlichen Sync noch nicht starten.

1. Am iPhone das bestehende CashCount-v2-Backup beziehungsweise den aktuellen Ledger-Stand selbst sichern. Am Mac ein Desktop-Backup exportieren. Die beiden Sicherungen getrennt aufbewahren.
2. Auf dem Mac „Sync-Status abrufen“. Prüfen, ob lokaler und entfernter Stand zur erwarteten Quelle passen. Bei Konflikt testweise „Abbrechen“ wählen: Es darf keine Seite überschrieben werden.
3. Danach bewusst „Remote-Daten übernehmen“ **oder** „Lokale Daten veröffentlichen“ wählen, je nachdem welcher vollständige Stand erhalten bleiben soll. Niemals auf Verdacht veröffentlichen. Nach „Teilabschluss“ erneut synchronisieren und vollständigen Abschluss prüfen.
4. Auf dem zweiten Gerät ausschließlich eine harmlose **synthetische** Testbuchung verwenden, falls es ein isoliertes Test-Repository ist. Bei produktivem Repository lieber nur Bestände und unveränderte Konten vergleichen. Die iPhone-Oberfläche bleibt eine Kassenbuchoberfläche ohne Budgetansicht.
5. Nach App-Neustart den Status erneut abrufen. Eine erneute Token-Eingabe kann nötig sein, weil der Token nur im laufenden Prozess gehalten wird. Bei einem Teilabschluss muss der repositorygebundene Checkpoint `version: 1` und `pendingBudget: true` bewahren, damit der Budget-Upload fortgesetzt werden kann; nach vollständigem Abschluss entfällt `pendingBudget`. Prüfen, dass `cashcount-data.json` weiter das iPhone-Ledger-v2-Format hat und die Budgetdaten separat vorliegen. Zusätzlich prüfen, dass ein Desktop-Backup weder Token noch Sync-Checkpoint enthält.

**Noch nicht als bestanden markieren:** persönlicher App-Start, Fensterschließen und Wiederöffnen, Datei-Import und -Export sowie Sync zwischen zwei Geräten. Automatische Unit- und Headless-Prüfungen ersetzen diese Bedien- und Geräteprüfung nicht.
