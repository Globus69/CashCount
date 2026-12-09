# Unveränderlicher Release-Freeze

**Stand: 09.12.2026 · Technischer Freeze erstellt: [20261209-complete](../build/releases/20261209-complete/SHA256-MANIFEST.json).** Dieser Ablauf beginnt erst, wenn alle Quellautoren fertig sind, T8 den regulären Headless-Build freigegeben hat und keine parallelen Änderungen mehr laufen. Er startet weder einen App-Build noch die GUI, greift nicht auf Profile, Keychain, Token oder Finanzdaten zu und schreibt nur unter `desktop/build/releases/`.

## Eingang und Aufruf

1. `desktop/scripts/verify-release.sh` vollständig ausführen. Erforderlich ist `status: PASS`, `mode: full`, neun Checks mit Exitcode null, konsistente Node-/Native-Ergebnisse mit Host-, GitHub- und Journal-Abschlussmarker, unveränderte mobile Baseline und identische `sources-before.json`/`sources-after.json`. `--prepare` reicht nicht.
2. `desktop/scripts/build-mac.sh` **ohne** `--compile-stub` nach T8-Freigabe ausführen. Eingang ist `desktop/build/CashCount Budget.app`.
3. Mit dem Pfad zum grünen Bericht einfrieren:

```sh
desktop/scripts/freeze-release.sh --report desktop/build/verify/run.XXXXXXXX/report.json
```

Optional kann `--release-id` einen eindeutigen Ablagenamen setzen. Der Standard ist `UTC-Zeit-Quellhash`. Ein bereits vorhandener Zielordner wird immer abgelehnt. Der neue Ordner `desktop/build/releases/RELEASE-ID/` enthält eine Kopie der App, ein App-ZIP, ein aus demselben Quellsnapshot erzeugtes iOS/PWA-ZIP, den T2-Bericht, den verifizierten Quell-Snapshot und `SHA256-MANIFEST.json` mit SHA-256 und Größe jeder gelieferten Datei. Die Ablage ist durch `desktop/build/.gitignore` ignoriert. Der Helfer ändert weder den Eingangs-Build noch andere Releases.

Das separate Quellarchiv wird nach demselben Quell-Freeze mit `desktop/scripts/package-source.sh` erzeugt und anhand seines eigenen JSON-Hashberichts geprüft. Es ist kein Eingang dieses App-Freeze-Helfers.

## Prüfgrenzen

Vor dem Kopieren prüft der Helfer den aktuellen Desktop-Quellstand gegen den stabilen T2-Snapshot, `Info.plist`, Bundle-Kennung, Mach-O-Executable, Ausführbarkeit und strenge Codesign-Verifikation. `index.html`, `ui/`, `core/`, `config.mjs` und das Icon müssen bytegleich zu den Quellen im Bundle liegen. Alle relativen `.mjs`-Imports und lokalen HTML-Ressourcen müssen im Bundle auflösbar sein. Das Hauptmodul muss aus `index.html` geladen werden. Native Swift-Dateien, Buildskript und Icon dürfen nicht neuer als das Executable sein. Während Kopie und ZIP-Erzeugung werden Quellen und Bundle erneut abgeglichen; bei Änderung bleibt kein fertiger Release-Ordner zurück.

**Grenze des Nachweises:** Der aktuelle Build bettet keinen Hash seiner Swift-Quellen in das Executable ein. Codesign belegt die Integrität des vorhandenen Bundles, der Zeitvergleich entdeckt normale nachträgliche Quelländerungen; eine absichtlich rückdatierte Swift-Änderung lässt sich damit nicht kryptografisch nachweisen. Der reguläre Build muss deshalb direkt nach dem grünen Volltest im eingefrorenen Quellenfenster erfolgen. Der aktuelle technische Freeze ist im [Projektfortschritt](PROJEKT-FORTSCHRITT.md) verlinkt; persönliche GUI-/Mac-iPhone-Sync-Freigabe bleibt offen.

## Synthetische Fixture-Abnahme des Helfers

Die lokale isolierte Prüfung erzeugt einen künstlichen Projektroot in `/tmp`, eine minimal signierte Mach-O-Test-App und einen synthetischen PASS-Bericht samt Quell-Snapshots. Sie prüft: erfolgreicher Freeze mit ZIP und Hashmanifest, Ablehnung von `PREPARED`, veraltetem Quellenbericht, veränderter Bundle-Ressource und jüngerem Swift-Input sowie Ablehnung einer vorhandenen Release-ID. Sie liest keine echten Profile und öffnet keine GUI. Diese Fixture belegt die Gates des Helfers, nicht den finalen App-Build oder die fachliche Gesamtfreigabe.
