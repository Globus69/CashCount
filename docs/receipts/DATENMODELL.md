# Belege und Artikelerfassung — Datenmodell

Stand: 11.12.2026 · Branch `receipt-scan` · Teil der Iteration „Belegerfassung per Kamera“

Dieses Dokument beschreibt den Teil, der auf dem Mac schon steht: Datenmodell, Prüfbildschirm,
Buchen je Position, Rückgang, Lernen der Zuordnungen und Auswertung. Kameraaufnahme und
Claude-Auswertung (Pakete R2/R3) sind noch nicht umgesetzt; siehe „Offen“ am Ende.

## Zweck

Ein Kassenbeleg (Rechnung, Kassenzettel) wird **nicht** als eine einzige Buchung erfasst.
Jede Belegposition wird eine eigene Buchung mit Produkt, Kategorie und Laden:

| Beleg | Position | Buchung |
|------|----------|---------|
| Lidl, 10.03.2026, 15,80 € | „Qumësht 1L“, 1,29 €, sq | Produkt „Milch“, Kategorie Lebensmittel > Milchprodukte, Laden „Lidl“, 1,29 € |
| Lidl, 10.03.2026, 15,80 € | „Brot“, 0,29 €, de | Produkt „Brot“, Kategorie Bäckerei, Laden „Lidl“, 0,29 € |

Der fremdsprachige Originaltext bleibt am Beleg erhalten, damit die Übersetzung nachprüfbar ist.

## Ort im Datenmodell

```
Wurzel (budgetDesktopVersion: 1)
├── ledger            ← mobiles Ledger v2 (unverändert beim Sync)
│   └── transactions[]  ← je Position eine Buchung
│       ├── categoryId     Hauptkategorie
│       ├── categoryIds?   Flags (weitere Kategorien)
│       ├── product        Produktname        (unbekanntes Zusatzfeld, mobil mitgeführt)
│       ├── store          Laden              (unbekanntes Zusatzfeld, mobil mitgeführt)
│       └── receiptId      Belegkennung       (unbekanntes Zusatzfeld, mobil mitgeführt)
└── receipts[]        ← Mac-Werkzeug, reist in der Desktop-Budgetdatei
    └── positions[]   ← Produkt, Kategorie, Betrag, Originaltext, Sprache
```

Die Belege liegen bewusst **außerhalb** des Ledgers: das mobile Ledger-v2-JSON bleibt unverändert
und die iPhone-Seite muss die Belegstruktur nicht kennen. Nur die drei Felder `product`, `store`
und `receiptId` reisen als harmlose Zusatzfelder auf den Buchungen mit (Präzedenz `place?`).

## Beleg (`receipts[]`)

```js
{
  id: 'b1f0…',              // Kennung
  date: '2026-03-10',       // Belegdatum, lokaler Kalendertag
  store: 'Lidl',            // Laden, 1–120 Zeichen
  currency: 'EUR',          // fehlt sie, ist sie kanonisch EUR
  totalCents: 1580,         // Belegsumme, nichtnegativer Cent-Integer
  source: 'manual',         // camera | file | manual
  photoFileName: '…',       // optional: nur der Name, nie der Bildinhalt
  fingerprint: '9f…',       // optional: SHA-256 über Tag, Laden, Summe, Positionsbeträge
  bookedAt: '2026-03-10T…', // optional: Zeitpunkt der Buchung
  accountId: 'bank',        // optional: Konto der Buchung
  positions: [{
    id: 'p1',
    product: 'Milch',          // Pflicht, 1–120 Zeichen
    amountCents: 129,          // Pflicht, positiver Cent-Integer
    categoryId: 'milk',        // Kategorie der Position
    categoryIds: ['food'],     // optionale Flags
    originalName: 'Qumësht 1L',// optional: Originaltext auf dem Beleg
    language: 'sq',            // optional: Sprachkennung
    qty: 1,                    // optional: Menge
    unitPriceCents: 129,       // optional: Einzelpreis
    confidence: 0.92,          // optional: Konfidenz der Auswertung
    transactionId: 'tx…',      // Provenienz: die Buchung dieser Position
  }],
}
```

**Provenienz statt Gültigkeit:** `categoryId` und `transactionId` einer Position werden nicht auf
Existenz geprüft. Wird die Kategorie später gelöscht, bleibt der Beleg gültig — nur wirkungslos
(das Muster der Importregeln). Das Modell rät keine Referenzen.

## Regeln

- **Nichts ohne Prüfbildschirm.** Ein Beleg entsteht erst aus der Prüfung heraus; erst dann wird
  gebucht. Ohne Konto, ohne Blatt-Kategorie oder bei einem Duplikat entsteht keine Buchung.
- **Je Position eine Buchung.** Die Buchung trägt `product`, `store`, `receiptId`,
  die Hauptkategorie in `categoryId` und die Flags in `categoryIds`.
- **Summenprüfung.** Die Summe der Positionen wird gegen die Belegsumme geprüft. Eine Abweichung
  ist kein Fehler (Rundung, Rabatt, Gutschrift) und blockiert das Buchen nicht.
- **Dublettenschutz.** Ein bereits gebuchter Beleg wird nicht erneut gebucht. Ein zweiter Beleg mit
  demselben Fingerabdruck (gleicher Laden, gleicher Tag, gleiche Summe, gleiche Positionsbeträge)
  wird abgewiesen.
- **Rückgang.** `undoReceiptBooking` nimmt die Buchungen des Belegs als Ganzes zurück (inklusive
  Zuordnungen und Planverknüpfungen). Eine Erstattung auf eine dieser Buchungen blockiert den
  Rückgang.
- **Lernen.** `suggestReceiptCategory` schlägt aus früheren Buchungen mit gleichem Produkt die
  häufigste Kategorie vor. Der Vorschlag wird nie gespeichert.
- **Auswertung.** `summarizeReceipts` liefert als reine Funktion die Kosten je Beleg, je Produkt
  und je Kategorie.

## Module

| Datei | Inhalt |
|-------|--------|
| `desktop/core/model.mjs` | Wurzel-Feld `receipts`, Prüfung der Belege, kanonische Ergänzung `[]` |
| `desktop/core/receipts.mjs` | Anlegen, Prüfen, Buchen, Rückgang, Lernen, Auswertung |
| `desktop/ui/receipts-ui.mjs` | Bereich „Belege“ in der Mac-App |
| `desktop/core/sync.mjs` | Belege in der Desktop-Budgetdatei (`budgetPart`) |

## Offen (nächste Pakete)

- **R2/R3 — Kamera und Auswertung:** Aufnahme eines Belegfotos, Bildaufbereitung, Warteschlange
  und der Claude-Client, der die Positionen liest, übersetzt und mit Konfidenz bewertet. Der
  API-Key kommt in die Keychain, API-Aufrufe laufen ausschließlich in Swift. Das Foto bleibt
  lokal; synchronisiert werden nur die strukturierten Daten.
- **Native iOS-Hülle:** WKWebView + CashCountKit existieren im Repository noch nicht. Der Bereich
  „Belege“ ist deshalb bewusst in reinem JavaScript im Desktop-Kern gebaut: er lässt sich später
  unverändert über die Bridge auf dem iPhone verwenden.
- **Anbindung an den CSV-Import:** ein aus dem Import gebuchter Einkauf und ein fotografierter
  Beleg desselben Ladens sollen nicht doppelt gezählt werden (Dublettenschutz über den
  Fingerabdruck).
