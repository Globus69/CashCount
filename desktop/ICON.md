# macOS-App-Icon

Quelle: `src/icons/icon-512.png` (unverändert, 512 × 512 Pixel, bestehendes CashCount-Motiv).

Erzeugtes Artefakt: `desktop/assets/CashCountBudget.icns` (zehn Standard-Repräsentationen von 16 × 16 bis 1024 × 1024 Pixel). Die 1024er-Darstellung wird aus der 512er-Quelle hochskaliert; es gibt dafür keine höher aufgelöste Originalgrafik.

Neu erzeugen und prüfen: `desktop/scripts/make-icon.sh`. Das Skript kontrolliert PNG-Format und Größen, packt die ICNS-Datei und prüft sie durch Entpacken mit `iconutil` samt erneuter Größenkontrolle. Es startet keine App.

Für T8: `desktop/assets/CashCountBudget.icns` als `Contents/Resources/CashCountBudget.icns` ins finale App-Bundle kopieren; in `Contents/Info.plist` `CFBundleIconFile` auf `CashCountBudget.icns` setzen. Das native Build-Skript gehört T8 und wird hier nicht geändert.
