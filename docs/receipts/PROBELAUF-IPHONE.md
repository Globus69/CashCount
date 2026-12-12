# Probelauf — Beleg vom iPhone in den Mac

Stand: 12.12.2026 · Branch `account-prep` · Gerät: iPhone 14 Pro Max (iOS 27.2.1) · App: CashCount
(Bundle `de.sws.cashcount.ios`, Personal Team, 7-Tage-Profil)

## Aufbau

1. Die iPhone-App liefert die **PWA aus `src/`** aus und zeigt sie in einer WebView.
2. Die native Leiste unten zeigt den Zustand der Kopplung und öffnet das Menü mit dem PIN und der
   Live-Version.
3. Der Mac zeigt seinen **sechsstelligen PIN** im Bereich „Belege“.
4. Das iPhone trägt den PIN einmal ein und merkt ihn — danach verbindet es sich von selbst.
5. Der Knopf „Beleg scannen“ in der PWA (und in der nativen Leiste) öffnet die Dokumentenkamera von
   VisionKit; nach der Bestätigung geht der Beleg verschlüsselt an den Mac.

## Ablauf

| Schritt | Erwartung |
|---|---|
| PIN eintragen | die Leiste zeigt „Mac verbunden“ |
| Beleg scannen | VisionKit öffnet, der Beleg wird beurteilt und bestätigt |
| Senden | der Beleg liegt im Ordner `receipts/` des Mac und wird ausgewertet |
| Prüfbildschirm | der Beleg erscheint mit Laden, Summe und Positionen |
| Buchen | je Position eine Buchung (nur nach ausdrücklicher Bestätigung) |

## Befund vom 12.12.2026 (16:48–16:52)

**Übertragung: bestanden.** Drei Belege aus dem iPhone sind am Mac angekommen:

- `beleg-2A5A3824.jpg` (226 KB, 16:48)
- `beleg-ED91DD86.jpg` (270 KB, 16:49)
- `beleg-4379D7E1.jpg` (203 KB, 16:52)

Die Ablage liegt in `~/Library/Application Support/de.sws.cashcount.budget/receipts/`. Die
Netzspuren des Mac zeigen die Sitzung (eingehende Verbindung auf Port 54321) und die Auswertung:

- 16:48:32 — eingehende Verbindung über WLAN (IPv6, `en0`)
- 16:49:01 — API-Antwort **HTTP 200** (Anfrage 310 KB, Antwort 4,7 KB)
- 16:50:07 — API-Antwort **HTTP 200** (370 KB → 4,2 KB)
- 16:52:31 — API-Antwort **HTTP 200** (279 KB → 4,9 KB)

**Anzeige: Fehler gefunden und behoben.** Der Prüfbildschirm blieb leer, obwohl die Auswertung
erfolgreich war. Ursache: Der Bereich „Belege“ wird nur eingeblendet, wenn er geöffnet ist. Ein
Beleg, der währenddessen ankommt, hat keinen Empfänger — das Ereignis ging verloren, und die
Warteschlange wird bei Erfolg geleert. Der Beleg war ausgewertet, aber nicht mehr zu sehen.

**Behoben:** Die nativen Ereignisse werden jetzt zwischengespeichert, wenn niemand zuhört
(`desktop/ui/native-events.mjs`), und der Bereich holt sie beim Öffnen nach. Ist bereits ein Beleg im
Entwurf, wartet der nächste — er erscheint, sobald der erste gebucht oder verworfen ist.
6 neue Tests (`desktop/tests/native-events.test.mjs`, `desktop/tests/receipts-ui.test.mjs`).

**Quittung: bestanden.** Nach dem Senden meldete das iPhone weiterhin „1 wartet“. Der Container des
iPhones war jedoch leer (`Library/Application Support/CashCount/receipts` — keine Datei): Die Quittung
des Mac war angekommen, das iPhone hatte seine Kopie gelöscht. Die Zahl am PWA-Knopf war nur
**veraltet** — sie wurde nach der Quittung nicht nachgezogen. Behoben: Die iOS-Hülle meldet die Zahl
der wartenden Belege jetzt an die Oberfläche (`receiptPending`), die PWA aktualisiert den Hinweis.

## Noch zu prüfen

- Der Prüfbildschirm mit einem **frischen** Beleg aus dem iPhone (nach dem Fix).
- Das **Buchen** je Position — nur nach ausdrücklicher Bestätigung.
- Die Belege aus diesem Lauf (`beleg-2A5A3824`, `beleg-ED91DD86`, `beleg-4379D7E1`) sind ausgewertet,
  aber nie angezeigt worden; sie lassen sich über „Belegbild wählen …“ erneut auswerten.
