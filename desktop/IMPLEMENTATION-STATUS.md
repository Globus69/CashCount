# CashCount · Integrationsstand

**10.12.2026 · F01–F17 lokal technisch abgeschlossen.** Persönliche GUI-/GPS-/Zwei-Geräte-Freigabe und Live-Veröffentlichung offen. Aktuelle Belege: [Projektfortschritt](release/PROJEKT-FORTSCHRITT.md), [Checkliste](release/RELEASE-CHECKLIST.md), [Prüfbericht](build/verify/final-20261210-matrix/report.json).

Die native WebKit-Shell öffnet mit „Erfassen“ und navigiert außerdem zu Budget, Verteilung, Ausgaben, Auswertungen, Zielen, Planung, Umschlägen, Erstattungen und Einstellungen. Leere Daten führen zu bewusstem Einrichten/Import/Sync. Buchungen samt Metadaten werden erst nach erfolgreicher nativer Speicherung veröffentlicht; Fehler erhalten den Entwurf. Kein Browser-Datenbank-Fallback.

Der Screen **„Verteilung“** verteilt den verfügbaren Monatsbetrag auf Bereiche, Rücklagen sowie dauernde und wiederkehrende Ausgaben und zeigt die Planung in vier Reitern: **Verteilung** (Bereiche, gestapelter Balken, nicht Verplantes), **Monats-Matrix** (Bereich × Monat, Plan/Ist), **Prioritäts-Matrix** (Kostenart × Muss/Soll/Kann) und **Jahr** (Jahresplanung aus einem Monat). Bearbeiten, Vorschläge, Übernahme aus dem Vormonat und die Jahresplanung laufen über `core/distribution-edit.mjs` und `core/distribution-year.mjs`. Es ist reine Planung: keine Buchung, kein Kontostand, kein Eingriff in das mobile Ledger. Allokationen sind reine Planmarkierungen; Priorität und Kostenart bleiben „nicht gesetzt“, bis sie ausdrücklich gewählt werden.

Unter Einstellungen kalibriert eine bestätigte Vorschau den Kontostand zum Beginn eines gewählten Starttags. Der Ledger-Anfangsbestand verrechnet frühere Buchungen/Transfers; `budget.calibrations` hält den datierten Beleg. Historische Buchungen bleiben erhalten. Zusatzkonten sind danach mit ihrer ursprünglichen Konfiguration erneut ladbar.

Mac und iOS teilen Kategorie-Records und Buchungen in `cashcount-data.json`. Die iOS-PWA importiert v2 atomar und lässt diesen Bestand beim Neustart unverändert, statt CONFIG-Kategorien nachzuerzeugen. Kategorien ohne Gruppe bleiben sichtbar. Konflikte verlangen eine ausdrückliche Standwahl oder Abbruch; Änderungen während des Uploads bleiben ausstehend.

Optionales iOS-Ortslernen speichert `transactions[].place` nach Standortfreigabe. Am wiedererkannten Ort werden letzte Kategorie, Konto, Typ, Ort und Notiz vorgeschlagen; Betrag bleibt leer, Datum heute. Die Notiz erscheint rot, bis sie bearbeitet wird. Ohne nutzbare Position bleiben manuelle Eingabe und Speichern verfügbar. Desktop-Ausgaben/Auswertungen nutzen den synchronisierten Ortsnamen als Vorgabe; explizite `annotations[]` haben Vorrang. GPS-Tests verwenden ausschließlich simulierte Koordinaten.

Der private GitHub-Sync behält getrennte Ledger-v2-/Budgetdateien. Repositorygebundene Checkpoints und Recovery-Journal sichern Teilabschluss und Wiederaufnahme; Konfliktwahl ist an SHAs gebunden. `partial`, Abbruch und Fehler werden nie als vollständiger Erfolg gemeldet. Zugangsdaten gehören nicht in Root oder Backups.

**Prüfstand:** Node 490/490, Native 484 Assertions einschließlich Journal, Release-Verifikation PASS mit allen neun Checks. Regulärer Build, Quellpaket (146 Quellen) und Release-Freeze `20261210-matrix` sind erstellt. Mobile Änderungen sind durch ein exaktes Hashmanifest begrenzt; Workflows und Live-Deployment bleiben unberührt.
