#!/bin/zsh
# Baut die native iOS-Huelle (Paket R8a).
#
# Das Xcode-Projekt wird aus ios/project.yml erzeugt (XcodeGen) und danach mit
# xcodebuild gebaut. Standardmaessig fuer den Simulator und ohne Signatur - so
# laeuft der Build ohne Team-ID. Mit --run wird die App zusaetzlich im
# Simulator installiert und gestartet.
set -euo pipefail

project_root="${0:A:h:h:h}"
ios_root="$project_root/ios"
build_root="${CASHCOUNT_IOS_BUILD_ROOT:-$ios_root/build}"
run=0
test=0
for argument in "$@"; do
  case "$argument" in
    --run) run=1 ;;
    --test) test=1 ;;
  esac
done

command -v xcodegen >/dev/null 2>&1 || { print -u2 'XcodeGen fehlt (brew install xcodegen).'; exit 2; }
command -v xcodebuild >/dev/null 2>&1 || { print -u2 'xcodebuild fehlt (Xcode Command Line Tools).'; exit 2; }

mkdir -p "$build_root"
# Der Build-Ordner ignoriert sich selbst - wie desktop/build.
cat > "$build_root/.gitignore" <<'IGNORE'
*
!.gitignore
IGNORE

cd "$ios_root"
xcodegen generate --spec "$ios_root/project.yml" --project "$ios_root"

xcodebuild \
  -project "$ios_root/CashCountiOS.xcodeproj" \
  -scheme CashCountiOS \
  -configuration Debug \
  -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$build_root/DerivedData" \
  CODE_SIGNING_ALLOWED=NO \
  build

if (( test )); then
  xcodebuild \
    -project "$ios_root/CashCountiOS.xcodeproj" \
    -scheme CashCountiOS \
    -configuration Debug \
    -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
    -derivedDataPath "$build_root/DerivedData" \
    CODE_SIGNING_ALLOWED=NO \
    test
fi

app_path="$build_root/DerivedData/Build/Products/Debug-iphonesimulator/CashCount.app"
[[ -d "$app_path" ]] || { print -u2 "Die App wurde nicht gebaut: $app_path fehlt."; exit 2; }
print "Gebaut: $app_path"

if (( run )); then
  udid=$(python3 - <<'PY'
import json, subprocess
daten = json.loads(subprocess.run(['xcrun','simctl','list','devices','available','-j'],
                                 capture_output=True, text=True, check=True).stdout)
for geraete in daten.get('devices', {}).values():
    for g in geraete:
        if g.get('name','').startswith('iPhone') and g.get('isAvailable'):
            print(g['udid']); raise SystemExit
PY
)
  [[ -n "$udid" ]] || { print -u2 'Kein verfuegbarer iPhone-Simulator gefunden.'; exit 2; }
  xcrun simctl bootstatus "$udid" -b >/dev/null 2>&1 || xcrun simctl boot "$udid" || true
  xcrun simctl install "$udid" "$app_path"
  xcrun simctl launch "$udid" de.sws.cashcount.ios
  print "Gestartet im Simulator ($udid): de.sws.cashcount.ios"
fi
