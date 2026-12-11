#!/bin/sh
# Reproducible, allowlisted source archive. No app build or private data access.
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
project_root=$(CDPATH= cd -- "$script_dir/../.." && pwd)
exec python3 - "$project_root" "$@" <<'PY'
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import sys
from datetime import datetime, timezone
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

parser = argparse.ArgumentParser(description='CashCount Desktop: erlaubte Quellen als deterministisches ZIP packen')
parser.add_argument('--source-root', type=Path, default=Path(sys.argv[1]), help='Projektroot; nur für isolierte Fixtures')
parser.add_argument('--timestamp', help='UTC-Dateiname YYYYMMDDTHHMMSSZ; für wiederholbare Fixture-Prüfung')
args = parser.parse_args(sys.argv[2:])
root = args.source_root.resolve()
desktop = root / 'desktop'
if not desktop.is_dir():
    parser.error('desktop/ fehlt')
stamp = args.timestamp or datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
if not re.fullmatch(r'\d{8}T\d{6}Z', stamp):
    parser.error('Ungültiger UTC-Zeitstempel')
try:
    datetime.strptime(stamp, '%Y%m%dT%H%M%SZ')
except ValueError:
    parser.error('Ungültiger Kalendertag im Zeitstempel')

# Only these source, documentation, test and icon paths may enter the archive.
required = [
    'desktop/index.html', 'desktop/package.json', 'desktop/config.mjs',
    'desktop/core/model.mjs', 'desktop/ui/main.mjs',
    'desktop/native/Host.swift', 'desktop/native/GitHubTransport.swift',
    'desktop/native/test-headless.sh',
    'desktop/native/Tests/JournalStorage/main.swift',
    'desktop/scripts/package-source.sh', 'desktop/scripts/build-mac.sh',
    'desktop/scripts/make-icon.sh', 'desktop/scripts/verify-release.sh',
    'desktop/scripts/freeze-release.sh', 'src/icons/icon-512.png',
    'desktop/release/mobile-sources.json', 'src/service-worker.js', 'src/manifest.webmanifest',
    'README.md', 'AUFGABEN.md', 'docs/UEBERGABE-2026-12-09.md',
]
patterns = [
    ('desktop', '*.md'), ('desktop/core', '*.mjs'), ('desktop/core/statements', '*.mjs'),
    ('desktop/ui', '*.mjs'), ('desktop/ui', '*.css'),
    ('desktop/native', '*.swift'), ('desktop/native', '*.sh'),
    ('desktop/native', '*.md'), ('desktop/native/Tests', '*.swift'),
    ('desktop/native/Tests/JournalStorage', '*.swift'),
    ('desktop/tests', '*.mjs'),
    ('desktop/tests/fixtures', '*.csv'), ('desktop/tests/integration', '*.mjs'),
    ('desktop/tests/acceptance', '*.mjs'),
    ('desktop/review', '*.md'), ('desktop/release', '*.md'),
    ('src', '*.html'), ('src/js', '*.js'), ('src/css', '*.css'), ('src/icons', '*.png'),
]
paths = set(required)
for folder, pattern in patterns:
    paths.update(str(p.relative_to(root)) for p in (root / folder).glob(pattern))
icon = root / 'desktop/assets/CashCountBudget.icns'
if icon.exists():
    paths.add('desktop/assets/CashCountBudget.icns')
for relative in sorted(paths):
    p = root / relative
    segments = Path(relative).parts
    has_symlink = any((root / Path(*segments[:i])).is_symlink() for i in range(1, len(segments) + 1))
    if not p.is_file() or has_symlink:
        parser.error(f'Quelle fehlt, ist kein regulärer Dateipfad oder enthält Symlink: {relative}')
    if p.stat().st_size > 16 * 1024 * 1024:
        parser.error(f'Quelldatei unerwartet groß: {relative}')

# A personalized account config is financial data, even when it is valid JS.
config = (root / 'desktop/config.mjs').read_text(encoding='utf-8')
if not re.search(r'additionalAccounts\s*:\s*Object\.freeze\(\[\s*\]\)', config):
    parser.error('config.mjs enthält möglicherweise persönliche Zusatzkonten; nur leere Quellvorlage packen')

# Relative static imports must resolve inside the package, including .mjs tests.
for relative in sorted(paths):
    if not relative.endswith('.mjs'):
        continue
    source = (root / relative).read_text(encoding='utf-8')
    for spec in re.findall(r'(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)[\'\"](\.{1,2}/[^\'\"]+)[\'\"]', source):
        target = os.path.normpath(os.path.join(os.path.dirname(relative), spec))
        if target not in paths:
            parser.error(f'Relativer Import fehlt im Paket: {relative} -> {spec}')

build = desktop / 'build'
build.mkdir(exist_ok=True)
base = f'CashCount-Budget-v1-source-{stamp}'
archive = build / f'{base}.zip'
manifest = build / f'{base}.sha256.json'
if archive.exists() or manifest.exists():
    parser.error('Zeitstempel bereits vergeben; bestehende Artefakte bleiben unberührt')
file_hashes = []
archive_tmp = build / f'.{base}.{os.getpid()}.zip.tmp'
manifest_tmp = build / f'.{base}.{os.getpid()}.json.tmp'
try:
    with ZipFile(archive_tmp, 'w', compression=ZIP_DEFLATED, compresslevel=9, strict_timestamps=True) as zf:
        for relative in sorted(paths):
            data = (root / relative).read_bytes()
            file_hashes.append({'path': relative, 'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)})
            info = ZipInfo(relative, date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = ZIP_DEFLATED
            info.external_attr = (0o100644 << 16)
            info.create_system = 3
            zf.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    archive_hash = hashlib.sha256(archive_tmp.read_bytes()).hexdigest()
    report = {
        'format': 'CashCountSourceHashes', 'version': 1,
        'sourceVersion': 'desktop-v1', 'createdUtc': stamp,
        'archive': archive.name, 'archiveSha256': archive_hash,
        'files': file_hashes,
    }
    manifest_tmp.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    archive_tmp.replace(archive)
    manifest_tmp.replace(manifest)
except BaseException:
    archive_tmp.unlink(missing_ok=True)
    manifest_tmp.unlink(missing_ok=True)
    raise
print(archive)
print(manifest)
print(f'{len(file_hashes)} Quellen, ZIP SHA-256 {archive_hash}')
PY
