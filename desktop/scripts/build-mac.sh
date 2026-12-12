#!/bin/zsh
set -euo pipefail

project_root="${0:A:h:h:h}"
desktop_root="$project_root/desktop"
# Das Ausgabeverzeichnis ist ueberschreibbar: der DevDashboard-Build schreibt
# in einen Zwischenordner und laesst desktop/build unberuehrt.
build_root="${CASHCOUNT_BUILD_ROOT:-$desktop_root/build}"
app="$build_root/CashCount Budget.app"
stub=0
check_only=0
case "${1:-}" in
  --compile-stub) stub=1 ;;
  # Nur die UI-Modul-Vorprüfung ausführen (kein Build, keine Schreibzugriffe).
  --check-ui-modules) check_only=1 ;;
  # Abweichendes Ausgabeverzeichnis (Dashboard-Build).
  --build-root)
    shift
    build_root="$1"
    app="$build_root/CashCount Budget.app"
    ;;
esac
# Erst nach der Argumentauswertung: der Ausgabeordner kann abweichen.
resources="$app/Contents/Resources/Desktop"
if (( ! stub )) && [[ ! -f "$desktop_root/index.html" ]]; then
  print -u2 'desktop/index.html fehlt; für eine reine Host-Prüfung --compile-stub verwenden.'
  exit 2
fi
if (( ! stub )) && [[ ! -f "$desktop_root/ui/main.mjs" ]]; then
  print -u2 'desktop/ui/main.mjs fehlt; die Oberfläche ist noch nicht bundelbar.'
  exit 2
fi
if (( ! stub )); then
  # Relative Importe aus ui/main.mjs ('./x.mjs' und '../core/x.mjs') prüfen.
  # Nur grep/sed aus dem Basissystem; fehlt ein Werkzeug oder wird nichts
  # gefunden, bricht das Skript hart ab, statt die Prüfung still zu überspringen.
  for tool in grep sed; do
    if ! command -v "$tool" >/dev/null 2>&1; then
      print -u2 "UI-Modulprüfung nicht möglich: Werkzeug '$tool' fehlt."
      exit 2
    fi
  done
  module_status=0
  module_list="$(grep -oE "['\"]\\.\\.?/[^'\"]+\\.mjs['\"]" "$desktop_root/ui/main.mjs")" || module_status=$?
  if (( module_status > 1 )); then
    print -u2 "UI-Modulprüfung fehlgeschlagen: grep Exit $module_status."
    exit 2
  fi
  ui_modules=(${(f)"$(print -r -- "$module_list" | sed -e "s/^['\"]//" -e "s/['\"]\$//")"})
  if (( ${#ui_modules} == 0 )); then
    print -u2 'UI-Modulprüfung: keine relativen .mjs-Importe in ui/main.mjs gefunden.'
    exit 2
  fi
  for module in $ui_modules; do
    if [[ ! -f "$desktop_root/ui/$module" ]]; then
      print -u2 "UI-Modul fehlt: $module"
      exit 2
    fi
  done
  print "UI-Modulprüfung: ${#ui_modules} Importe vorhanden."
  if (( check_only )); then exit 0; fi
fi

mkdir -p "$build_root/ModuleCache"
cat > "$build_root/.gitignore" <<'IGNORE'
*
!.gitignore
IGNORE
rm -rf "$app" "$build_root/CashCount Budget.zip"
mkdir -p "$app/Contents/MacOS" "$resources"
icon="$desktop_root/assets/CashCountBudget.icns"
[[ -f "$icon" ]] || { print -u2 "App-Icon fehlt: $icon"; exit 2; }
cp "$icon" "$app/Contents/Resources/CashCountBudget.icns"

xcrun swiftc -swift-version 5 -O -module-cache-path "$build_root/ModuleCache" \
  "$desktop_root/native/Storage.swift" \
  "$desktop_root/native/NativeError.swift" \
  "$desktop_root/native/BridgeBootstrap.swift" \
  "$desktop_root/native/BridgeValidation.swift" \
  "$desktop_root/native/LocalHTTPServer.swift" \
  "$desktop_root/native/GitHubTransport.swift" \
  "$desktop_root/native/Host.swift" \
  "$desktop_root/native/Receipts.swift" \
  "$desktop_root/native/ReceiptTransfer.swift" \
  "$desktop_root/native/CashCountKit/Sources/CashCountKit/"*.swift \
  "$desktop_root/native/main.swift" \
  -o "$app/Contents/MacOS/CashCountBudget"

if (( stub )); then
  cat > "$resources/index.html" <<'HTML'
<!doctype html><html lang="de"><meta charset="utf-8"><title>CashCount Budget – Host-Prüfung</title><body>Host-Prüfung: Die Budget-Oberfläche ist noch nicht gebündelt.</body></html>
HTML
else
  cp "$desktop_root/index.html" "$resources/index.html"
  ditto "$desktop_root/ui" "$resources/ui"
  ditto "$desktop_root/core" "$resources/core"
  [[ ! -f "$desktop_root/config.mjs" ]] || cp "$desktop_root/config.mjs" "$resources/config.mjs"
  while IFS= read -r module; do node --check "$module"; done < <(find "$resources" -name '*.mjs' -type f)
  python3 - "$desktop_root" "$resources" <<'PY'
from pathlib import Path
import hashlib, sys
source, bundle = map(Path, sys.argv[1:])
expected = {str(p.relative_to(source)) for group in ('ui', 'core') for p in (source/group).rglob('*') if p.is_file()}
expected |= {'index.html'}
if (source/'config.mjs').is_file(): expected.add('config.mjs')
actual = {str(p.relative_to(bundle)) for p in bundle.rglob('*') if p.is_file()}
if expected != actual: raise SystemExit(f'Ressourcenmanifest fehlerhaft: fehlt {sorted(expected-actual)}, extra {sorted(actual-expected)}')
for name in expected:
    if hashlib.sha256((source/name).read_bytes()).digest() != hashlib.sha256((bundle/name).read_bytes()).digest():
        raise SystemExit(f'Ressource weicht ab: {name}')
print(f'Ressourcenmanifest: {len(expected)} Dateien exakt')
PY
fi

# Die Kennungen kommen aus der Konfiguration: eine Quelle je Identifier.
# Die Team-ID steht nie hier - sie steht in Signing.local.xcconfig (gitignoriert).
config_file="$desktop_root/config/Signing.xcconfig"
resolve_config() { python3 "$desktop_root/scripts/account/xcconfig_value.py" "$config_file" "$1"; }
bundle_id=$(resolve_config PRODUCT_BUNDLE_IDENTIFIER)
marketing_version=$(resolve_config MARKETING_VERSION)
build_version=$(resolve_config CURRENT_PROJECT_VERSION)
if [[ -z "$bundle_id" || -z "$marketing_version" || -z "$build_version" ]]; then
  print -u2 "Die Signing-Konfiguration ($config_file) liefert keine vollstaendigen Kennungen."
  exit 2
fi

cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>CashCount Budget</string>
<key>CFBundleDisplayName</key><string>CashCount Budget</string>
<key>CFBundleIdentifier</key><string>$bundle_id</string>
<key>CFBundleVersion</key><string>$build_version</string>
<key>CFBundleShortVersionString</key><string>$marketing_version</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleExecutable</key><string>CashCountBudget</string>
<key>CFBundleIconFile</key><string>CashCountBudget.icns</string>
<key>LSMinimumSystemVersion</key><string>12.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
<key>NSLocalNetworkUsageDescription</key><string>CashCount sucht das iPhone im lokalen Netz, um aufgenommene Belege zu empfangen.</string>
<key>NSBonjourServices</key><array><string>_cc-receipts._tcp</string></array>
</dict></plist>
PLIST

plutil -lint "$app/Contents/Info.plist"
# Die Entitlements sind konfiguriert (desktop/config/CashCount.entitlements).
# Die Signatur selbst ist Teil E (Developer ID, Hardened Runtime, Notarisierung).
codesign --force --sign - --entitlements "$desktop_root/config/CashCount.entitlements" "$app"
codesign --verify --strict "$app"
ditto -c -k --norsrc --keepParent "$app" "$build_root/CashCount Budget.zip"
(
  cd "$build_root"
  find 'CashCount Budget.app' -type f -print | LC_ALL=C sort | while IFS= read -r file; do shasum -a 256 "$file"; done
  shasum -a 256 'CashCount Budget.zip'
) > "$build_root/SHA256SUMS.txt"
print "Fertig: $app"
print "ZIP: $build_root/CashCount Budget.zip"
