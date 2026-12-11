# Diff-Vorschlag: CLAUDE.md / AGENTS.md (nicht angewendet)

Stand 2026-12-11. Beide Dateien bleiben **unveraendert**; dieser Vorschlag wird erst auf
freigegebenen Wunsch angewendet. Grundlage: `docs/import/DATENMODELL.md` (Abschnitte 7.1-7.8,
F1-F13) und `docs/account/NAMESPACE.md` (Entscheidungen Q1-Q5).

---

## 1. `CashCount/CLAUDE.md` — Vorschlag (drei Einkuege)

```diff
--- a/CLAUDE.md
+++ b/CLAUDE.md
@@ -Konventionen @@
 - **Geld:** intern `amountCents` (Integer). Anzeige/Parsing nur ueber `js/money.js`.
 - **IDs:** UUID-Strings.
 - **Datum:** ISO-Strings (`YYYY-MM-DD`).
 - **Kein** Framework/Build ohne Ruecksprache - Einfachheit ist Designziel.
 - **Offline-first:** Jede neue Datei, die ausgeliefert wird, muss im Service-Worker-Cache beruecksichtigt werden (Cache-Versionsnummer erhoehen).
 - UI fuer **Daumenbedienung**: grosse Touch-Ziele, wenige Taps pro Eintrag.
+- **Mac-App (`desktop/`):** eigener Kern in `desktop/core/*.mjs` mit reinen Funktionen, Vertrag in
+  `desktop/CONTRACT.md` und `desktop/SYNC.md`, Tests in `desktop/tests/`, Freigabelauf
+  `desktop/scripts/verify-release.sh` (muss `STATUS=PASS` melden).
+- **Schreiben ins Ledger nur ueber den Kern.** Die Oberflaeche sammelt Eingaben und ruft
+  `ctx.updateData`; nie direkt in `src/` oder in Dateien schreiben.
+- **Kontakte gibt es nicht.** Zahlungsempfaenger werden nur als normalisierter Text gefuehrt.
+
+## Revolut-CSV-Import (nur Mac)
+
+- Grundlage und Entscheidungen: `docs/import/DATENMODELL.md` (Abschnitte 7.1-7.8, Fragen F1-F13).
+- **Kein Import ohne Vorschau und Bestaetigung.** Jeder Import ist als Ganzes rueckgaengig zu machen
+  (`importBatchId`). Wurde eine Buchung nach dem Import bearbeitet, bleibt der Import bestehen -
+  es gibt bewusst kein "trotzdem".
+- **Regeln und Vertraege werden nie automatisch angelegt.** Die Oberflaeche schlaegt vor, der Nutzer
+  bestaetigt; eine Bestaetigung kann eine Regel erzeugen.
+- **Fingerprint:** SHA-256 ueber Begleitzeitstempel (Sekunden), Typ, Produkt, Waehrung, Betrag in Cent
+  und normalisierte Beschreibung - **ohne Kontostand**, weil der Kontostand ueber den Exportzeitraum
+  laeuft. Die Normalisierung der Beschreibung ist seit P5 fix; eine Aenderung entwertet alle
+  gespeicherten Fingerprints.
+- **Geld als Cent-Integer, Datum `YYYY-MM-DD` lokal, UUIDs.** Mehrere Waehrungen werden nie
+  umgerechnet; die Zuordnung erfolgt einmal fuer die ganze Datei.
+- **Fragen gesammelt am Ende jedes Pakets** stellen, nicht mittendrin blockieren.
+- `src/` (iPhone) bekommt **keine** Import-Oberflaeche, fuehrt die neuen Felder aber unveraendert
+  mit (Ledger v2 bleibt auf Record-Ebene tolerant).
+
@@ Wichtige Regeln fuer die Zusammenarbeit @@
 - **Fragen an den User IMMER ueber das Spokenly-Diktat-Tool** stellen (`mcp__spokenly__ask_user_dictation`), nie als reiner Text.
 - **Immer nur EINE Frage nach der anderen stellen.** Fasse im Dialog niemals mehrere Fragen zusammen - eine Frage, Antwort abwarten, dann die naechste.
+- Ist Spokenly in der Umgebung nicht verfuegbar, gilt: Rueckfragen ausschliesslich ueber das lokale
+  `ask_user`-Panel, **eine Frage pro Panel**, mit Warten auf die echte Antwort.
```

---

## 2. `HabitsHealth/AGENTS.md` — Vorschlag (ein Einkueg)

```diff
--- a/AGENTS.md
+++ b/AGENTS.md
@@ -Verbindlicher Stand @@
 Privat und lokal auf dem Mac; native iPhone-Begleitung fuer Habits, Sport und selektiv freigegebene HealthKit-Lesedaten.
+
+**Signing (Stand 11.12.2026).** Die Kennungen kommen aus `ios/config/*.xcconfig`; die zentrale
+Konfiguration liegt in `../_shared/config/` (Praefix `de.sws`, `ID_PREFIX`). Die Team-ID steht
+ausschliesslich in der gitignorierten `Signing.local.xcconfig` - nie im Repository, nie im Log.
+Pruefung vor jedem Release: `scripts/account/check-signing.sh --profile free|paid`. Ein
+Bundle-ID-Wechsel (Teamwechsel) invalidiert Container und Keychain: das Umzugspaket gehoert dazu.
```

---

## 3. Warum diese Punkte

| Punkt | Grund |
|---|---|
| Mac-Kern und `updateData` | Der Kern traegt die Regeln; die Oberflaeche darf sie nicht umgehen (sonst entstehen zwei Wahrheiten). |
| Kein Import ohne Vorschau | Leitplanke des Auftrags; zugleich der Grund fuer den Rueckgang als Ganzes. |
| Regeln nie automatisch | Der Nutzer entscheidet ueber die Zuordnung - ein automatisch angelegter Vertrag waere eine stille Buchung. |
| Fingerprint ohne Kontostand | Der Kontostand laeuft ueber den Exportzeitraum; mit ihm waere derselbe Vorgang in einem spaeteren Export nicht mehr erkennbar. |
| Normalisierung fix | Sie geht in den Fingerprint ein - eine spaetere Aenderung entwertet alle gespeicherten Fingerprints. |
| Spokenly-Ersatz | In dieser Umgebung gibt es das Spokenly-Tool nicht; die Regel muss trotzdem eindeutig sein, sonst werden Fragen als Text gestellt. |
| Signing-Konfiguration | Eine Quelle je Identifier, Team-ID nur lokal - Grundlage fuer den Teamwechsel ohne Repo-Schnitte. |

**Nicht angewendet.** Aenderung erst nach Freigabe; die Diffs sind bewusst klein und ohne
Umformatierung der bestehenden Dateien.
