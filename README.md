# CashCount

Lokales **Kassenbuch** in drei Teilen: **PWA** fürs iPhone (`src/`), **Mac-App „CashCount Budget“** (`desktop/`) und **iOS-App** (`ios/`), die die PWA zeigt und Kassenbelege scannt und verschlüsselt an den Mac schickt. Komplett **offline**-fähig, Daten bleiben auf den Geräten und werden bei eingerichtetem Sync zusätzlich im eigenen privaten GitHub-Repository gespeichert. Kein eigenes Backend.

Stand und offene Punkte: [docs/ANALYSE-2026-12-12.md](docs/ANALYSE-2026-12-12.md).

**🔗 Live: https://globus69.github.io/CashCount/**
> In **Safari** öffnen → Teilen → **„Zum Home-Bildschirm"**. Danach läuft die App offline, Daten liegen lokal.
> Deployment automatisch via GitHub Pages (Workflow `.github/workflows/pages.yml`) bei jedem Push auf `master`.

- 📖 Konzept & Datenmodell: [docs/KONZEPT.md](docs/KONZEPT.md)
- 🗺️ Roadmap & Entscheidungen: [ITERATION.md](ITERATION.md)
- 🤖 Arbeitsanweisungen: [CLAUDE.md](CLAUDE.md)

## Native Mac-App

Die fertige Desktop-Erweiterung **CashCount Budget** enthält Budgets, Ziele, Prognosen, Umschläge, Erstattungen, Ausgaben-Zuordnung und Auswertungen. Sie synchronisiert privat über GitHub mit dem bestehenden iPhone-Kassenbuch. [Bedienung und Build](desktop/README.md) · [Prüfstand und App-Paket](desktop/release/PROJEKT-FORTSCHRITT.md) · [Persönlicher Selbsttest](desktop/SELBSTTEST.md).

## iOS: gleicher Kategoriebestand und Ortslernen

Mac und iOS gleichen Kategorien und Buchungen mit identischen IDs über `cashcount-data.json` ab. Neue v2-Importe werden auf iOS nicht mehr durch lokale CONFIG-Vorlagen umgebaut. Bei gleichzeitigen Änderungen wird ein vollständiger Stand bewusst gewählt oder der Sync ohne Write abgebrochen.

Unter **Erfassen → Standort merken & Auswahl vorbelegen** die Funktion aktivieren und die Standortfreigabe erteilen. Beim ersten Besuch einen Orts-/Geschäftsnamen eingeben (z. B. Lidl, Tankstelle, Bäckerei). Beim nächsten Besuch schlägt die App die letzte Kategorie, das Konto und die Notiz vor. **Betrag leer, Datum heute; Notiz rot bis zur Bearbeitung.** Mehrdeutige Orte bleiben auswählbar. Manuelles Erfassen funktioniert ohne Standort. Mit gespeicherten Ausgaben werden Koordinaten lokal und beim eingerichteten privaten Sync mit gespeichert.

Der aktuelle Stand liegt lokal und als [geprüftes iOS-Paket](<desktop/build/releases/20261209-complete/CashCount iOS.zip>) vor. Die bestehende Live-Adresse wurde bei diesem Abschluss nicht aktualisiert. Für GPS auf dem iPhone ist die HTTPS-Auslieferung und die persönliche Standortfreigabe nötig.

## Schnellstart (lokal testen)
```bash
cd src
python3 -m http.server 8080
# Browser: http://localhost:8080
```

## Auf dem iPhone installieren (Kurzfassung)
1. `src/` über HTTPS hosten (GitHub Pages / Netlify — kostenlos).
2. URL in **Safari** öffnen → Teilen → **„Zum Home-Bildschirm"**.
3. App startet im Vollbild und läuft danach offline; Daten liegen lokal.

Details: [docs/KONZEPT.md §6](docs/KONZEPT.md#6-installation-auf-dem-iphone-ohne-app-store--ohne-dev-account).

## Stack
Vanilla HTML/CSS/JS, kein Build-Step. PWA (Manifest + Service Worker), Speicher via IndexedDB. Geldbeträge intern als Cent-Integer.
