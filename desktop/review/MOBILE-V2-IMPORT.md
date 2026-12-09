# Mobile-v2-Altbestand: Importabnahme

**Stand: 09.12.2026.** Ausschließlich künstliche Daten; keine Profile, Keychain, Tokens, echten Finanzdaten, App-GUI, mobilen Stores oder Remote-Repositories benutzt. Test: [`desktop/tests/acceptance/mobile-v2.test.mjs`](../tests/acceptance/mobile-v2.test.mjs). Die Testdatei ruft die echten `parseLegacyBackup`- und `createSyncClient.inspect/pull`-Pfade auf; der Sync-Transport ist nur ein lesender In-Memory-Ersatz.

## Herleitung des legitimen v2-Falls

`src/js/db.js` exportiert in `exportAll()` die sechs Stores `settings`, `accounts`, `categories`, `transactions`, `transfers`, `recurring` mit `meta.app: CashCount`, `meta.version: 2` **ohne Umformung der einzelnen Datensätze**. `ensureSeed()` ergänzt bei der v1→v2-Migration Konten und `settings.defaultAccountId`, schreibt alte Transaktionen aber nicht um. `src/js/app.js` rechnet deren fehlendes `accountId` in `txAccountId()` über das Default-Konto. Ein nach der Migration exportiertes **gültiges v2-Backup kann deshalb ältere Buchungen ohne `accountId` enthalten**. Die synthetische Fixture bildet genau diesen Zustand ab.

Weitere im Test verwendete mobile Formen: `both`-Elternkategorie mit Ausgabe und Einnahme im Blatt, archivierte Eltern-/historische Blattkategorie, `income`-Elternkategorie mit `income`- und `both`-Blatt, historische `recurringId` nach gelöschter Regel, aktive Monatsregel, Transfer, Unicode-Felder, Negativ-Anfangsbestand und harmlose zusätzliche Ledger-Metadaten. IDs, Namen, Reihenfolge, Archivstatus, Referenzen, Originalbeträge und Salden werden byte-/wertgenau geprüft. Die explizite Auflösung darf **nur** die fehlende Buchungs-Konto-ID durch die bereits gespeicherte, auf ein vorhandenes Konto zeigende `settings.defaultAccountId` ergänzen. Fehlt diese oder zeigt sie ins Leere, muss der Import ohne Kontonamen-/Reihenfolge-Raten blockieren.

## Ergebnis

Aufruf: `node --test desktop/tests/acceptance/mobile-v2.test.mjs desktop/tests/persistence.test.mjs desktop/tests/sync.test.mjs` → **25 bestanden, 3 fehlgeschlagen** (28 Tests). Die fünf neuen Fälle allein: **2 bestanden, 3 fehlgeschlagen**. Die übrigen 23 bestehenden Tests bestanden im gemeinsamen Lauf.

| Fall | Befund | Zuständigkeit |
| --- | --- | --- |
| Legitim exportierte ältere Buchung ohne `accountId`, gültige Default-ID | `parseLegacyBackup` wirft `ModelValidationError` bei `ledger.transactions[0].accountId`; vollständiger Bestand wird nicht importiert. | **T7 Import:** vor Core-Normalisierung nur diese fehlende ID explizit aus gültigen Settings ergänzen. **T1 Modell:** strikte Core-Referenzprüfung beibehalten; Konvertierungsvertrag abstimmen. |
| Derselbe Bestand über Sync | `inspect` liefert `invalid` statt `ready`; `pull` ist damit nicht erreichbar. Kein Write. | **T7 Sync-Import:** identische verlustfreie Konvertierung vor Normalisierung im Ledger-Lesepfad; mobiles Datei-JSON nicht ändern. |
| Fehlende oder ungültige gespeicherte Default-ID | Backup blockiert; Sync meldet `invalid`; kein Write. | Bestanden; nach Konvertierungsfix weiterhin zwingend. |
| Harmlose zusätzliche Ledger-Felder und Unicode | Backup und Sync übernehmen IDs, Felder, Beträge, Kategorien und Salden; kein Write. | Bestanden. |
| Synthetisches `privateKey`-Feld an einem sonst gültigen Konto | Backup filtert das Feld gezielt und übernimmt den Rest. Sync verwirft den **ganzen** Bestand als `invalid`, obwohl gezieltes Filtern möglich ist; kein Write. | **T7 Sync-Import:** Geheimfeld sicher ausfiltern, übrigen gültigen Ledger-Bestand übernehmen. Niemals Geheimfeld in Sync-Schreibdaten oder Fehlertext spiegeln. |

Das synthetische Salden-Orakel ergibt nach den Originalbuchungen und dem Transfer `bar-id: −13.134` Cent und `bank-id: 50.727` Cent. Die harmlose-Metadaten-Variante mit expliziter Konto-ID bestätigt die Salden und den negativen Startwert bereits in beiden Importwegen; der eigentliche Altbuchungsfall erreicht diese Prüfung wegen der Ablehnung noch nicht. Die Testdatei bleibt für die drei offenen Importfehler bewusst rot.

## Abnahme nach T7-Korrektur

Alle fünf neuen Fälle müssen bestehen; besonders wichtig sind der unveränderte mobile v2-Quelltext, erhaltene Konto-IDs/Namen/Anfangsbestände, die ausschließlich explizite Default-Auflösung der Altbuchung, identische Vorher-/Nachher-Salden, historische Kategorie- und Regelreferenzen sowie `invalid` ohne Write bei defekter Default-ID. Keine Änderung an `src/**`, mobilem Schema oder Cacheversion ist dafür nötig. Diese Prüfung umfasst keine echte iPhone-App, kein GUI und keinen Live-Sync.
