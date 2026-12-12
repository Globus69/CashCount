# Umsetzungsplan · Belege: Ort, Lernen, Nacharbeit, Preisvergleich

Stand: 12.12.2026 · Konzept: [KONZEPT-LERNEN-NACHARBEIT-2026-12-12.md](KONZEPT-LERNEN-NACHARBEIT-2026-12-12.md) (freigegeben)

Grundsätze:
- **Vom Leichten zum Schweren**, soweit die Abhängigkeiten es erlauben.
- **Ein Schritt = ein Auftrag**: einzeln umsetzbar, einzeln getestet (`npm test`, `swift test`,
  `verify-release.sh`), einzeln am Gerät abgenommen, einzeln committet.
- Vor jedem Schritt mit dem Zeichen **(F)** steht eine Entscheidung von Stefan.
- Die Mac-App zeigt diesen Plan unter **TODO & Ideen** (oben im linken Menü); gepflegt in
  `desktop/core/todo.mjs`. Nach jedem Schritt werden Plan und Liste nachgezogen.

Stufen: **L** leicht (≤ ½ Tag) · **M** mittel (≈ 1 Tag) · **S** schwer (mehrere Tage).

## Etappe 0 · Aufräumen und Fehler
| Schritt | Stufe | Inhalt | Abnahme |
|---|---|---|---|
| B0.1 | L | **TODO & Ideen** ganz oben im Menü, mit nächstem Schritt, Fortschritt je Etappe und Ideenliste | Knopf sichtbar, Plan lesbar |
| B0.2 | L | **Originaltext fehlt**: prüfen, ob die strukturierte Ausgabe greift oder der Rückfall ohne Schema läuft; beheben; im Rückfall `originalName` nachfordern | griechischer Bon zeigt den Originaltext |
| B0.3 | L | **Liste springt** beim Zusammenfassen: feste Reihenfolge nach Bon, Hervorhebung statt Sprung | Kategorie setzen, nichts springt |
| B0.4 | L | Gerätetest-Reste Phase 2/3 abhaken (PIN nach Neustart, Vordergrund, Sync-Rückfrage, Export, Hinweise) | Liste vollständig grün |
| B0.5 | M | **Kompakteres Layout** in der ganzen Mac-App: weniger Abstände und Leerraum, dichtere Tabellen und Formulare, Scrollen minimieren | Belegprüfung und Listen ohne unnötiges Scrollen |
| B0.6 | M | **Linkes Menü neu ordnen und benennen**: bessere Struktur, klarere Namen der Bereiche und Gruppen; Vorschlag zuerst zur Freigabe | Menü freigegeben und umgesetzt |

## Etappe 1 · Mehr Einzelheiten erfassen
| Schritt | Stufe | Inhalt | Abnahme |
|---|---|---|---|
| B1.1 | L | Prompt + Schema: Uhrzeit, Adresse, Zahlart, Belegnummer, MwSt., Rabatt, Pfand, Menge + Einheit; nur in `receipts[]` speichern | Felder im gespeicherten Beleg |
| B1.2 | L | Grundpreis (€/kg, €/l, €/Stück) je Position berechnen (reine Funktion in `desktop/core`) | Tests für Umrechnung |
| B1.3 | L | Kopfzeile im Prüfbildschirm zeigt Uhrzeit, Adresse, Zahlart (nur Anzeige) | sichtbar am Mac |
| B1.4 | M | **Händler-Stamm** `merchants[]` mit Aliassen und **Art des Geschäfts** (feste Startliste, erweiterbar **(F4)**); Claude schlägt die Art vor, Bestätigung im Kopf | Lidl wird beim 2. Bon erkannt |
| B1.5 | L | Art des Geschäfts → **Vorgabe-Kategorie** für alle Positionen | Supermarkt-Bon ist vorbelegt |
| B1.6 | M | **Produktstamm** `products[]` mit Aliassen je Händler (Originaltext) | gleicher Kassentext → gleiches Produkt |
| B1.7 | M | **Buchung je Kategorie** statt je Position; Positionen bleiben in `receipts[]` **(F1: Altbestand umwandeln oder lassen)** | Lidl-Bon → 2 Buchungen, Summe stimmt |

## Etappe 2 · Das System lernt
| Schritt | Stufe | Inhalt | Abnahme |
|---|---|---|---|
| B2.1 | L | Treffer **Originaltext + Händler** vor allen anderen Vorschlägen | 2. Bon desselben Händlers ohne Korrektur |
| B2.2 | M | **Vertrauensstufen** sicher / wahrscheinlich / offen, Schwellwerte einstellbar | Stufen sichtbar, Tests |
| B2.3 | L | Jede Korrektur aktualisiert Händler, Produkt, Kategorie und setzt die Stufe zurück | Korrektur wirkt beim nächsten Bon |
| B2.4 | M | Gelerntes als **Kontext an Claude** (nur Namen/Kategorien des Händlers) | bessere Namen beim Stammhändler |

## Etappe 3 · Neue Nacharbeit am Mac
| Schritt | Stufe | Inhalt | Abnahme |
|---|---|---|---|
| B3.1 | M | **Kopf zuerst** (Händler, Art, Anlass) + **Gruppen nach Kategorie**, gleiche Produkte ×n, Originaltext darunter | Zuordnung nur noch der Ausnahmen |
| B3.2 | L | **Sichere Positionen eingeklappt** („14 sicher ✓“) | nur Offenes sichtbar |
| B3.3 | M | **Eingang links**, Beleg rechts, nächster Beleg öffnet sich nach dem Buchen | Belegserie ohne Suchen |
| B3.4 | M | **Bonbild daneben** (zoombar) | Bild und Liste gleichzeitig |
| B3.5 | M | **Tastatur** (↑/↓, Kategorie tippen, ⏎ buchen) + **Mehrfachauswahl** + Ziehen zwischen Gruppen | Bon ohne Maus buchbar |
| B3.6 | L | **Restaurant-Modus**: eine Buchung, Positionen zur Info, Trinkgeld | Restaurant-Bon mit 1 Klick |
| B3.7 | L | Hilfen: „Summe weicht ab – Pfand?“ mit Ein-Klick-Lösung | Abweichungen lösbar |
| B3.8 | S | Gewählte Position **im Bonbild markieren** (Zeilenkoordinaten) | Zeile leuchtet im Bild |

## Etappe 4 · Ort
| Schritt | Stufe | Inhalt | Abnahme |
|---|---|---|---|
| B4.1 | L | **Zuhause** in den Einstellungen festlegen | Einstellung vorhanden |
| B4.2 | M | Bon-Adresse → **Filiale** `branches[]` (Geokodierung auf dem Gerät) | Filiale am Beleg |
| B4.3 | M | iPhone: **Standort beim Scan** (Freigabe „beim Verwenden“), nur wenn nicht Zuhause und zeitnah | Ort ohne lesbare Adresse |
| B4.4 | L | Filiale aus Ort wiedererkennen (Umkreis) → Vorbelegung | Stammbäcker vorbelegt |

## Etappe 5 · Eingabe am iPhone
| Schritt | Stufe | Inhalt | Abnahme |
|---|---|---|---|
| B5.1 | M | **Auszug der Stammdaten** (Händler, Filialen, Produkte, letzte Preise) im Sync fürs iPhone | Auszug auf dem iPhone |
| B5.2 | L | Schnelleingabe: **letzte Händler** als Knöpfe | 1 Tipp zum Händler |
| B5.3 | L | Händler belegt **Kategorie, Konto, üblichen Betrag** vor | 2-Tipp-Eingabe |
| B5.4 | M | **Standort schlägt die Filiale vor** | Vorschlag im Geschäft |

## Etappe 6 · Preisvergleich
| Schritt | Stufe | Inhalt | Abnahme |
|---|---|---|---|
| B6.1 | L | Preisverlauf je Produkt und Händler (reine Funktion, Grundpreis) | Tests |
| B6.2 | M | **Preis-Check** am iPhone: Produkt suchen → hier / anderswo / Unterschied, offline | Vergleich im Laden |
| B6.3 | S | **Barcode am Regal** mit gelernter Zuordnung EAN → Produkt **(F3)** | Regal-Scan zeigt Vergleich |

## Etappe 7 · Auswertungen
| Schritt | Stufe | Inhalt | Abnahme |
|---|---|---|---|
| B7.1 | M | **Drilldown** Art → Händler → Filiale → Kategorie → Produkt | am Mac |
| B7.2 | L | Zeit: Wochentag, Uhrzeit, Häufigkeit je Händler | am Mac |
| B7.3 | M | **Persönliche Teuerung** des eigenen Warenkorbs | Kennzahl je Monat |
| B7.4 | M | **Warenkorb-Vergleich** zwischen Geschäften | „bei Aldi ca. 8 % günstiger“ |
| B7.5 | S | **Karte** der Ausgaben | Karte mit Filter |

## Offene Entscheidungen
- **F1** ~~Bestehende Buchungen umwandeln?~~ Entschieden: nein, nur ein Testbeleg (12.12.)
- **F2** Automatisches Buchen sicherer Stammbelege später einschalten? (Idee, nach Etappe 3)
- **F3** Barcode am Regal in Etappe 6 oder später? (vor B6.3)
- **F4** ~~Geschäftsarten fest oder frei?~~ Entschieden: feste Startliste, erweiterbar (12.12.)
- **F5** Reichen zwei Kategorie-Ebenen? (vor B7.1)

## Ideen (noch nicht eingeplant)
- Ideen direkt in der App unter „TODO & Ideen“ erfassen (heute nur lesend)
- Automatisches Buchen sicherer Stammbelege mit Tagesübersicht und Rückgängig (F2)
- Beleg mit vorhandener Buchung verknüpfen (Revolut-Import), Dublettenschutz
- Kosten je Beleg (Token) protokollieren und anzeigen
- Mehrwährung und Kurs bei Auslandseinkäufen
- MwSt.-Auswertung je Satz
- Kopplung mit PAKE statt 6-stelligem PIN (R5)
