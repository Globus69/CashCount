# Partielle Sync-Recovery: unabhängige Regression

**Stand: 09.12.2026.** Die Prüfung verwendet ausschließlich synthetische Desktop-Daten und einen In-Memory-Transport. Ausgeführt wurde `node --test desktop/tests/acceptance/sync-recovery.test.mjs desktop/tests/sync.test.mjs desktop/tests/acceptance/sync-compatibility.test.mjs`: **28 bestanden, 0 fehlgeschlagen**. Der neue Recovery-Test allein: **5 bestanden, 0 fehlgeschlagen**.

## Prüffall

Zunächst werden ein altes Ledger und eine dazu passende Budgetdatei geschrieben. Danach ersetzt ein lokaler Snapshot sämtliche Konto-, Kategorie-, Buchungs- und Transfer-IDs durch neue IDs. Der erste Remote-Write des neuen Ledgers gelingt; der Budget-Write scheitert synthetisch mit `GITHUB_NETWORK`. Die alte Budgetdatei bleibt bytegleich und verweist noch auf die alten IDs. Altes Ledger plus altes Budget und neuer lokaler Root sind jeweils formal gültig; die vorübergehend gemischte Remote-Wurzel ist es nicht.

Der Test weist die veralteten Referenzen **einzeln und mit Feldpfad** nach: `budget.months[].categoryLimits[].categoryId`, `goals[].categoryId`, `plans.events[].accountId`, `.categoryId`, `.fromAccountId`, `.toAccountId`, `plans.links[].eventId`, `.transactionId`, `.transferId`, `envelopes.buckets[].categoryIds[]` und `refunds[].expenseTransactionId`. Damit kann ein Fehler in einem Bereich keinen anderen Bereich verdecken.

Der zurückgegebene `partial`-Checkpoint enthält `pendingBudget:true`, die SHA des neuen Ledgers sowie SHA und Revision der alten Budgetdatei. Nach JSON-Serialisierung und Erstellung eines neuen Sync-Clients meldet `inspect` mit genau diesem Checkpoint `ready`; `push` schreibt ausschließlich die Budgetdatei mit der alten Budget-SHA als CAS-Basis. Anschließend stimmen Budget-`ledgerSha` und aktuelle Ledger-SHA überein, `pendingBudget` ist entfernt und `pull` liefert den neuen Root. Es findet kein zweiter Ledger-Write statt.

Ohne Pending-Merkmal ergeben `inspect` und `push` für die gemischte Remote-Wurzel `invalid` ohne Write. Ein veränderter lokaler Ledger-Hash sowie eine zwischenzeitlich fremd veränderte Ledger- **oder** Budget-SHA ergeben `conflict` ohne Write. Der Fake-Transport prüft `expectedSha` bei jedem Write.

## Grenze

Die Prüfung belegt den Core-Pfad mit Fake-Transport und serialisiertem Checkpoint. Sie führt keine echte GitHub-Operation, keinen nativen Host, keine App-GUI und keinen Geräteabgleich aus. Ein Checkpoint ist laut Vertrag ein privater lokaler Sync-Zustand; seine Herkunft wird hier durch den vorherigen `partial`-Rückgabewert belegt, nicht durch kryptografische Authentisierung beliebiger von außen gelieferter Checkpoint-Objekte.
