# CashCount · belegter Projektfortschritt

**Stand: 09.12.2026.** [Projektaufgaben](../../AUFGABEN.md) zeigt den kompakten Stand für die Terminal-Zentrale. Die Auswahlgrundlage ist [12-ENTSCHEIDUNG](../../docs/budget-planung-2026-12-09/12-ENTSCHEIDUNG.md); der spätere persönliche Beschluss umfasst F01–F11 und eine native Mac-App mit iPhone-Sync. Der ursprüngliche Paket-A-Vorschlag in der Entscheidungsvorlage ist keine Umfangsgrenze mehr.

## Herkunft der Statusaussagen

- **Implementiert:** Vorhandene `desktop/core/*.mjs`-Funktionen und die zugeordneten `desktop/ui/*-ui.mjs`-Screens nach [UI-Vertrag](../UI-CONTRACT.md). F01–F04/F08 liegen in `budgets`, F05 in `goals`, F06/F07/F09 in `planning`/`forecast`, F10 in `envelopes`, F11 in `refunds`. Ein Häkchen in der Aufgabenliste bezeichnet nur belegte Modul- und UI-Implementierung.
- **Automatisch geprüft:** Am 09.12.2026 lief `node --test desktop/tests/{budgets,budgets-ui,goals,goals-ui,forecast,planning-ui,envelopes,envelopes-ui,refunds,refunds-ui,model,accounts}.test.mjs desktop/tests/integration/{budget-refund-forecast,model-accounts,persistence-history}.test.mjs desktop/tests/acceptance/financial-invariants.test.mjs`: **118 bestanden, 0 fehlgeschlagen**. Ein zweiter Lauf mit `node --test desktop/tests/{persistence,sync,settings-ui}.test.mjs desktop/tests/acceptance/{mobile-v2,sync-compatibility,sync-recovery}.test.mjs`: **55 bestanden, 0 fehlgeschlagen**. Alle Fixtures sind synthetisch; diese Auswahl ist kein vollständiger App-Test.
- **In Arbeit:** F05-Ziel-/Zweckintegration und F10-Deckungsintegration bleiben bis zum Abschluss der laufenden T4-Arbeit offen, obwohl ihre Einzelmodule und UI-Tests im ersten Lauf bestanden. Bei Änderungen der anderen Autoren ist der Stand erneut zu prüfen.
- **Gesamtabnahme offen:** [IMPLEMENTATION-STATUS](../IMPLEMENTATION-STATUS.md) dokumentiert einen früheren Gesamtlauf mit 185/188 bestandenen Tests und drei Fehlern. Das ist ein historischer Befund, kein Ergebnis dieses Durchlaufs. Vollsuite, Swift-Headless-Tests, regulärer App-Build und persönliche Mac/iPhone-Prüfung stehen in der [Release-Checkliste](RELEASE-CHECKLIST.md).

## Daten- und Sync-Grenze

Bestehende Konten mit IDs, Namen, Startwerten und Referenzen sowie das mobile Ledger-v2-JSON sind eingefrorene Bestandsdaten. Die Desktop-App speichert Budget und Sync-Checkpoint getrennt von der mobilen PWA. Privater Sync verwendet weiterhin `cashcount-data.json` im Ledger-v2-Format und zusätzlich `cashcount-budget-desktop.json` nach [SYNC.md](../SYNC.md). Eine freiwillige spätere Desktop-Kontoergänzung benötigt eindeutige ID, Name und sicheren Cent-Startwert; sie darf Originalkonten nicht verändern. Teil-Uploads und Konflikte verlangen sichtbare Entscheidung und überprüfbaren Retry. Die genannten Tests belegen synthetische Core-Fälle, keine echte iPhone-Synchronisierung.

**Prüfgrenze dieses Dokumentationsauftrags:** Keine App-GUI, kein Live-Deployment, kein App-Build, keine echten Profile, Schlüssel oder Finanzdaten; keine Änderung an `src/**`, produktiver Konfiguration oder Git-Historie.
