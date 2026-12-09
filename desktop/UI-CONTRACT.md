# CashCount Native-UI-Vertrag

Die macOS-App lädt `index.html` in WebKit. `main.mjs` besitzt Navigation, Zustand, Persistenz und alle Datenänderungen. Jedes Screenmodul unter `ui/` exportiert `mount(container, ctx)` und darf optional eine Cleanup-Funktion zurückgeben. Screens rendern ausschließlich in `container`; beim Wechsel ruft die Shell Cleanup auf. Screens importieren fachliche Core-Funktionen selbst, speichern aber nie selbst.

```js
ctx = {
  getData: () => canonicalSnapshot,
  updateData: async (next, options = {}) => savedCanonicalSnapshot,
  today: () => 'YYYY-MM-DD',
  notify: (message, kind = 'info') => void,
  nativeRequest: async (operation, payload = {}) => JSON,
  subscribe: (listener) => unsubscribe
}
```

`getData()` gibt eine tiefe Kopie. Ein Screen verändert diese Kopie und übergibt den **gesamten** Root an `updateData`. Die Shell normalisiert den Root mit `normalizeDesktopData`. Gewöhnliche Änderungen nutzen `saveState`; bestätigte Importe mit `{reason:'import',createBackup:true,allowReplace:true}` nutzen `replaceState` mit nativer Vorsicherung. Erst nach `{saved:true}` wird der neue Snapshot veröffentlicht. Bei Fehler bleibt der bisherige Zustand erhalten und das Promise wird verworfen. `subscribe` benachrichtigt nach erfolgreicher Änderung, Import oder Sync; der Screen liest dann erneut `getData()`. Veraltete Kopien werden bei gewöhnlichen Änderungen zurückgewiesen. Geld ist sicherer Cent-Integer, Datumswerte lokale ISO-Kalendertage.

Screen-Dateien und Navigation: `budgets-ui.mjs` (1–4, 8), `goals-ui.mjs` (5), `planning-ui.mjs` (6, 7, 9), `envelopes-ui.mjs` (10), `refunds-ui.mjs` (11), `settings-ui.mjs` (Konten, Backup, Sync). Jeder Screen bietet eigene Formularvalidierung, verständliche Leerzustände und Fehlermeldungen, große Beschriftungen und Tastaturbedienung. DOM-Aufbau mit `createElement`/`textContent`, kein `innerHTML` mit Nutzdaten und keine Inline-Handler. Screens dürfen beim Rendern keine Datenänderung auslösen.

`ctx.nativeRequest` reicht Operationen an `window.cashCountNative.request` weiter. Die Host-Operationen stehen in [native/BRIDGE.md](native/BRIDGE.md). Es gibt keinen Browser-Datenbank-Fallback: Ohne native Bridge zeigt die Shell einen nichtladbaren Zustand. `loadState === null` bedeutet wirklich leerer Desktop-Speicher; die Shell erzeugt dann `createEmptyDesktopData()` ohne erfundene Bestandskonten. Beim Start lädt sie `loadAccountConfig(null)`, ergänzt ausschließlich explizit konfigurierte fehlende Konten idempotent und speichert nur dann. Ohne Konten und Kategorien führt die Startansicht zu Backup-Import oder privatem Sync. Importdaten werden vor `replaceState` vollständig normalisiert.

Für Sync bietet der Shell-Context zusätzlich `getSyncStatus(): Promise<string>` und `syncNow(): Promise<{status:'synced',message:string}>`. Beide nutzen `createSyncClient` aus `core/sync.mjs` über die native `github`-Bridge. `syncNow` zeigt bei lokalen Änderungen oder Konflikt eine ausdrückliche Auswahl in der Shell; bei Remote-Änderungen ohne lokale Änderungen und beim ersten Start mit leerem Root übernimmt es nach vollständiger Prüfung und atomarem lokalen Speichern. Einen leeren Root veröffentlicht es nie. Es meldet `partial`, `conflict` und Fehler nie als Erfolg. Die nativen Operationen `loadSyncState(null)` und `saveSyncState({state})` halten den Core-Checkpoint in einer **separaten** privaten Datei. `state` enthält `ledgerSha`, `budgetSha`, `ledgerHash`, `budgetHash`, `budgetRevision` und bei Teilabschluss `pendingBudget:true`, ohne das Core-Feld `version`; `loadSyncState` liefert diesen Checkpoint oder `null`. Die Shell fügt `version:1` für den Core hinzu. `budgetHash` bleibt ein echter Hash; ein ausstehender Budget-Upload wird mit dem nativen booleschen Wert fortgesetzt. Der Host ordnet die Datei dem konfigurierten Repository zu. Bei fehlendem Checkpoint wird vor einem Push neu inspiziert. Authentifizierung bleibt im nativen Host; Token und Sync-Metadaten gehören nie in den Desktop-Root oder in `updateData`. Die mobile Ledger-v2-Datei bleibt im alten Format, Budgetdaten liegen in einer separaten Datei.
