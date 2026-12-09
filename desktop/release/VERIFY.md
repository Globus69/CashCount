# Reproduzierbarer Headless-Prüflauf

**Stand 09.12.2026.** Der aktuelle Vollnachweis steht im [Projektfortschritt](PROJEKT-FORTSCHRITT.md). Solange T1–T9 schreiben, ist nur `--prepare` vorgesehen. Ein Lauf während Quelländerungen meldet `SNAPSHOT_CHANGED` und ist kein Freigabenachweis. Weder App-GUI noch echte Profile, Keychain, Finanzdaten, Token, `.env`, mobile Stores oder Remote-Repositories sind Teil der Prüfung.

## Reihenfolge

1. **Code-Freeze:** Alle Quellautoren melden Abschluss. T8 beendet Host-Arbeit; T7 beendet `GitHubTransport.swift` und dessen Tests. Keine parallelen Änderungen während der folgenden Prüfung.
2. **Tests:** Im Projektroot `desktop/scripts/verify-release.sh` ausführen. Der Helfer erfasst SHA-256 aller relevanten `desktop/`-Quelldateien vor und nach dem Lauf, prüft die iOS-Quellen gegen Git-Commit `16cdb72` und das exakte Manifest `release/mobile-sources.json` für die ausdrücklich beauftragten Änderungen, prüft relative `.mjs`-Imports und lokale HTML-Ressourcen, führt `node --check` sowie Shellsyntax aus, dann `node --test --test-reporter=tap` über alle Unit-, Integrations- und Acceptance-Dateien sowie `desktop/native/test-headless.sh` einschließlich GitHub-Transport-Mocks und Journal-Storage-Suite. Der TAP-Reporter wird im Helfer gesetzt; `NODE_OPTIONS` oder globale Node-Konfiguration sind für den einfachen Aufruf nicht nötig. Node- und Native-Exitcodes und Testzahlen stehen in `report.json`; ein bloßer grüner Tail-Auszug genügt nicht. Bei rotem Fall Quellautor zuordnen, korrigieren lassen und den vollständigen Lauf wiederholen.
3. **Native Build:** Nach grünem Testlauf und T8-Freigabe `desktop/scripts/build-mac.sh` ohne `--compile-stub` ausführen. App-Bundle, Ressourcen, Signatur, ZIP und `SHA256SUMS.txt` prüfen. Der Verifikationshelfer selbst kompiliert kein App-Bundle.
4. **Freeze-Quellarchiv:** Bei weiterhin eingefrorenen Quellen `desktop/scripts/package-source.sh` ausführen. Das JSON-Hashmanifest gegen das ZIP und jede enthaltene Quelldatei prüfen; insbesondere keine privaten Daten, Build-Artefakte, Caches oder `.git`. Ein identischer Stand muss ein bytegleiches ZIP ergeben.
5. **Private Artefaktvorschau:** App-ZIP, Quell-ZIP und Prüfbericht privat und tatsächlich öffnbar bereitstellen. Originale im Projekt behalten; keine öffentliche Freigabe aus der Linkanforderung ableiten.
6. **Persönliches Gate:** Stefan prüft die GUI nach `desktop/SELBSTTEST.md` und den Sync mit eigenen Sicherungen auf Mac und iPhone. Erst danach Release-Freigabe entscheiden. Headless-Erfolg ersetzt weder GUI- noch Zwei-Geräte-Prüfung.

## Aufruf und Ergebnis

```sh
desktop/scripts/verify-release.sh --prepare  # nur statische Vorbereitung während Autoren arbeiten
desktop/scripts/verify-release.sh            # erst nach Code-Freeze
```

Jeder Aufruf erzeugt ausschließlich unter dem ignorierten `desktop/build/verify/run.XXXXXXXX/` eine neue Ablage. Für Native-Tests kopiert er die Swift-Quellen in eine dortige synthetische Fixture; auch Kompilate und Modulcache bleiben dort. `report.json` enthält `status`, einzelne Fehlercodes und Exitcodes sowie Zahlen zu mobiler Baseline, Node-Tests und nativen Assertionen. Die zugehörigen Logs und Quellhashlisten liegen daneben. `PASS` erfordert **alle** Prüfungen mit Exitcode null, mindestens einen bestandenen Node-Test, konsistente TAP-Zahlen einschließlich übersprungener Tests, mindestens eine native Assertion und alle drei nativen Abschlussmarkierungen (Host, GitHub und Journal). `PREPARED` gilt nur für `--prepare`; Node und Native stehen dort mit Code 77 als ausdrücklich **nicht ausgeführt**. `SNAPSHOT_CHANGED` hat Vorrang vor anderen Statuswerten und verbietet die Behauptung eines stabilen Releases. Andere Fehler ergeben `FAIL`. Bei jedem nichtgrünen Status das Log zum jeweiligen Code lesen; der Helfer versteckt keine Testfehler hinter Pipes oder `tail`.

Die mobile Prüfung verwendet Git-Blob-Hashes aus `16cdb72` sowie exakte SHA-256 der acht beauftragten Änderungen/Ergänzungen aus `mobile-sources.json`; unbekannte oder unpassende Änderungen schlagen fehl. Es werden nur Dateinamen und Hashwerte protokolliert, keine Inhalte von `src/`. Der Prüflauf schreibt `src/**` nie. Der aktuelle Entwicklungsauftrag umfasst die im Manifest gebundenen iOS-Änderungen. Die Desktop-Snapshots enthalten nur Quellpfade und SHA-256, nicht die Quelldaten. Keine Git-Schreiboperation, kein Commit und kein Push erfolgt.

## Historischer Vorbereitungsnachweis

Ein erster `--prepare`-Lauf am 09.12.2026 bestätigte die mobile Baseline, Ressourcen und Syntax, meldete wegen einer gleichzeitigen Änderung an `desktop/native/Tests/main.swift` aber korrekt `SNAPSHOT_CHANGED`. Ein späterer Vorbereitungslauf meldete `PREPARED`: mobile Baseline **17/17**, **95** Ressourcenreferenzen ohne fehlendes Ziel, Syntax erfolgreich und **84** Desktop-Quelldateien vor/nach unverändert. Die vollständigen Node-/Native-Suites und der App-Build wurden in diesem Autorenfenster nicht ausgeführt. Finale Zahlen sind erst nach Code-Freeze einzutragen; dieser Zwischenstand ist keine Release-Freigabe.

Nach der expliziten TAP-Reporter-Korrektur bestätigten synthetische Node-26-Fixtures Erfolg, gemischte bestandene/übersprungene Tests sowie die Ablehnung von Fehltest, ausschließlich übersprungenen Tests, Null-Tests und Nicht-TAP-Ausgabe; der tatsächliche Node-Prozesscode blieb jeweils in `node-tests.json` erhalten. Der erneute `--prepare`-Lauf ergab `PREPARED`: mobile Baseline **17/17**, **96** Ressourcenreferenzen ohne fehlendes Ziel, Syntax erfolgreich und **86** Desktop-Quelldateien vor/nach unverändert. Node-/Native-Suites und App-Build bleiben bis zum Code-Freeze offen.
