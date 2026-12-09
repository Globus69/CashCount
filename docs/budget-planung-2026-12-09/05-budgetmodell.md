# Budgetmodell und Rechenregeln – Entwurf (09.12.2026)

**Status:** Analyse und Planung für private, nichtkommerzielle Nutzung. Keine Funktion ist hiermit implementiert oder freigegeben. Die vorhandenen Konten, Kategorien, Buchungen und Kontostände bleiben unverändert. Ein weiteres Konto lässt sich schon heute über `CONFIG.accounts.list` in `src/js/config.js` ergänzen; der vorhandene Startabgleich ergänzt fehlende Konten anhand des Namens. Budgetlogik darf diesen Mechanismus nicht ändern.

## 1. Entscheidbare Funktionen

| Umfang | Funktion | Fachliche Regel |
| --- | --- | --- |
| Kern | Ausgabenbudget definieren | Eigener Name und feste Menge bestehender Blattkategorie-IDs; unabhängig von Konten. |
| Kern | Monatsplan und Zuweisung | Pro Budget und Kalendermonat ein geplanter Betrag und ein tatsächlich virtuell zugewiesener Betrag in Cent. Planung ist Wunschwert, Zuweisung die verfügbare Budgetbasis. |
| Kern | Soll/Ist/Rest | Soll = Monatsplan; Ist = zugeordnete Nettoausgaben mit Buchungsdatum im Monat; Rest = Zuweisung − Ist. Überziehung wird als negativer Rest angezeigt. |
| Kern | Historische Neuberechnung | Bearbeiten, Löschen und Rückdatieren einer Buchung aktualisieren alle betroffenen Monatswerte; keine gespeicherten Ist-Summen als führende Daten. |
| Optional | Übertrag | Positiven Rest, Fehlbetrag oder beides nach festgelegter Regel in den Folgemonat übernehmen. |
| Optional | Rückerstattungen | Einnahme ausdrücklich als Erstattung einer Ausgabe markieren und dieser zuordnen; mindert deren Budget-Ist im Monat der Erstattung. |
| Optional | Sparziele | Eigenständige virtuelle Zielreserve mit Zielsumme/Datum und Zuweisungen, ohne Einnahme/Ausgabe oder Transfer auszulösen. |
| Optional | Finanzierungsübersicht | Manuelle Zuweisungen gegen eine separat definierte verfügbare Geldbasis prüfen; vermeidet die falsche Gleichsetzung von Budgetrest und Kontostand. |

Die Kernversion kann Ausgaben direkt aus `transactions` zählen. Eine Erstattung zählt darin zunächst als normale Einnahme außerhalb des Ausgabenbudgets. Eine automatische Erkennung anhand gleicher Beträge, Notizen oder Kategorien wäre mehrdeutig und ist nicht vorgesehen.

## 2. Additives Datenmodell

Neue Datensätze referenzieren bestehende IDs, ändern aber keine vorhandenen Records. IDs sind UUID-Strings, Monate `YYYY-MM`, Daten `YYYY-MM-DD`; Geldwerte sind sichere Integer in Cent (`Number.isSafeInteger`). Keine Gleitkomma-Euro-Werte in Budgetrecords.

```js
budgetDefinitions: {
  id, name,
  categoryHistory: [{ fromMonth, categoryIds: [leafCategoryId, ...] }],
  activeFromMonth, archived, createdAt,
  rolloverMode: 'none' | 'positive' | 'signed' // optional, Standard 'none'
}
budgetMonthPlans: {
  id, budgetId, month,
  plannedCents, assignedCents, updatedAt
}
// optionale, eigenständige Erweiterungen:
budgetRefundLinks: { id, refundTransactionId, expenseTransactionId, amountCents }
savingsGoals: { id, name, targetCents, targetDate, archived }
savingsGoalMonths: { id, goalId, month, assignedCents }
```

Für `budgetMonthPlans` gilt eindeutig `(budgetId, month)`; die ID kann aus beiden Schlüsseln gebildet oder durch einen Unique-Index abgesichert werden. `plannedCents`, `assignedCents` und Zielzuweisungen sind **nichtnegative** Cent-Integer. Ein negativer Budgetrest ist ein **Rechenergebnis**, kein negativer Planwert und keine negative Buchung. Negative Zuweisungen oder Umbuchungen zwischen Budgets benötigen bei Bedarf eine gesondert definierte Funktion; sie gehören nicht zum Kern. Fehlende Monatspläne bedeuten Plan und Zuweisung `0`, niemals eine stillschweigende Kopie des Vormonats. Ein Budget ohne Kategorien ist nur als Entwurf/archivierter Datensatz zulässig und zählt keine Buchung.

Ein Budget bindet Blatt-IDs, nicht Namen oder Spalten. `categoryHistory` enthält chronologisch sortierte, eindeutige Startmonate; für einen Buchungsmonat gilt die letzte Version mit `fromMonth ≤ Monat`. Umbenennung und Verschiebung einer Kategorie ändern die Zuordnung nicht. Archivierung erhält die ID und ihre Historie. Wenn eine vormals buchbare Kategorie zu einem Elternknoten mit Kindern wird, bleibt ihre alte ID für historische Buchungen auswertbar; neue Zuweisungen dürfen nur aktuelle Blätter wählen. Wird eine Kategorie physisch gelöscht, bleibt die ID im Budget als nicht auflösbare historische Referenz sichtbar, bis der Nutzer sie bewusst neu zuordnet. Keine automatische Umverteilung an Kinder. Pro aktiver Blatt-ID und Monat darf höchstens **ein** Budget Eigentümer sein; beim Ändern der Zuordnung ist eine Überschneidung zu verhindern. Eine Änderung legt ab dem gewählten Monat eine neue Version an, damit frühere Monatsberichte stabil bleiben. Die genaue UI dafür ist vor Umsetzung zu entscheiden.

Konten werden für Budgetgruppen nicht vorausgesetzt. Ein Zusatzkonto aus `config.js` kann wie bisher Buchungen tragen; dessen Ausgaben zählen allein über die Kategorie. Eine optionale Kontenfilterung wäre eine spätere Funktion und müsste genau festlegen, wie historische Buchungen ohne `accountId` behandelt werden (heute: Default-Konto). Bestehende Konten dürfen dafür weder umbenannt noch migriert werden.

## 3. Monatsrechnung

Für Budget `b` und Monat `m` werden gültige, bestehende `transactions` anhand des **Buchungsdatums** `date` mit Präfix `YYYY-MM` ausgewählt. `createdAt` und Sync-Zeitpunkt bestimmen den Budgetmonat nicht. Nur `type: 'expense'` und eine zum Buchungsmonat gültige zugeordnete Blatt-ID erhöhen das Ist. `transfers` und `recurring`-Regeln zählen nicht; erst die tatsächlich erzeugte `transaction` zählt genau einmal. Einnahmen zählen nur im optionalen, explizit verknüpften Erstattungsfall gegen das Ausgaben-Ist. Bei Teilrückerstattung darf die Summe der Links zur Einnahme deren Betrag nicht übersteigen; eine Ausgabe darf höchstens bis zu ihrem Betrag entlastet werden. Überzahlungen sind gesonderte Einnahmen. Erfolgt die Erstattung erst in einem späteren Monat, darf dessen `IstNetto` negativ sein: Die Gutschrift erhöht dann den Rest dieses Monats. Für die Budgetzuordnung der Erstattung gilt die Version des **ursprünglichen Ausgabemonats**, auch wenn die Kategoriezuordnung inzwischen geändert wurde.

```text
AusgabenIst(b,m) = Σ Ausgabenbetrag der passenden Transaktionen im Monat
Erstattung(b,m) = Σ gültige Erstattungsanteile mit Erstattungsdatum im Monat
IstNetto(b,m) = AusgabenIst(b,m) − Erstattung(b,m)
Übertrag(b,m) = 0                                  bei 'none'
              = max(0, Rest(b,Vormonat))           bei 'positive'
              = Rest(b,Vormonat)                   bei 'signed'
Verfügbar(b,m) = assignedCents(b,m) + Übertrag(b,m)
Rest(b,m) = Verfügbar(b,m) − IstNetto(b,m)
Planabweichung(b,m) = plannedCents(b,m) − IstNetto(b,m)
```

Bei `signed` kann `Verfügbar` negativ sein: Das zeigt einen vorgetragenen Fehlbetrag, erzeugt aber keine Schuld oder Kontobewegung. Bei `positive` wird eine Überziehung im Folgemonat nicht belastet; diese Entscheidung muss in der Oberfläche klar erkennbar sein. Übertrag beginnt erst in `activeFromMonth`; davor gilt `0`. Eine Kette wird chronologisch vom ersten aktiven Monat bis zum angezeigten Monat berechnet. Geänderte Buchungen, Erstattungslinks, Monatspläne oder Zuordnungen in einem alten Monat invalidieren alle Folgemonate derselben Kette. Rundung ist unnötig, weil ausschließlich Cent-Integer addiert/subtrahiert werden. Kalendergrenzen folgen lokalen ISO-Daten, nicht UTC-Zeitstempeln. Ungültige Datums- oder Betragseinträge dürfen nicht stillschweigend mitgerechnet werden.

**Zuweisung vs. Geldbestand:** `assignedCents` reserviert Geld ausschließlich als Rechenposten. Sie schreibt weder `transactions` noch `transfers`, ändert keinen Kontostand und führt keine Zahlung aus. Ohne eigene Finanzierungsbasis darf die Oberfläche keinen „noch auf Konten verfügbar“-Wert aus Budgetresten ableiten. Mehrfachzuweisungen aus demselben realen Geld wären sonst möglich; die optionale Finanzierungsübersicht braucht dafür eine definierte Startbasis und Regeln für Einnahmen, Ausgaben, Sparziele und Überziehungen.

### Beispiel in Cent

Budget „Lebensmittel“, `rolloverMode: 'signed'`; die Zuordnung umfasst zwei vorhandene Blattkategorien. Januar: Plan und Zuweisung jeweils `20 000` Cent. Ausgaben `23 500` Cent, eine ausdrücklich verknüpfte Erstattung `1 500` Cent mit Erstattungsdatum im Januar. Ist netto `22 000`, Rest `20 000 − 22 000 = −2 000` Cent. Februar: Plan und Zuweisung `15 000` Cent, Ausgaben `9 000` Cent. Übertrag `−2 000`, verfügbar `13 000`, Rest `4 000` Cent. Eine später erfasste, auf Januar datierte zusätzliche Ausgabe von `1 000` Cent ändert Januar auf Ist `23 000` und Rest `−3 000`; Februar wird daraufhin mit Übertrag `−3 000` neu berechnet und endet bei `3 000` Cent. Kein Kontostand ändert sich durch diese Neuberechnung; die rückdatierte **Ausgabe selbst** wirkt wie jede echte Buchung auf ihr Konto.

## 4. Sparziele als optionale Erweiterung

Ein Sparziel ist kein Ausgabenbudget: `targetCents` ist die Zielsumme, monatliche Zielzuweisungen erhöhen den virtuellen Zielstand. `Zielstand = Σ assignedCents`, `Fehlbetrag = max(0, targetCents − Zielstand)`. Bei gewünschter Entnahme braucht es eine explizite, eigene signed Zielbewegung mit Grund/Datum oder eine Reduktion der ursprünglichen Zuweisung; für die erste Ausbaustufe genügt Zuweisung und Korrektur. Zielstand ist kein Kontosaldo, keine automatische Überweisung und keine zusätzliche Einnahme. Wenn eine globale Finanzierungsbasis eingeführt wird, müssen Ziel- und Budgetzuweisungen dieselbe freie Basis beanspruchen, damit ein Cent nicht zweimal reserviert wird. Ein Zieldatum dient nur der Planung; eine monatliche Sollrate wäre eine separat abgeleitete Anzeige und muss Rundungsreste deterministisch auf Monate verteilen.

## 5. Schnittstellen und sichere Migration – Vorschlag

1. **Leseschicht:** Neue reine Rechenfunktionen erhalten `categories`, `transactions`, Budgetdefinitionen und Monatspläne als Eingabe. Sie verändern keine Bestandsdaten. Die Monatsübersicht/Statistik bleibt unabhängig, bis eine Budgetansicht ausdrücklich angebunden wird.
2. **Persistenz:** Neue IndexedDB-Stores und Indizes additiv mit nächster DB-Version anlegen. Bestehende Stores `accounts`, `categories`, `transactions`, `transfers`, `recurring`, `settings` und ihre Keys unverändert lassen. Keine Budgetrecords beim Upgrade künstlich erzeugen. Altdaten ergeben leere Budgetlisten und bisheriges Verhalten.
3. **Backup/Sync:** `DB.exportAll` und `DB.importAll` um neue Felder ergänzen; fehlende Budgetfelder alter Backups als leere Listen lesen. Vor einem vollständigen Import alle neuen Stores kontrolliert sichern/ersetzen und das Format validieren, sonst bleiben alte lokale Budgets fälschlich stehen. Die bestehende Sync-Datei enthält das vollständige Backup; ein älterer Client würde Budgetfelder beim nächsten Export verlieren. Vor Freigabe Geräte auf kompatible App-Version bringen oder Im-/Export bei unbekannter neuer Schemaversion ausdrücklich sperren. Konfliktauflösung und lokales Backup vor Migration prüfen.
4. **Schreibwege:** Jede Budgetänderung muss den bestehenden Sync-Änderungsweg auslösen. Buchungsänderungen brauchen lediglich Neuberechnung der abgeleiteten Werte; keine persistierten Summen. Budgetzuordnungen und Erstattungslinks beim Import auf Existenz, Eindeutigkeit, Datum und Cent-Werte prüfen. Verwaiste Verweise sichtbar markieren statt unbemerkt löschen.
5. **Konfiguration:** Bereits heute ergänzbare Konten in `CONFIG.accounts.list` bleiben unberührt. Für Budgets zunächst UI-Datensätze vorsehen; etwaige spätere Konfigurationsvorgaben nur idempotent ergänzen und niemals bestehende Nutzerpläne überschreiben.

Vor einer Umsetzung fachlich festlegen: Startmonat und Änderungsregel für Kategoriezuordnungen; Übertragsmodus (`none` als sicherer Standard); ob Rückerstattungen und Sparziele in der ersten Ausbaustufe enthalten sind; ob eine Finanzierungsbasis benötigt wird. Die bestehende Kontenliste ist dafür keine Migrationsaufgabe.

## 6. Prüfkriterien für die spätere Implementierung

- Ein Cent bleibt überall ein Integer; Einträge mit ungültigem Betrag/Datum werden abgewiesen, und Summen laufen nicht über `Number.MAX_SAFE_INTEGER`.
- Eine Buchung zählt in genau einem Buchungsmonat und höchstens einem Budget; Transfer und unmaterialisierte Wiederholungsregel zählen in keinem Budget.
- In jedem Monat gilt exakt `Rest = Zuweisung + Übertrag − IstNetto`; Anzeige eines negativen Rests ist zulässig.
- Rückdatierung, Typ-/Kategorie-/Datumsänderung, Löschung und Erstattungsänderung berechnen betroffene Monate und deren Übertragskette erneut.
- Budgetänderungen schreiben niemals selbst Buchungen, Transfers, Anfangsbestände oder bestehende Konten/Kategorien.
- Upgrade und Import alter Backups erhalten alle bisherigen Bestandsdaten; Sync mit einer alten App-Version darf Budgetdaten nicht stillschweigend entfernen.

**Dokumentprüfung:** Die Beispielzahlen und Gleichungen sind intern auf Cent-Ebene nachgerechnet. Dies ist ein Planungsdokument; App-Builds, Produkttests und externe Quellen wurden für diese reine Analyse nicht benötigt.
