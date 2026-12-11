#!/bin/zsh
# DevDashboard-Aktualisierung für CashCount Budget (Katalog-ID: cashcount-budget).
#   --fingerprint : Quellstand als sha256 (eine Zeile), ohne Build.
#   (ohne Argument): bauen und nach <Projekt>/build/CashCount Budget.app installieren.
set -euo pipefail

project="$(cd "$(dirname "$0")/.." && pwd -P)"
catalog_id="cashcount-budget"
app_name="CashCount Budget"
exe_name="CashCountBudget"
bundle_id="de.sws.cashcount.budget"

# Alles, was in die App eingeht (siehe desktop/scripts/build-mac.sh).
rel_paths=(
  desktop/index.html
  desktop/config.mjs
  desktop/ui
  desktop/core
  ':(glob)desktop/native/*.swift'
  desktop/assets/CashCountBudget.icns
  desktop/scripts/build-mac.sh
)

fingerprint() {
  cd "$project"
  {
    git rev-parse HEAD
    git diff HEAD --binary -- "${rel_paths[@]}"
    git ls-files --others --exclude-standard -z -- "${rel_paths[@]}" \
      | LC_ALL=C sort -z \
      | while IFS= read -r -d '' f; do
          print -r -- "$f $(shasum -a 256 < "$f" | cut -d' ' -f1)"
        done
  } | shasum -a 256 | cut -d' ' -f1
}

if [[ "${1:-}" == "--fingerprint" ]]; then
  fingerprint
  exit 0
fi

fail() { print -r -- "$1"; exit "${2:-1}"; }

# 1. Läuft die App (irgendeine Kopie)?
if pgrep -x "$exe_name" >/dev/null 2>&1 || pgrep -f "${app_name}.app/Contents/MacOS/${exe_name}" >/dev/null 2>&1; then
  fail "$app_name läuft noch. Bitte die App beenden und die Aktualisierung erneut starten." 3
fi

install_dir="${DASHBOARD_UPDATE_INSTALL_DIR:-$project/build}"
manifest="${DASHBOARD_UPDATE_MANIFEST:-$HOME/Library/Application Support/DevDashboard/updates/$catalog_id.json}"
stamp="$(date +%Y%m%dT%H%M%S)"
final="$install_dir/$app_name.app"

source_fp="$(fingerprint)"
[[ "$source_fp" =~ '^[0-9a-f]{64}$' ]] || fail "Quellstand konnte nicht ermittelt werden."

# 2. Vorhandenes Build-Skript (desktop/scripts/build-mac.sh) verwenden. Es schreibt fest nach
#    <Wurzel>/desktop/build und löscht dort die alte App; deshalb läuft es in einer Arbeitskopie
#    der App-Quellen in einem Zwischenordner, das bestehende desktop/build bleibt unberührt.
work="$(mktemp -d "${TMPDIR:-/tmp}/cashcount-update.XXXXXX")"
mkdir -p "$work/desktop/scripts" "$work/desktop/assets" "$work/desktop/native"
cp "$project/desktop/scripts/build-mac.sh" "$work/desktop/scripts/build-mac.sh"
cp "$project/desktop/index.html" "$work/desktop/index.html"
[[ ! -f "$project/desktop/config.mjs" ]] || cp "$project/desktop/config.mjs" "$work/desktop/config.mjs"
cp "$project/desktop/assets/CashCountBudget.icns" "$work/desktop/assets/"
ditto "$project/desktop/ui" "$work/desktop/ui"
ditto "$project/desktop/core" "$work/desktop/core"
for f in "$project"/desktop/native/*.swift; do cp "$f" "$work/desktop/native/"; done

print "Baue $app_name (Zwischenordner: $work) ..."
if ! zsh "$work/desktop/scripts/build-mac.sh" > "$work/build.log" 2>&1; then
  tail -n 15 "$work/build.log" >&2 || true
  fail "Build fehlgeschlagen (Protokoll: $work/build.log)."
fi
built="$work/desktop/build/$app_name.app"
[[ -d "$built" ]] || fail "Build lieferte keine App (Protokoll: $work/build.log)."

# 3. Signatur prüfen (ad hoc signiert).
codesign --verify --deep --strict "$built" || fail "Signaturprüfung des gebauten Ergebnisses fehlgeschlagen."

# 4. Alte App verschieben (nie löschen), neue per ditto installieren.
mkdir -p "$install_dir"
if [[ -e "$final" ]]; then
  mv "$final" "$install_dir/$app_name-ersetzt-$stamp.app"
fi
ditto "$built" "$final"
codesign --verify --deep --strict "$final" || fail "Signaturprüfung der installierten App fehlgeschlagen."

# 5. Nachweis atomar schreiben.
short_ver="$(plutil -extract CFBundleShortVersionString raw "$final/Contents/Info.plist" 2>/dev/null || print -r -- "?")"
bundle_ver="$(plutil -extract CFBundleVersion raw "$final/Contents/Info.plist" 2>/dev/null || print -r -- "?")"
build_str="$short_ver ($bundle_ver)"
installed_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
mkdir -p "$(dirname "$manifest")"
tmp_manifest="$manifest.tmp.$$"
/usr/bin/python3 -I - "$tmp_manifest" "$source_fp" "$installed_at" "$final" "$build_str" <<'PY'
import json, sys
path, fp, at, app, build = sys.argv[1:6]
with open(path, "w", encoding="utf-8") as f:
    json.dump({"sourceFingerprint": fp, "installedAt": at, "app": app, "build": build}, f, ensure_ascii=False, indent=2)
    f.write("\n")
PY
mv "$tmp_manifest" "$manifest"

# 6. Ergebnis.
print -r -- "Installiert: $final (Build $build_str)"
