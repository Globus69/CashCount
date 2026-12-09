# Unabhängige Sync-Kompatibilitätsabnahme

**Stand: 09.12.2026.** Ausschließlich synthetische Ledger-, Budget- und Checkpoint-Daten; Fake-Transport und isolierter temporärer NativeStore. Keine persönlichen Daten, Token, App-GUI oder Live-Repository.

## Ergebnis

**Leerer Erstsync: abgenommen.** Der zuvor beobachtete kritische Defekt ist im aktuellen Core behoben: Nach `inspect(leerer Desktop, vorhandenes mobiles Ledger-v2)` liefert ein bestätigter `push` exakt `status: 'invalid'` mit `error.code: 'SYNC_EMPTY_LEDGER'`. Es erfolgt kein Ledger- oder Budget-Write; SHA und Remote-Bytes bleiben unverändert. Erst `pull` übernimmt die vorhandenen Konten, IDs, Referenzen und Buchungen. Nachweis: `desktop/tests/acceptance/sync-compatibility.test.mjs`, Test 1, am 09.12.2026 mit sechs von sechs bestandenen Tests.

**Nativer Restart-Checkpoint: noch offen.** Der separate Akzeptanztest `desktop/tests/acceptance/native-checkpoint.test.mjs` benutzt den echten `createSyncClient`, erzeugt nach einem simulierten Budget-Write-Ausfall `pendingBudget: true` und übergibt denselben Core-Root und Checkpoint an den echten `NativeStore`-Save/Load-Pfad. Stand dieses Laufs: Swift kompiliert; `NativeStore.saveSyncState` weist den Checkpoint mit `NativeError.invalid("Ungültiger Sync-Checkpoint")` zurück. Die von T8 betreute native Store-Implementierung prüft inzwischen das boolesche Pending-Feld, lässt aber das vom Core gelieferte Pflichtfeld `version: 1` noch nicht in ihrer Feldliste zu. Damit ist der Retry nach echtem App-Neustart noch nicht abgenommen. Der Test verlangt nach Save/Load einen tatsächlichen JSON-Boolean `true`, Repository-Isolation und einen erfolgreichen Core-Retry ohne zweiten Ledger-Write.

## Geprüfte Szenarien

| Szenario | Befund |
| --- | --- |
| Leerer erster Mac-Stand, vorhandenes mobiles v2 ohne Budgetdatei | Inspect und Pull erhalten exakte Ledger-IDs, Standardkonto, `both`-Kategorie und historische `recurringId`; bestätigter leerer Push wird vor jedem Write mit `invalid/SYNC_EMPTY_LEDGER` abgelehnt. |
| Bestehendes Desktop-Budget, danach mobile Buchung | Budget, Planabgleich und Ledger-Referenzen bleiben erhalten. `ledgerAdvancedSinceBudget` wird erkannt. Budgetdatei bleibt beim simulierten mobilen Export bytegleich. |
| Beide Seiten geändert, Abbruch, danach Remote bewegt | Konflikt; lokaler Byte-Digest, Checkpoint, Remote-Bytes und SHAs bleiben unverändert. Veraltete `useRemote`- und `useLocal`-Auswahl erzeugen keinen Write. |
| Ledger-Write erfolgreich, Budget-Write fehlgeschlagen | Core liefert `partial` mit `pendingBudget: true`; JSON-Rundlauf und neuer Core-Client können nur die Budgetdatei nachschreiben. Der zusätzliche NativeStore-Rundlauf ist noch offen. |
| Freiwilliges Zusatzkonto | Stabile neue ID; beide Originalkonten samt Startwerten, Standardkonto und Buchungs-/Transferreferenzen bleiben unverändert; erneute Konfiguration ist idempotent. |
| Unbekannte Budgetversion | Inspect/Pull `invalid`, kein Write und keine lokale Übernahme. |

Der Fake-Transport erzwingt `expectedSha` bei jedem Write. Die synthetische mobile Datei enthält genau `meta`, `settings`, `accounts`, `categories`, `transactions`, `transfers` und `recurring`; Desktop-Budgetfelder stehen ausschließlich in `cashcount-budget-desktop.json`. Der mobile Writer wurde über sein unverändertes Dateiziel im Quellcode und einen simulierten Export geprüft; eine laufende iPhone-App war nicht beteiligt.

## Prüfgrenze

Die sechs Sync-Kompatibilitätstests bestehen. Der native Checkpoint-Test ist bis zur Store-Anpassung rot. Kein Live-GitHub, keine native GUI und kein Zwei-Geräte-Lauf wurden ausgeführt.
