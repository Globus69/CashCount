#!/bin/bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
desktop_dir="$(cd "$script_dir/.." && pwd)"
source_png="$desktop_dir/../src/icons/icon-512.png"
output_dir="$desktop_dir/assets"
output_icns="$output_dir/CashCountBudget.icns"

for tool in sips iconutil python3 file mktemp; do
  command -v "$tool" >/dev/null || { echo "Fehlendes Werkzeug: $tool" >&2; exit 1; }
done

png_size() {
  local path="$1" expected="$2" info
  info="$(sips -g pixelWidth -g pixelHeight -g format "$path" 2>/dev/null)"
  [[ "$info" == *"pixelWidth: $expected"* &&
     "$info" == *"pixelHeight: $expected"* &&
     "$info" == *"format: png"* ]] || {
    echo "Ungültiges PNG oder falsche Größe ($expected x $expected): $path" >&2
    exit 1
  }
}

[[ -f "$source_png" ]] || { echo "Iconquelle fehlt: $source_png" >&2; exit 1; }
png_size "$source_png" 512

temp_dir="$(mktemp -d "${TMPDIR:-/tmp}/cashcount-icon.XXXXXXXX")"
trap 'rm -rf "$temp_dir"' EXIT
iconset="$temp_dir/CashCountBudget.iconset"
mkdir -p "$iconset" "$output_dir"

for size in 16 32 128 256 512; do
  double=$((size * 2))
  sips -s format png -z "$size" "$size" "$source_png" \
    --out "$iconset/icon_${size}x${size}.png" >/dev/null
  sips -s format png -z "$double" "$double" "$source_png" \
    --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
  png_size "$iconset/icon_${size}x${size}.png" "$size"
  png_size "$iconset/icon_${size}x${size}@2x.png" "$double"
done

# Auf diesem Host lehnt iconutil auch ein von ihm selbst entpacktes Iconset
# beim Rückweg nach ICNS ab. ICNS ist ein Container aus typisierten PNG-Blöcken;
# das Packen ändert keine Pixel. iconutil prüft anschließend den Rückweg.
python3 - "$iconset" "$temp_dir/CashCountBudget.icns" <<'PY'
from pathlib import Path
import struct
import sys

iconset, output = map(Path, sys.argv[1:])
representations = [
    ('icp4', 'icon_16x16.png'),
    ('ic11', 'icon_16x16@2x.png'),
    ('icp5', 'icon_32x32.png'),
    ('ic12', 'icon_32x32@2x.png'),
    ('ic07', 'icon_128x128.png'),
    ('ic13', 'icon_128x128@2x.png'),
    ('ic08', 'icon_256x256.png'),
    ('ic14', 'icon_256x256@2x.png'),
    ('ic09', 'icon_512x512.png'),
    ('ic10', 'icon_512x512@2x.png'),
]
chunks = []
for kind, filename in representations:
    png = (iconset / filename).read_bytes()
    chunks.append(kind.encode('ascii') + struct.pack('>I', len(png) + 8) + png)
body = b''.join(chunks)
output.write_bytes(b'icns' + struct.pack('>I', len(body) + 8) + body)
PY
[[ -s "$temp_dir/CashCountBudget.icns" ]] || {
  echo "ICNS-Erzeugung fehlgeschlagen" >&2; exit 1;
}
[[ "$(file -b "$temp_dir/CashCountBudget.icns")" == *"Mac OS X icon"* ]] || {
  echo "Ergebnis ist keine ICNS-Datei" >&2; exit 1;
}

# iconutil muss das Ergebnis wieder als Iconset lesen können.
iconutil -c iconset -o "$temp_dir/verified.iconset" "$temp_dir/CashCountBudget.icns"
for size in 16 32 128 256 512; do
  double=$((size * 2))
  png_size "$temp_dir/verified.iconset/icon_${size}x${size}.png" "$size"
  png_size "$temp_dir/verified.iconset/icon_${size}x${size}@2x.png" "$double"
done

mv "$temp_dir/CashCountBudget.icns" "$output_icns"
echo "ICNS geprüft: $output_icns"
