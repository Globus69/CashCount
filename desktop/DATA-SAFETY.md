# Desktop-Datenhaltung und Backup

Der Desktop-Core verwendet ausschließlich die IndexedDB **`cashcount-budget-desktop-v1`**. Er öffnet, ändert und migriert die bisherige mobile Datenbank `cashcount` nie. `createDesktopRepository()` nutzt standardmäßig den Browseradapter; Tests und andere Hosts können `createMemoryStorageAdapter()` injizieren. Es gibt keinen automatischen Zugriff auf Browserprofile, Finanzdateien oder Remote-Repositories.

## Datenvertrag und atomare Schreibvorgänge

Gespeichert wird der vollständige, durch `normalizeDesktopData()` geprüfte Root aus [CONTRACT.md](CONTRACT.md) als **ein** Datensatz im Store `root` unter dem Schlüssel `desktop`. Ledger, Monatspläne, Vorlagen, Überträge, Planereignisse und Abgleiche, Ziele, Umschläge und Erstattungen werden gemeinsam ersetzt. Ein Fehler vor oder während der `readwrite`-Transaktion lässt den bisherigen Root bestehen. Die lokale Revision steigt nur bei erfolgreichem Ersetzen; `expectedRevision` verhindert das Überschreiben einer zwischenzeitlichen lokalen Änderung. Centbeträge und Referenzen prüft das Modell vor Schreibbeginn. Das gilt auch für von außen injizierte Adapter, sofern sie den dokumentierten atomaren `transact`-Vertrag einhalten.

## Bewusster Import und vollständiges Backup

`importLegacyBackup()` verarbeitet **nur ausdrücklich übergebene** JSON-Daten eines CashCount-v2-Backups (`meta.app = "CashCount"`, `meta.version = 2`). Alle Ledger-IDs, Konten, Anfangsbestände, Buchungen, Transfers und Regeln werden unverändert übernommen. Vor der Speicherung validiert das Modell sämtliche Beziehungen. Budgetbereiche beginnen leer; das alte Format enthält keine Budgetdaten. v1 oder unbekannte Versionen werden abgelehnt. Alte v1-Ledger ohne Kontoreferenzen dürfen nicht durch geratenes Mapping importiert werden.

`exportDesktopBackup()` liefert `CashCountDesktop` Version 1 mit dem ganzen Desktop-Root. `importDesktopBackup()` prüft Version und Root vollständig, bevor er ihn atomar ersetzt. Es gibt keinen Teilimport. Die Exportdaten enthalten keine Schlüssel, deren Namen auf Zugangsdaten hinweisen (`token`, `password`, `secret`, `credential`, `apiKey`, `authorization`, `privateKey`); solche Felder werden auch bei Übernahme entfernt. Ein Export ist eine private Finanzdatei und muss entsprechend lokal geschützt werden.

## Sync-Grenze

`prepareSyncEnvelope()` und `parseSyncEnvelope()` sind **nur** Format- und Konfliktvorbereitung, kein Netzwerksync. Der Envelope hat einen eigenen App-Kennzeichner und Version 1; unbekannte Versionen werden abgewiesen. Vor dem Erstellen einer neuen Revision muss die zuletzt beobachtete Remote-Revision passen. Ein späterer Netzaufrufer muss zusätzlich den Remote-ETag beziehungsweise eine vergleichbare serverseitige Bedingung per `If-Match` verwenden und 409/412 als Konflikt behandeln. Ohne diese serverseitige Bedingung wäre ein gleichzeitiger Upload nicht konfliktfest. Die alte mobile Sync-Datei darf ein Desktop-Envelope nie als alten Vollsnapshot behandeln oder überschreiben; es wird hier kein bestehender Sync-Endpunkt verändert.

## Prüfung

`node --test desktop/tests/persistence.test.mjs` verwendet nur künstliche Daten und einen Memory-Adapter. Es prüft Rundlauf aller Stores und IDs, fehlerhaften Import ohne Teilwiederherstellung, Transaktionsabbruch, alte Versionen und Referenzen, Geheimfeldausschluss sowie Sync-Version und Revisionskonflikt. Ein Browser-IndexedDB-Lauf und eine echte Zwei-Geräte-Synchronisation sind noch Integrationsaufgaben für die spätere Desktop-Oberfläche.

## Mac-Host: Vorgängerversionen und Quarantäne

Der native Speicher (`desktop/native/Storage.swift`, Datei `desktop-state.json` im Datenordner) schützt vor Verlust durch eigene Fehler und beschädigte Dateien:

- **Vorgängerversionen:** Vor jedem `save()` und `replaceState()` wird der bisherige, gültige Bestand nach `backups/state-<UTC-Zeitstempel>.json` kopiert (Ordner 0700, Dateien 0600). Bei `save()` höchstens alle 10 Minuten eine neue Generation, bei `replaceState()` (Import) immer. Es bleiben höchstens 20 Generationen; die ältesten werden gelöscht, und zwar nur in `backups/` und nur Dateien nach diesem Namensmuster. Ein Fehler beim Anlegen einer Generation verhindert das Speichern nicht. Zusätzlich bleibt `before-import.json` beim Import bestehen.
- **Quarantäne:** Lässt sich `desktop-state.json` beim Laden nicht lesen oder prüfen, wird sie nach `corrupt-<Zeit>.json` verschoben (nie gelöscht). Die Oberfläche zeigt eine Meldung mit Hinweis auf `backups/`; danach ist der Bestand leer, und Import (`replaceState`) und Speichern funktionieren wieder. Auch `replaceState` stellt eine kaputte Datei selbst unter Quarantäne, statt daran zu scheitern. Eine Generation lässt sich von Hand zurückkopieren (als `desktop-state.json`, Rechte 0600), wenn die App nicht läuft.
- **Atomares Schreiben:** Temp-Datei, `F_FULLFSYNC` (Fallback `fsync`), `rename`. Ein Fehler beim Verzeichnis-Sync nach dem `rename` wird nicht als Speicherfehler gemeldet, weil die Datei dann bereits ersetzt ist. Beim Start werden verwaiste `.<UUID>.tmp`-Dateien im Datenordner und in `backups/` entfernt, wenn sie älter als 1 Stunde sind.
