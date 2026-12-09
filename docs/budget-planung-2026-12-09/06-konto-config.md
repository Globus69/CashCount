# Ein zusätzliches Konto per Konfiguration – Analyse und Plan

Stand: 09.12.2026. Nur Planung für private, nichtkommerzielle Nutzung; keine Änderung an App, Konfiguration oder Datenbestand.

## Ergebnis

Ein **neues** Konto lässt sich bereits durch einen weiteren Eintrag in `CONFIG.accounts.list` von `src/js/config.js` anlegen. `DB.ensureSeed(CONFIG)` wird beim App-Start ausgeführt und ergänzt fehlende Konten einzeln. Für die einmalige, bewusst benannte Ergänzung ist keine Codeänderung nötig. Die Kontodaten liegen danach in IndexedDB; die Config ist eine Vorgabe für neue Konten, keine laufende Synchronisierung von Namen oder Anfangsbeständen.

Synthetisches Beispiel **nur zur Illustration**, nicht in `config.js` eintragen:

```js
accounts: {
  list: [
    // Die vier vorhandenen Einträge bleiben exakt wie bisher stehen.
    { name: "Beispielkonto Privat", startEuro: 0.00 },
  ],
  // Der bestehende default-Wert bleibt exakt wie bisher.
}
```

In der echten Datei wird **nur** der neue Objekteintrag zusätzlich in die vorhandene Liste gesetzt; das Beispiel ist kein vollständiger Ersatz der Liste. `startEuro` ist eine Euro-Zahl, beim Seed wird daraus per `Math.round(startEuro * 100)` ein Cent-Wert. Der tatsächliche Anfangsbestand wird erst nach Entscheidung und Prüfung gesetzt; hier ist keiner angegeben.

## Bestehendes Verhalten, durch Code belegt

| Aspekt | Befund | Quelle |
| --- | --- | --- |
| Schema | Ein Config-Konto hat `name` und `startEuro`; `accounts.default` benennt das Vorgabekonto. Config-Einträge haben keine `id`. | `src/js/config.js`, Abschnitt `accounts` |
| Seed | `ensureSeed` vergleicht jeden Config-Namen mit den gespeicherten Kontonamen. Fehlt er, legt es ein Konto mit neuer UUID, Startwert in Cent, nächster Reihenfolge und `archived: false` an. | `src/js/db.js:133–149` |
| Bestandsschutz beim normalen Start | Für einen vorhandenen Namen wird kein Konto geschrieben. Die bestehende ID, der Anfangsbestand, Archivstatus und die Reihenfolge werden dabei nicht geändert. Transaktionen und Transfers werden vom Konto-Seed nicht angefasst. | `src/js/db.js:139–149` |
| Standardkonto | Eine gültige gespeicherte `settings.defaultAccountId` bleibt bestehen. Nur bei fehlender/ungültiger ID wird anhand von `accounts.default` oder dem ersten Konto eine neue Vorgabe gesetzt. | `src/js/db.js:150–166`; `src/js/app.js:102–106` |
| Initialisierung | App-Start: erst Seed, dann optionaler Geräte-Sync, dann Laden des App-Status. | `src/js/app.js:1201–1224` |
| Backup | JSON-Export enthält Settings, Konten, Transaktionen, Transfers und Regeln. Import löscht die Stores und ersetzt sie durch Backup-Daten; anschließend läuft der Seed erneut. | `src/js/db.js:237–271` |
| Sync | Push exportiert den ganzen DB-Bestand. Pull importiert den ganzen Remote-Bestand und seedet danach aus der lokalen Config. | `src/js/sync.js:71–90` |

## Grenzen und Risiken

- **Namensabgleich:** `x.name === a.name` ist exakt und unterscheidet Groß-/Kleinschreibung, Leerzeichen und Unicode-Schreibweisen. Ein abweichend geschriebener vorhandener Name wird als neues Konto behandelt. Eine Umbenennung in der Config benennt ein bestehendes Konto **nicht** um, sondern kann ein zweites Konto mit neuer ID und neuem Startwert anlegen. Das ursprüngliche Konto und seine Buchungen bleiben bestehen.
- **Duplikate:** Ein bereits gespeichertes Konto mit demselben Namen wird übersprungen, auch wenn es archiviert ist. Doppelte neue Namen *innerhalb der Config-Liste* können dagegen beim selben Seed mehrfach angelegt werden: Die lokale `accounts`-Liste wird während der Schleife nicht ergänzt. Eindeutigkeit wird weder in der Config noch im DB-Schema erzwungen.
- **IDs und Referenzen:** Config-Einträge besitzen keine feste ID; der Seed generiert eine UUID. Eine nachträglich ergänzte `id` in der Config würde derzeit ignoriert. Für das neue Konto darf daher keine bestehende ID wiederverwendet werden. Eine fehlende `accountId` in alten Transaktionen wird in der App dem aktuellen Standardkonto zugeordnet; ein Wechsel der Vorgabe könnte solche Altbuchungen rechnerisch verschieben. Ein Konto ohne gültige ID in einem Backup ist über den `accounts`-Store mit `keyPath: 'id'` nicht zuverlässig importierbar. Der Import prüft Referenzen der Buchungen, Transfers und Regeln nicht durchgängig.
- **Startwert:** `(a.startEuro || 0)` behandelt `0`, leeren String und andere falsy Werte als null. Negative Werte und numerische Strings werden implizit verarbeitet; ungültige Strings können `NaN` erzeugen, `Infinity` und Zahlen außerhalb sicherer Cent-Integer sind nicht abgefangen. Ein geänderter Config-Startwert überschreibt einen vorhandenen DB-Wert nicht. Anfangsbestände müssen fachlich von späteren Buchungen/Transfers getrennt bleiben.
- **Backup und Sync:** Ein regulärer Seed erhält bestehende Konten, aber ein Backup-Import oder Sync-Pull ersetzt vorher den **gesamten** lokalen Bestand. Ein älterer Stand kann deshalb IDs, Startbestände, Archivstatus, Transaktionen und die gespeicherte Vorgabe ändern oder entfernen; der anschließende Seed stellt nur fehlende Config-Namen als neue Konten her. Eine direkt durch Config erzeugte Kontoergänzung ruft `Sync.markDirty()` nicht auf. Bei aktivem Sync wird sie daher nicht zwingend sofort hochgeladen; ein späterer Pull kann sie mit neuer UUID erneut erzeugen. Geräte mit unterschiedlichem Config-Stand können so unterschiedliche IDs für denselben Namen erhalten. Konfliktentscheidung und Backup-Vergleich bleiben vor einer späteren Umsetzung wichtig.
- **Altdaten-Migration:** Hat `settings` noch einen globalen v1-`startBalanceCents`, addiert `ensureSeed` diesen zum Default-Konto. Die Zusage „bestehende Anfangsbestände unverändert“ setzt daher einen bereits migrierten v2-Bestand voraus.

## Geplanter sicherer Ablauf nach Freigabe

1. Vor der Änderung den vorhandenen Config-Block und den tatsächlichen Kontobestand ausschließlich anhand zulässiger, synthetischer Testdaten oder nach separater Freigabe für echte Daten abgleichen; Name des neuen Kontos eindeutig festlegen. Keine echten Namen oder Beträge in Planungsunterlagen übernehmen.
2. Genau einen neuen Listeneintrag mit eindeutigem Namen und validem Startwert hinzufügen. Die vier vorhandenen Listeneinträge und `accounts.default` bytegleich belassen. Keine bestehenden Konten umbenennen oder löschen.
3. Vor produktiver Nutzung einen vollständigen Backup- und Sync-Wechsel mit geeigneten Testdaten prüfen. Bei späterer Umsetzung die Konto-ID nach erstem Seed stabil halten und auf allen Geräten denselben Bestand übernehmen.

## Minimale Verbesserungen für robuste Umsetzung

Für die **einfache Ergänzung eines eindeutig neuen Kontos** ist keine Änderung am App-Code erforderlich. Wenn die Erhaltung auch bei Fehleingaben, mehreren Geräten und Wiederherstellungen garantiert werden soll, sind vor einer produktiven Änderung diese kleinen Schutzmaßnahmen sinnvoll:

1. Vor dem Seed alle Config-Konten prüfen: nichtleerer, getrimmter und eindeutiger Name; numerischer, endlicher `startEuro` mit höchstens zwei Dezimalstellen und sicherem Cent-Integer. Bei Fehlern den Seed abbrechen, statt Teilkonten anzulegen.
2. Nach jeder Neuanlage die lokale Namensliste sofort aktualisieren oder vorab deduplizieren. Den Namen nicht als dauerhafte Identität für Umbenennungen behandeln; vorhandene IDs und Referenzen explizit erhalten.
3. Den Seed so auswerten, dass eine neue Kontoanlage als lokale Sync-Änderung markiert wird. Für mehrere Geräte die ID-Übernahme aus Backup/Sync und Konfliktfälle mit synthetischen Daten prüfen, bevor die Ergänzung live geht.
4. Vor Import/Pull Schema, eindeutige Konto-IDs, Referenzen und Default-ID validieren und eine Wiederherstellung nur mit überprüfbarem, vollständigem Stand durchführen; andernfalls kann ein vollständiger Replace die Erhaltungskriterien nicht erfüllen.

## Abnahmekriterien für eine spätere Implementierung

- Genau ein zusätzliches aktives Konto erscheint mit eigener neuer ID und korrekt in Cent umgerechneter, validierter Vorgabe; erneute Starts erzeugen kein weiteres Konto.
- Bar, Sparda, Revolut und Mercedes behalten jeweils ID, Namen, Anfangsbestand, Archivstatus, Reihenfolge und alle zugeordneten Transaktionen, Transfers und Regeln. `settings.defaultAccountId` bleibt identisch.
- Konto-Namenskollisionen, Umbenennungsversuche, doppelte Config-Namen, fehlende IDs und ungültige Startwerte führen zu klarer Ablehnung oder definierter Behandlung ohne Änderungen am bestehenden Bestand.
- Backup-Roundtrip und Sync-Pull/-Push mit synthetischen Daten bewahren alle genannten Werte und Referenzen. Bei Konflikten erfolgt kein stiller Datenverlust.

## Prüfung dieser Analyse

Quellcode und Projektdokumente wurden lesend geprüft. Keine App- oder Finanzdaten wurden geöffnet, keine Config und kein Quellcode geändert. Die aufgeführten Wirkungen sind Codeanalyse, **kein** durchgeführter Produkttest. Für diesen Plan sind statische Syntax- und Dokumentprüfungen ausreichend; Backup- und Gerätetests gehören erst zur freigegebenen Umsetzung.
