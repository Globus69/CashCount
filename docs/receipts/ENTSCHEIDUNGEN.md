# Entscheidungen — Belegerfassung

Stand: 11.12.2026 · Branch `receipt-scan` · Geltung für die Iteration „Belegerfassung“

## E1 — Die Auswertung ist plattformneutral, der Mac kommt zuerst

**Entschieden:** Die Belegauswertung liegt als Swift-Paket `CashCountKit` vor (macOS + iOS,
ohne UI-Abhängigkeit). Die Mac-Hülle ist der erste Schritt; die native iOS-Hülle (AP 3) folgt
später und ruft denselben Extractor auf.

**Begründung:** Der Kern (Datenmodell, Prüfbildschirm, Buchen je Position, Rückgang, Auswertung)
lag bereits im Desktop-Kern. Die Auswertung als Paket zu bauen hält die Regel „API-Aufrufe nur in
Swift, nie im WebView“ ein und lässt sich später unverändert auf dem iPhone verwenden.

## E2 — Der API-Key liegt in der Keychain, nicht in den Daten

**Entschieden:** Keychain-Eintrag `de.sws.cashcount.anthropic` (Konto `api-key`), Zugriff
`WhenUnlockedThisDeviceOnly`. Der Key wird über ein **natives** Fenster eingegeben; er berührt das
WebView nie und steht in keinem Backup, keinem Sync und keinem Export.

**Begründung:** Ein Key im Datenbestand würde über den Geräteabgleich auf andere Geräte wandern.
Ein Key im WebView wäre im JavaScript-Heap sichtbar.

## E3 — Drei Bildquellen auf dem Mac

**Entschieden:**
1. **Continuity Camera** — das iPhone-Foto kommt über die Zwischenablage; die WebView meldet
   über `validRequestor(forSendType:returnType:)` Bedienbereitschaft für Bilddaten an.
2. **Datei wählen** — JPEG, PNG, HEIC und PDF.
3. **Drag & Drop** auf das Fenster.

Das Bild wird auf **1600 px lange Kante** verkleinert und als JPEG lokal abgelegt
(`Application Support/de.sws.cashcount.budget/receipts/`, Modus 0600). **Der Bildinhalt reist
nie mit den Daten** und nie nach GitHub; synchronisiert werden nur die strukturierten Daten.

## E4 — Die Warteschlange liegt im Swift-Paket

**Entschieden:** Offline, fehlender oder abgelehnter Key, API-Limit und jeder API-Fehler bleiben
als Warteschlange mit Grund („offline“, „kein Key“, „Key abgelehnt“, „Limit“, „kein Guthaben“,
„Modell unbekannt“, „Fehler“) sichtbar; nur ein unlesbares Bild, ein unbekanntes Format oder eine
unbrauchbare Antwort bleiben ohne Eintrag. Nur Netzfehler, Limits und Serverfehler (5xx) sind
erneut versuchbar — alles andere erst nach einer Änderung durch den Nutzer (Guthaben aufladen,
Modell wechseln, Key ersetzen).

**Begründung:** Die Warteschlange gehört zur Auswertung, nicht zur Oberfläche. So übernimmt die
iOS-Hülle sie später unverändert.

## E5 — iOS kommt nicht jetzt

**Entschieden:** Es gibt in dieser Iteration **keine** iOS-Hülle. Wenn AP 3 (WKWebView +
CashCountKit) kommt, werden dort nur die VisionKit-Dokumentenkamera und das Teilen-Menü ergänzt;
der Extractor, die Keychain und die Warteschlange bleiben dieselben.

## E6 — Strukturierte Ausgabe mit Rückfall

**Entschieden:** Die Claude-API wird mit strukturierter Ausgabe (`output_config.format` mit
`type: json_schema`) angefragt. Der frühere Parameter `format` wird von der API abgewiesen
(`Extra inputs are not permitted`); `output_format` ist die veraltete Beta-Form. Das Schema muss
für jedes Objekt `additionalProperties: false` setzen, sonst lehnt die API es ab. Kennt das Modell
die strukturierte Ausgabe nicht, fragt der Extractor ohne sie erneut und verlangt reines JSON -
der Parser schneidet dabei Markdown-Fences und Vorspann ab. Ein Beleg ohne lesbare Position ist
ein Fehler, keine leere Buchung.

## E7 — Der Modellname ist einstellbar, nicht fest verdrahtet

**Entschieden:** Standard ist `claude-sonnet-5-5`; der Name steht in der Konfiguration des
Extractors und wird im nativen Dialog („Beleg“ → „Claude API-Key und Modell …“) verändert. Er steht
in den Benutzereinstellungen des Systems (kein Geheimnis) und wird mit `receipt.keyStatus`
gemeldet. Lehnt die API den Namen ab, nennt die Fehlermeldung den Grund — der Nutzer trägt einen
gültigen Namen ein.

**Hinweis (11.12.2026):** Der zuvor verwendete Name `claude-sonnet-4-5` ist von Anthropic
abgeschaltet worden; ein abgeschaltetes Modell liefert einen API-Fehler. Für die Auswertung
günstiger ist `claude-haiku-5-5` — beide Namen lassen sich eintragen. Die API verlangt außerdem
ein Guthaben: ein Claude-Abo (Max/Pro) gilt dafür nicht, die API rechnet nach Guthaben in der
Console ab.

## E8 — Die Buchungsart wird beim Scannen erkannt

**Entschieden:** Der Beleg-Scan erkennt, ob eine Eingangs- oder eine Ausgangsrechnung vorliegt. Eine
Eingangsrechnung (der Kunde schuldet dem Laden) ist eine **Ausgabe**, eine Ausgangsrechnung (das
Geschaeft stellt dem Kunden eine Rechnung) eine **Einnahme**. Das Ergebnis steht als
`receipts[].direction` im Beleg (`expense` oder `income`) und bestimmt die Flussart jeder Buchung.
Der Extractor fragt das Modell ausdruecklich danach; die Oberflaeche zeigt die Art im
Pruefbildschirm und laesst sie wechseln — die erkannte Art ist ein Vorschlag, kein Zwang.

**Begruendung:** Die Umbuchungs-Varianten (Import oder Umbuchung als Ausgabe *und* Einnahme)
wurden bewusst nicht gewaehlt: sie verdoppeln den Bestand und brauchen eine eigene
Gegenbuchung. Eine Ausgangsrechnung ist eine Einnahme und eine Eingangsrechnung eine Ausgabe —
das ist dieselbe Flussart wie im Ledger und braucht keine Sonderregel.

**Folge:** Das Lernen der Zuordnungen trennt die Arten (eine Ausgabe lernt keine
Einnahme-Kategorie), die Kategorien der Positionen passen sich der Art an, und die Auswertung
weist Ausgaben und Einnahmen getrennt aus.

## Offen

- Die Anbindung eines fotografierten Belegs an den CSV-Import (Dublettenschutz über den
  Fingerabdruck: derselbe Einkauf darf nicht doppelt gebucht werden).
- Die Modell-Auswahl im Settings-Bereich (die Oberfläche hat bisher nur den Key).
- Der Probelauf mit 3–5 echten Belegen (Nutzernahme: Continuity Camera).
