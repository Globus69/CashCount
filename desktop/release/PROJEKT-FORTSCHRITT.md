# CashCount · belegter Projektfortschritt

**Stand: 09.12.2026, 10:57 EET.** Umfang: F01–F11, native Mac-App und Sync mit dem bestehenden iPhone-Kassenbuch. Die Auswahlgrundlage ist [12-ENTSCHEIDUNG](../../docs/budget-planung-2026-12-09/12-ENTSCHEIDUNG.md); der spätere persönliche Beschluss umfasst alle elf Funktionen. Alle CashCount-Runtime-Autoren haben ihre Arbeiten abgeschlossen. Die technische und persönliche Releasefreigabe steht aus.

## Technischer Stand

- **F01–F11 implementiert und synthetisch geprüft.** F05 zeigt reale Zieldeckung zum angezeigten lokalen Tag und verteilt den Centrest einer Jahresrate in die zwölfte Rate. F06 bietet den ausdrücklich eingegebenen Teilbetrag im Ist-Abgleich; Plan und Ledger bleiben getrennt. Die fachliche Grenze steht in [FINANCIAL-ACCEPTANCE](../review/FINANCIAL-ACCEPTANCE.md).
- **Sync-Korrekturen umgesetzt:** repositorygebundene Mehrfach-Checkpoints (B1), Bindung der Konfliktentscheidung an die angezeigten SHAs (B2), privates Recovery-Journal mit bestätigter SHA, gebundenem Budgetkandidaten, strengem Clear und Intentprüfung (B3). Die synthetische Abnahme und Grenzen stehen in [SYNC-COMPATIBILITY](../review/SYNC-COMPATIBILITY.md) und [SECURITY-DATA-REVIEW](../review/SECURITY-DATA-REVIEW.md).
- **Node grün:** `node --test desktop/tests/acceptance/all-screens.test.mjs` Exit 0, 2/2; danach `npm --prefix desktop test` Exit 0, **222/222**. Beleg: `desktop/build/chef-round/all-screens-fix/review.md`. Der ältere Vollverifikationsbericht `desktop/build/verify/run.0jIjGr5Y/report.json` mit 221/222 stammt vor dem QS-03-Acceptancefix und ist kein letzter Node-Stand.
- **Native Journal gezielt grün:** Swift-Compile Exit 0, Test Exit 0, **25/25 PASS**; `desktop/build/chef-round/final-verify/journal-25/summary.json` bindet die drei Quellen mit stabilen Vorher-/Nachher-SHA-256 (siehe unten). Die **gesamte Native-Suite bleibt blockiert**: `desktop/native/test-headless.sh` beziehungsweise der Vollverifikationslauf endet am lokalen Socket-Bind mit `POSIX EPERM`, Exit **133**, ohne vollständige Abschlussmarker. Der gezielte Journaltest ersetzt diese Suite nicht.
- **Gesamtverifikation und App-Build offen:** Der vorhandene `verify-release.sh`-Vollbericht hat `status: FAIL`, weil Node damals noch 221/222 und Native blockiert war. Nach dem Node-Fix fehlt ein neuer vollständiger `PASS`-Bericht mit neun grünen Checks. Gemäß [VERIFY](VERIFY.md) und [FREEZE](FREEZE.md) ist der reguläre App-Build deshalb noch nicht freigegeben; App-Bundle, Signatur und Freeze sind nicht final abgenommen.

## Quellen- und Paketgrenze

Der Journalnachweis bindet `desktop/native/Storage.swift` an `d429fcd8b89fe480c16023a2a6e2d6876a595d4257047776241db38716b5ab79`, `desktop/native/BridgeValidation.swift` an `3bd6ed391de2cef6ce6b68797d1225253da784a20074ce8309699c649298ede0` und `desktop/native/Tests/JournalStorage/main.swift` an `3f5bab8ef23a01b785d27598e7626b93e5bb22db0aad40ec9e144bab017d4031`. Diese Hashes wurden beim Dokumentationsstand erneut gelesen. Der letzte vollständige Verifikationslauf meldete die mobile Baseline **17/17** bytegleich mit Commit `16cdb720bee34ecfd027d1ad892580ab38087472`; `git diff --name-only -- src` ist bei diesem Dokumentationsstand leer. Mobile Quellen und private Sourceverträge bleiben unangetastet.

Das Quellen-ZIP `20261209T085013Z` war zu seiner Erstellung geprüft, ist aber nach dem Acceptancefix und diesen Dokumenten **Altstand**. Ein finaler neuer Paketlauf samt aktuellem ZIP-/Manifest-Hash muss nach diesem Dokumentationsabschluss und Quellfreeze erfolgen. Der alte ZIP-Hash ist keine Hashangabe für das künftige Releasepaket.

## Wirkliche Restgates

Vollständige Native-Suite in zulässiger Umgebung mit Loopback-Bind, danach neuer `verify-release.sh`-Voll-PASS am stabilen Quellstand; regulärer App-Build samt Bundle-/Signaturprüfung; neues Quellenpaket und App-Freeze nach Vertrag. **PERS01:** Stefan prüft App-Start, Fenster, Import, Abbruch, Export und Neustart persönlich. **PERS02:** Er prüft den Sync mit eigenen Sicherungen auf Mac und iPhone persönlich. Keine App-GUI, Live-API, echten Daten oder Token wurden für diesen Dokumentationsstand verwendet. **Keine Releasefreigabe.**
