// Die Iterationsliste der Mac-App.
//
// Sie zeigt, was als Naechstes umgesetzt werden kann. Die Planung selbst wird
// im Repository festgehalten - ITERATION.md (Abschnitt "Neu") fuer den
// naechsten Auftrag, docs/ fuer die Details je Strang. Diese Liste ist die
// kurze Fassung fuer die Entscheidung in der App.
//
// Der Eintrag wird von Hand gepflegt (wie die Roadmap) und nie von der App
// gespeichert: die App liest nur.

export const TODO_UPDATED = '2026-12-11';

// Fragen sind offene Entscheidungen, keine Arbeitspakete: sie brauchen eine
// Antwort des Nutzers, bevor daraus eine Iteration wird.
export const TODO_KIND = Object.freeze({ punkt: 'Punkt', frage: 'Frage' });

export const TODO_STATUS = Object.freeze({
  offen: 'offen',
  laeuft: 'in Arbeit',
  fertig: 'fertig',
});

/** Die Straenge mit ihren offenen Punkten. */
export const TODO_STRANDS = Object.freeze([
  {
    id: 'receipts',
    title: 'Belegerfassung per Kamera (CashCount iOS)',
    summary: 'Kassenbelege fotografieren, per Claude API auslesen, Artikel einzeln erfassen: jede Position des Belegs wird eine eigene Buchung mit Produkt, Kategorie und Laden.',
    naechste: true,
  },
  {
    id: 'account',
    title: 'Apple-Entwicklerkonto: Umstieg auf das bezahlte Team',
    summary: 'Signing zentralisieren, Daten und Container umziehen, Release mit Signatur und Notarisierung.',
    naechste: false,
  },
  {
    id: 'revolut',
    title: 'Revolut-CSV-Import: Restarbeiten',
    summary: 'Der Import ist fertig; offen sind Mehrwaehrung, Materialisierung und die Zuordnung der Zeilen.',
    naechste: false,
  },
]);

/** Die einzelnen Punkte je Strang. */
export const TODO_ITEMS = Object.freeze([
  {
    strand: 'receipts', id: 'Voraussetzung', status: TODO_STATUS.offen,
    title: 'Native iOS-Huelle (WKWebView + CashCountKit)',
    detail: 'Die native CashCount-iOS-App ist Phase 1 und steht im Repository noch aus. R2 und R3 setzen sie voraus; im Repo liegt bisher nur die PWA (src/).',
  },
  {
    strand: 'receipts', id: 'R1', status: TODO_STATUS.offen,
    title: 'Datenmodell + Vertrag + Migration + Tests',
    detail: 'products[], receipts[] und receiptItems[] additiv; Vertrag und Version nachziehen; iPhone und Mac erhalten die neuen Felder verlustfrei. Vor der Umsetzung docs/receipts/DATENMODELL.md zeigen und auf Freigabe warten.',
  },
  {
    strand: 'receipts', id: 'R2', status: TODO_STATUS.offen,
    title: 'ReceiptExtractor + Claude-Client in CashCountKit',
    detail: 'Protokoll ReceiptExtractor, erste Implementierung ClaudeReceiptExtractor (Messages API, Bild plus Tool-Use mit JSON-Schema). API-Key nur in der Keychain (eigener Eintrag, ThisDeviceOnly), Eingabe in den Einstellungen. Modellnamen und API-Details in docs.claude.com pruefen. Mit 3 bis 5 Beispielfotos einen echten Probelauf zeigen.',
  },
  {
    strand: 'receipts', id: 'R3', status: TODO_STATUS.offen,
    title: 'Kamera/Import, Bildaufbereitung, lokale Ablage, Warteschlange',
    detail: 'VNDocumentCameraViewController (mehrseitig, entzerrt) oder Mediathek und Teilen-Menue; Bild auf hoechstens ca. 1600 px lange Kante, JPEG, nur lokal im App-Group-Container (receipts/). Offline-Warteschlange mit sichtbarem Status und Wiederholung mit Backoff.',
  },
  {
    strand: 'receipts', id: 'R4', status: TODO_STATUS.offen,
    title: 'Pruefbildschirm, Summenpruefung, Lernen der Zuordnungen',
    detail: 'Foto und Positionen nebeneinander oder umschaltbar; jede Position bearbeitbar (Name, Kategorie, Menge, Preis, Produkt zusammenfuehren); Abweichung zur Belegsumme deutlich anzeigen (Toleranz 1 Cent je Position); jede Korrektur als Zuordnung speichern.',
  },
  {
    strand: 'receipts', id: 'R5', status: TODO_STATUS.offen,
    title: 'Verknuepfung mit Buchungen, Dublettenschutz',
    detail: 'Passende bestehende Buchung suchen (Betrag, Datum plus/minus 2 Tage, Konto; einbezieht die Revolut-Importe). Treffer: Beleg anhaengen. Kein Treffer: neue Buchung vorschlagen (Bar oder Karte nach paymentMethod). Nie doppelt buchen.',
  },
  {
    strand: 'receipts', id: 'R6', status: TODO_STATUS.offen,
    title: 'Auswertung als reine Funktionen in desktop/core',
    detail: 'Ausgaben nach Produktkategorie, Preisverlauf je Produkt und Laden, haeufigste Produkte, Preissteigerungen, Belege ohne Buchung und Buchungen ohne Beleg; Anzeige auf Mac und iPhone; Tests.',
  },
  {
    strand: 'receipts', id: 'R7', status: TODO_STATUS.offen,
    title: 'Abnahme',
    detail: 'Kosten pro Beleg protokollieren (Token aus der API-Antwort, nur lokal), Kurzbericht, geaenderte Dateien, offene Fragen, Kostenschaetzung pro Beleg.',
  },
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

/** Die Punkte eines Strangs. */
export function todoItemsOf(strandId) {
  return TODO_ITEMS.filter(item => item.strand === strandId);
}

/** Die Straenge mit ihren Punkten. */
export function todoStrands() {
  return TODO_STRANDS.map(strand => ({ ...strand, items: todoItemsOf(strand.id) }));
}
