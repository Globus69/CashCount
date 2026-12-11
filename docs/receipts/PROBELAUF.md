# Probelauf — Belegauswertung auf dem Mac

Stand: 11.12.2026 · Branch `account-prep` · App: CashCount Budget (Build 1.0 (1))

## Ziel

Der erste echte Durchlauf: 3–5 Kassenbelege fotografieren, auswerten, prüfen, buchen. Geprüft
werden Bildquelle, Auswertung, Buchungsart, Kategorien, Summenprüfung und Dublettenschutz.

## Vorbereitung

1. App starten: `open "build/CashCount Budget.app"`.
2. Menü **Beleg** → **Claude API-Key und Modell …**:
   - API-Key einfügen (er bleibt in der Keychain `de.sws.cashcount.anthropic`).
   - Modell: Standard `claude-sonnet-5-5`. Für viele Belege günstiger: `claude-haiku-5-5`.
3. Im Bereich **Belege** muss stehen: „API-Key hinterlegt. Modell: …“.

## Ablauf je Beleg

| Schritt | Erwartung |
|---|---|
| Continuity Camera: mit dem iPhone ein Foto aufnehmen, dann „Vom iPhone aufnehmen (Continuity Camera)“ | Der Entwurf füllt sich mit Laden, Datum, Summe und Positionen |
| Oder: „Belegbild wählen …“ (JPEG, PNG, HEIC, PDF) | dito |
| Prüfbildschirm | Summenzeile; eine Abweichung ist kein Fehler (Rundung, Rabatt, Gutschrift) |
| Buchungsart | „Eingangsrechnung (Ausgabe)“ oder „Ausgangsrechnung (Einnahme)“; bei Bedarf wechseln |
| Kategorien | je Position eine, passend zur Buchungsart |
| Buchen | je Position eine Buchung; Meldung „Beleg gebucht: n Buchungen.“ |

## Was danach zu prüfen ist

- `receipts[]` in `~/Library/Application Support/de.sws.cashcount.budget/desktop-state.json`
- die Buchungen in `ledger.transactions[]`: Typ (Ausgabe/Einnahme), `product`, `store`, `receiptId`
- Dublettenschutz: denselben Beleg erneut buchen → „bereits gebucht“
- Auswertung im Bereich „Belege“: Ausgaben und Einnahmen getrennt
- Warteschlange: ohne Key, offline oder im Limit bleibt der Beleg in `receipt.queue`

## Fehlerbilder

| Meldung | Ursache und Abhilfe |
|---|---|
| „Key abgelehnt“ | falscher oder abgelaufener Key → neuen Key eintragen |
| „Limit“ | API-Limit erreicht; der Beleg wartet und wird später erneut versucht |
| „offline“ | keine Verbindung; der Beleg wartet |
| API-Fehler mit Modellnamen | der Modellname wird nicht mehr angeboten → im Dialog einen aktuellen Namen eintragen |
| „auf dem Beleg wurde keine Position gelesen“ | Foto zu dunkel, unscharf oder kein Kassenbeleg → neu aufnehmen |