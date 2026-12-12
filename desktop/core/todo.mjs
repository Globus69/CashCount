// Die Iterationsliste der Mac-App.
//
// Sie zeigt, was als Naechstes umgesetzt werden kann. Die Planung selbst wird
// im Repository festgehalten - ITERATION.md (Abschnitt "Neu") fuer den
// naechsten Auftrag, docs/ fuer die Details je Strang. Diese Liste ist die
// kurze Fassung fuer die Entscheidung in der App.
//
// Der Eintrag wird von Hand gepflegt (wie die Roadmap) und nie von der App
// gespeichert: die App liest nur.

export const TODO_UPDATED = '2026-12-12';

// Fragen sind offene Entscheidungen, keine Arbeitspakete: sie brauchen eine
// Antwort des Nutzers, bevor daraus eine Iteration wird.
export const TODO_KIND = Object.freeze({ punkt: 'Punkt', frage: 'Frage' });

export const TODO_STATUS = Object.freeze({
  offen: 'offen',
  laeuft: 'in Arbeit',
  fertig: 'fertig',
});

/** Die Straenge mit ihren offenen Punkten. Die Etappen B0-B7 folgen
 *  docs/receipts/UMSETZUNGSPLAN-2026-12-12.md (vom Leichten zum Schweren). */
export const TODO_STRANDS = Object.freeze([
  { id: 'b0', plan: true, title: 'Etappe 0 · Aufräumen und Fehler', summary: 'Kleine Fehler aus dem Gerätetest und die Übersicht in der App.' },
  { id: 'b1', plan: true, title: 'Etappe 1 · Mehr Einzelheiten erfassen', summary: 'Uhrzeit, Adresse, Zahlart, MwSt., Grundpreis; Händler und Produkte als Stammdaten; Buchung je Kategorie.' },
  { id: 'b2', plan: true, naechste: true, title: 'Etappe 2 · Das System lernt', summary: 'Originaltext + Händler, Vertrauensstufen, Korrekturen als Lernstoff, Kontext für Claude.' },
  { id: 'b3', plan: true, title: 'Etappe 3 · Neue Nacharbeit am Mac', summary: 'Kopf zuerst, Gruppen nach Kategorie, nur Offenes sichtbar, Eingang links, Bonbild, Tastatur.' },
  { id: 'b4', plan: true, title: 'Etappe 4 · Ort', summary: 'Zuhause, Filiale aus der Bon-Adresse, Standort beim Scan, Wiedererkennen im Umkreis.' },
  { id: 'b5', plan: true, title: 'Etappe 5 · Eingabe am iPhone', summary: 'Schnelleingabe mit letzten Händlern, Vorbelegung und Standortvorschlag.' },
  { id: 'b6', plan: true, title: 'Etappe 6 · Preisvergleich', summary: 'Preisverlauf, Preis-Check im Geschäft, später Barcode am Regal.' },
  { id: 'b7', plan: true, title: 'Etappe 7 · Auswertungen', summary: 'Drilldown, Zeit, persönliche Teuerung, Warenkorb-Vergleich, Karte.' },
  {
    id: 'account',
    title: 'Apple-Entwicklerkonto: Umstieg auf das bezahlte Team',
    summary: 'Signing zentralisieren, Daten und Container umziehen, Release mit Signatur und Notarisierung.',
  },
  {
    id: 'revolut',
    title: 'Revolut-CSV-Import: Restarbeiten',
    summary: 'Der Import ist fertig; offen sind Mehrwaehrung, Materialisierung und die Zuordnung der Zeilen.',
  },
]);

const schritt = (strand, id, stufe, title, detail, status = TODO_STATUS.offen) =>
  ({ strand, id, stufe, title, detail, status });

/** Die einzelnen Punkte je Strang. */
export const TODO_ITEMS = Object.freeze([
  schritt('b0', 'B0.1', 'L', 'TODO & Ideen oben im Menü', 'Nächster Schritt, Fortschritt je Etappe und Ideenliste in der Mac-App.', TODO_STATUS.fertig),
  schritt('b0', 'B0.2', 'L', 'Originaltext fehlt', 'Umgesetzt: keine doppelte Auswertung mehr, max_tokens 16000, Diagnose im Belegprotokoll, Nachforderung im Rückfall. Abnahme am Gerät offen: griechischer Bon zeigt den Originaltext.', TODO_STATUS.laeuft),
  schritt('b0', 'B0.3', 'L', 'Liste springt beim Zusammenfassen', 'Umgesetzt: Scrollposition bleibt, geänderte Zeile leuchtet kurz auf. Abnahme am Mac offen.', TODO_STATUS.laeuft),
  schritt('b0', 'B0.4', 'L', 'Gerätetest-Reste Phase 2/3', 'PIN nach Neustart, Vordergrund, Sync-Rückfrage, Export, Hinweise am Gerät abhaken.'),
  schritt('b0', 'B0.5', 'M', 'Kompakteres Layout', 'Umgesetzt (nur CSS): Schrift 13px, dichtere Tabellen, Felder und Karten, schmaleres Menü. Sichtprüfung am Mac offen.', TODO_STATUS.laeuft),
  schritt('b0', 'B0.6', 'M', 'Linkes Menü neu ordnen und benennen', 'Vorschlag A freigegeben und umgesetzt: Erfassen, Buchungen, Auswerten, Planen, Einrichten. Abnahme am Mac offen.', TODO_STATUS.laeuft),
  schritt('b1', 'B1.1', 'L', 'Mehr Felder aus dem Bon', 'Umgesetzt: Uhrzeit, Adresse, Zahlart, Belegnummer, MwSt., Rabatt, Pfand, Einheit; in receipts[] gespeichert. Abnahme mit echtem Bon offen.', TODO_STATUS.laeuft),
  schritt('b1', 'B1.2', 'L', 'Grundpreis je Position', 'Umgesetzt: basePrice/formatBasePrice in desktop/core/unit-price.mjs, mit Tests.', TODO_STATUS.fertig),
  schritt('b1', 'B1.3', 'L', 'Kopfzeile zeigt die neuen Felder', 'Umgesetzt: Infozeile mit Uhrzeit, Zahlart, Adresse, Bon-Nr. sowie MwSt., Rabatt, Pfand. Abnahme am Mac offen.', TODO_STATUS.laeuft),
  schritt('b1', 'B1.4', 'M', 'Händler-Stamm mit Art des Geschäfts', 'Umgesetzt: catalog.merchants mit Aliassen, 23 Standardarten + eigene in den Einstellungen; Claude schlägt die Art vor, Auswahl im Kopf. Abnahme: Lidl beim 2. Bon erkannt.', TODO_STATUS.laeuft),
  schritt('b1', 'B1.5', 'L', 'Vorgabe-Kategorie aus der Art', 'Umgesetzt: Vorgabe-Kategorie je Art in den Einstellungen; belegt Positionen ohne Treffer vor. Abnahme am Mac offen.', TODO_STATUS.laeuft),
  schritt('b1', 'B1.6', 'M', 'Produktstamm mit Aliassen je Händler', 'Umgesetzt: catalog.products mit Originaltext je Händler; Treffer setzt Name und Kategorie. Abnahme am Mac offen.', TODO_STATUS.laeuft),
  schritt('b1', 'B1.7', 'M', 'Buchung je Kategorie', 'Umgesetzt: eine Buchung je Kategorie, Positionen bleiben im Beleg; Lernen aus den Positionen. Abnahme: Lidl-Bon ergibt 2 Buchungen.', TODO_STATUS.laeuft),
  schritt('b2', 'B2.1', 'L', 'Treffer Originaltext + Händler zuerst', 'Der stärkste Hinweis geht allen anderen Vorschlägen vor.'),
  schritt('b2', 'B2.2', 'M', 'Vertrauensstufen', 'sicher, wahrscheinlich, offen; Schwellwerte einstellbar.'),
  schritt('b2', 'B2.3', 'L', 'Korrekturen lernen', 'Jede Korrektur aktualisiert Händler, Produkt und Kategorie und setzt die Stufe zurück.'),
  schritt('b2', 'B2.4', 'M', 'Kontext an Claude', 'Bekannte Namen und Kategorien des Händlers werden mitgeschickt, keine Beträge oder Orte.'),
  schritt('b3', 'B3.1', 'M', 'Kopf zuerst, Gruppen nach Kategorie', 'Gleiche Produkte als eine Zeile, Originaltext darunter; nur Ausnahmen werden verschoben.'),
  schritt('b3', 'B3.2', 'L', 'Sichere Positionen eingeklappt', 'Nur Offenes und Wahrscheinliches ist sichtbar.'),
  schritt('b3', 'B3.3', 'M', 'Eingang links, Beleg rechts', 'Nach dem Buchen öffnet sich der nächste Beleg.'),
  schritt('b3', 'B3.4', 'M', 'Bonbild daneben', 'Zoombar, gleichzeitig mit der Liste.'),
  schritt('b3', 'B3.5', 'M', 'Tastatur, Mehrfachauswahl, Ziehen', 'Ein Bon ist ohne Maus buchbar.'),
  schritt('b3', 'B3.6', 'L', 'Restaurant-Modus', 'Eine Buchung, Positionen zur Info, Trinkgeld.'),
  schritt('b3', 'B3.7', 'L', 'Hilfen bei Abweichungen', 'Summe weicht ab – Pfand? mit Ein-Klick-Lösung.'),
  schritt('b3', 'B3.8', 'S', 'Position im Bonbild markieren', 'Die gewählte Zeile leuchtet im Bild.'),
  schritt('b4', 'B4.1', 'L', 'Zuhause festlegen', 'Einstellung, damit der Scan zu Hause nicht als Einkaufsort gilt.'),
  schritt('b4', 'B4.2', 'M', 'Filiale aus der Bon-Adresse', 'branches[] mit Geopunkt, Geokodierung auf dem Gerät.'),
  schritt('b4', 'B4.3', 'M', 'Standort beim Scan', 'Nur mit Freigabe, nicht Zuhause und nur zeitnah zum Einkauf.'),
  schritt('b4', 'B4.4', 'L', 'Filiale im Umkreis wiedererkennen', 'Der Stammbäcker ist vorbelegt.'),
  schritt('b5', 'B5.1', 'M', 'Auszug der Stammdaten fürs iPhone', 'Händler, Filialen, Produkte und letzte Preise im Sync.'),
  schritt('b5', 'B5.2', 'L', 'Letzte Händler als Knöpfe', 'Ein Tipp zum Händler.'),
  schritt('b5', 'B5.3', 'L', 'Vorbelegung aus dem Händler', 'Kategorie, Konto und üblicher Betrag: Eingabe mit zwei Tipps.'),
  schritt('b5', 'B5.4', 'M', 'Standort schlägt die Filiale vor', 'Vorschlag beim Öffnen im Geschäft.'),
  schritt('b6', 'B6.1', 'L', 'Preisverlauf je Produkt und Händler', 'Reine Funktion auf Grundpreisen, mit Tests.'),
  schritt('b6', 'B6.2', 'M', 'Preis-Check am iPhone', 'Produkt suchen: hier, anderswo, Unterschied; offline.'),
  schritt('b6', 'B6.3', 'S', 'Barcode am Regal', 'Gelernte Zuordnung EAN zu Produkt. Vorher Frage F3.'),
  schritt('b7', 'B7.1', 'M', 'Drilldown', 'Art, Händler, Filiale, Kategorie, Produkt. Vorher Frage F5.'),
  schritt('b7', 'B7.2', 'L', 'Zeitliche Auswertung', 'Wochentag, Uhrzeit, Häufigkeit je Händler.'),
  schritt('b7', 'B7.3', 'M', 'Persönliche Teuerung', 'Preisentwicklung des eigenen Warenkorbs je Monat.'),
  schritt('b7', 'B7.4', 'M', 'Warenkorb-Vergleich', 'Was der Warenkorb in einem anderen Geschäft gekostet hätte.'),
  schritt('b7', 'B7.5', 'S', 'Karte der Ausgaben', 'Ausgaben nach Ort mit Zeitfilter.'),
  { strand: 'b1', id: 'F1', kind: TODO_KIND.frage, status: TODO_STATUS.fertig, title: 'Altbestand umwandeln?', detail: 'Entschieden 12.12.: nichts umwandeln - es gibt nur einen Testbeleg, den Stefan löscht.' },
  { strand: 'b1', id: 'F4', kind: TODO_KIND.frage, status: TODO_STATUS.fertig, title: 'Geschäftsarten fest oder frei?', detail: 'Entschieden 12.12.: feste Startliste, in den Einstellungen erweiterbar; Claude wählt nur aus der Liste.' },
  { strand: 'b6', id: 'F3', kind: TODO_KIND.frage, status: TODO_STATUS.offen, title: 'Barcode wann?', detail: 'Barcode am Regal in Etappe 6 oder später (vor B6.3).' },
  { strand: 'b7', id: 'F5', kind: TODO_KIND.frage, status: TODO_STATUS.offen, title: 'Zwei Kategorie-Ebenen genug?', detail: 'Reicht die heutige Tiefe für die gewünschte Granularität (vor B7.1).' },
  {
    strand: 'account', id: 'C', status: TODO_STATUS.laeuft,
    title: 'Zentrale Signing-Konfiguration',
    detail: 'Signing.xcconfig ohne Team-ID, Signing.local.xcconfig (gitignoriert), XcodeGen auf Variablen, Entitlements mit Variablen, AppIdentifiers, Profile FREE und PAID, scripts/account/check-signing.sh.',
  },
  {
    strand: 'account', id: 'D', status: TODO_STATUS.offen,
    title: 'Datenuebernahme und Umzugspaket',
    detail: 'Container- und Keychain-Umzug fuer den Teamwechsel; Bundle-ID-Korrektur (de.sws.habitshealh.ios zu de.sws.habitshealth.ios); Token neu einloesen; Reihenfolge und Rueckweg dokumentieren.',
  },
  {
    strand: 'account', id: 'E', status: TODO_STATUS.offen,
    title: 'Release-Pipeline',
    detail: 'Developer ID, Hardened Runtime, Notarisierung, ExportOptions; Signaturpruefung in verify-release.sh; gemeinsame Release-Werkzeuge fuer beide Apps.',
  },
  {
    strand: 'account', id: 'F', status: TODO_STATUS.offen,
    title: 'DevKit-Konzept',
    detail: 'Wiederverwendbare Bausteine fuer eine dritte App: Huelle, Bridge, Datenzugriff, Tests.',
  },
  {
    strand: 'account', id: 'G', status: TODO_STATUS.offen,
    title: 'Go-live-Runbook',
    detail: 'Portal-Schritte, Reihenfolge, Pruefungen, Rueckweg und Freigabepunkte fuer den Teamwechsel.',
  },
  {
    strand: 'revolut', id: 'R1', status: TODO_STATUS.offen,
    title: 'Mehrwaehrungs-Umbuchung abbilden',
    detail: 'fromAmountCents und toAmountCents im Ledger darstellen koennen; der Import bucht Waehrungstauschzeilen bewusst nicht.',
  },
  {
    strand: 'revolut', id: 'R2', status: TODO_STATUS.offen,
    title: 'Materialisierung auf dem iPhone erweitern',
    detail: 'isDue kennt bisher nur daily, weekly und monthly; quarterly und halfyearly fehlen (offene Frage F12).',
  },
  {
    strand: 'revolut', id: 'R3', status: TODO_STATUS.offen,
    title: 'Zuordnung der Importzeilen',
    detail: 'In der echten Datei brauchen 925 Zeilen eine Kategorie und 12 Zeilen ein Gegenkonto; die Zuordnung erfolgt im Screen Muster zuordnen.',
  },
  {
    strand: 'revolut', id: 'F13', kind: TODO_KIND.frage, status: TODO_STATUS.offen,
    title: 'Waehrungstausch buchen?',
    detail: 'Das Ledger kann eine Mehrwaehrungs-Umbuchung abbilden (toAmountCents). Gebucht wird der Tausch weiterhin nicht (F7). Zum Buchen braeuchte es ein Konto je Waehrung (im Widerspruch zu F9) oder eine eigene Kontenwahl fuer die Tauschzeilen.',
  },
  {
    strand: 'revolut', id: 'F14', kind: TODO_KIND.frage, status: TODO_STATUS.offen,
    title: 'yearly auch auf dem iPhone materialisieren?',
    detail: 'isDue kennt jetzt quarterly und halfyearly. yearly bleibt laut Vertrag ein Desktop-Zusatz - der iPhone bucht jaehrliche Regeln nicht.',
  },
  {
    strand: 'account', id: 'Q2', kind: TODO_KIND.frage, status: TODO_STATUS.offen,
    title: 'Bundle-ID-Korrektur jetzt oder im Umzugspaket?',
    detail: 'Entschieden ist die Korrektur de.sws.habitshealh.ios zu de.sws.habitshealth.ios. Ausgefuehrt ist sie noch nicht: Container und Keychain werden beim Teamwechsel ohnehin neu vergeben (Teil D).',
  },
  {
    strand: 'account', id: 'F15', kind: TODO_KIND.frage, status: TODO_STATUS.offen,
    title: 'Apple-Frist: Portal-Schritte vor Teil D?',
    detail: 'Das kostenlose Profil laeuft am 18.12.2026 ab. Team-ID und App-IDs sind Portal-Schritte und liegen ausserhalb des Repositories.',
  },
  {
    strand: 'account', id: 'F16', kind: TODO_KIND.frage, status: TODO_STATUS.offen,
    title: 'Bundle-ID im DevDashboard-Skript auf die Konfiguration umstellen?',
    detail: 'Die Bundle-ID wird inzwischen aus desktop/config/Signing.xcconfig gelesen. Offen ist, ob das Skript darueber hinaus Version und Anzeigename aus der Konfiguration beziehen soll.',
  },
]);

/** Ideen: noch nicht eingeplant, werden bei Bedarf zu Schritten. */
export const TODO_IDEAS = Object.freeze([
  { id: 'I1', title: 'Ideen direkt in der App erfassen', detail: 'Heute ist diese Liste nur lesend und wird im Repository gepflegt.' },
  { id: 'I2', title: 'Sichere Stammbelege automatisch buchen', detail: 'Mit Tagesübersicht und Rückgängig, standardmäßig aus (Frage F2).' },
  { id: 'I3', title: 'Beleg mit vorhandener Buchung verknüpfen', detail: 'Abgleich mit Revolut-Importen, Dublettenschutz.' },
  { id: 'I4', title: 'Kosten je Beleg anzeigen', detail: 'Token aus der API-Antwort lokal protokollieren.' },
  { id: 'I5', title: 'Mehrwährung bei Auslandseinkäufen', detail: 'Währung und Kurs am Beleg.' },
  { id: 'I6', title: 'MwSt.-Auswertung je Satz', detail: 'Summen je Steuersatz.' },
  { id: 'I7', title: 'Kopplung mit PAKE statt 6-stelligem PIN', detail: 'Restrisiko R5 aus der Analyse vom 12.12.2026.' },
]);

/** Der naechste offene Schritt des Plans (ohne Fragen). */
export function naechsterSchritt() {
  const planStrands = TODO_STRANDS.filter(strand => strand.plan).map(strand => strand.id);
  for (const strandId of planStrands) {
    const item = TODO_ITEMS.find(row => row.strand === strandId && row.status !== TODO_STATUS.fertig && row.kind !== TODO_KIND.frage);
    if (item) return item;
  }
  return null;
}

/** Fortschritt eines Strangs: fertige und alle Schritte (ohne Fragen). */
export function fortschritt(strandId) {
  const items = TODO_ITEMS.filter(row => row.strand === strandId && row.kind !== TODO_KIND.frage);
  return { fertig: items.filter(row => row.status === TODO_STATUS.fertig).length, gesamt: items.length };
}

/** Die Punkte eines Strangs. */
export function todoItemsOf(strandId) {
  return TODO_ITEMS.filter(item => item.strand === strandId);
}

/** Die Straenge mit ihren Punkten. */
export function todoStrands() {
  return TODO_STRANDS.map(strand => ({ ...strand, items: todoItemsOf(strand.id) }));
}
