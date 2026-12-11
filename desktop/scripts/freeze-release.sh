#!/bin/sh
# Immutable release copy from an already built, signed app and a stable T2 report.
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
project_root=$(CDPATH= cd -- "$script_dir/../.." && pwd)
exec python3 - "$project_root" "$@" <<'PY'
import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from zipfile import ZipFile

def fail(code, detail):
    raise SystemExit(f'{code}: {detail}')

def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()

def regular_files(root):
    result = {}
    for folder, dirs, names in os.walk(root, followlinks=False):
        for dirname in dirs:
            if (Path(folder) / dirname).is_symlink():
                fail('UNSAFE_BUNDLE', str(Path(folder) / dirname))
        dirs.sort()
        for name in sorted(names):
            path = Path(folder) / name
            if path.is_symlink() or not path.is_file():
                fail('UNSAFE_BUNDLE', str(path))
            result[str(path.relative_to(root))] = path
    return result

parser = argparse.ArgumentParser(description='Signierte Mac-App nach stabilem Volltest unveränderlich einfrieren')
parser.add_argument('--project-root', type=Path, default=Path(sys.argv[1]), help='Nur für isolierte synthetische Fixtures')
parser.add_argument('--report', type=Path, required=True, help='report.json eines vollständigen T2-verify-release-Laufs')
parser.add_argument('--release-id', help='Eindeutige Ablagekennung; Standard: UTC-Zeit und Quellhash')
args = parser.parse_args(sys.argv[2:])
root = args.project_root.resolve()
desktop = root / 'desktop'
sys.path.insert(0, str(desktop / 'scripts' / 'account'))
from xcconfig_value import value as xcconfig_value
build = desktop / 'build'
app = build / 'CashCount Budget.app'
report_path = args.report.resolve()
if not report_path.is_file() or report_path.name != 'report.json':
    fail('REPORT_MISSING', str(report_path))
if not report_path.is_relative_to((build / 'verify').resolve()):
    fail('REPORT_LOCATION', 'Bericht muss unter desktop/build/verify liegen')
try:
    report = json.loads(report_path.read_text(encoding='utf-8'))
except (ValueError, UnicodeError) as error:
    fail('REPORT_INVALID', str(error))
checks = report.get('checks')
required_checks = {'SNAPSHOT_BEFORE', 'MOBILE_BASELINE', 'RESOURCE_CLOSURE',
                   'SOURCE_SYNTAX', 'NODE_TESTS', 'NATIVE_TESTS',
                   'SNAPSHOT_AFTER', 'SNAPSHOT_STABLE', 'MOBILE_BASELINE_AFTER'}
if (report.get('status') != 'PASS' or report.get('mode') != 'full'
        or not isinstance(checks, list)
        or {c.get('code') for c in checks if isinstance(c, dict)} != required_checks
        or len(checks) != len(required_checks)
        or any(c.get('exit') != 0 for c in checks)):
    fail('REPORT_NOT_GREEN', 'Nur vollständiger PASS mit allen neun Checks und Exitcode 0 gilt')
node = report.get('node-tests', {})
native = report.get('native-tests', {})
mobile = report.get('mobile-baseline', {})
counts = node.get('counts', {})
if (node.get('validPass') is not True or native.get('validPass') is not True
        or not native.get('hostSuiteComplete') or not native.get('githubSuiteComplete')
        or not native.get('journalSuiteComplete')
        or mobile.get('compatible') is not True
        or mobile.get('unexpectedChangedPaths') != [] or mobile.get('staleManifestPaths') != []
        or not isinstance(counts, dict) or not isinstance(counts.get('tests'), int)
        or counts['tests'] <= 0 or counts.get('pass') != counts['tests']
        or any(counts.get(k) != 0 for k in ('fail', 'cancelled', 'skipped', 'todo'))
        or not isinstance(native.get('passedAssertions'), int) or native['passedAssertions'] <= 0
        or not isinstance(mobile.get('files'), int) or mobile['files'] <= 0
        or mobile.get('identicalFiles', 0) + mobile.get('authorizedChangedFiles', 0) != mobile['files']):
    fail('REPORT_NOT_GREEN', 'Testzählung, Native-Abschluss oder mobile Baseline fehlen')
before = report_path.parent / 'sources-before.json'
after = report_path.parent / 'sources-after.json'
try:
    expected = json.loads(before.read_text(encoding='utf-8'))
    if expected != json.loads(after.read_text(encoding='utf-8')):
        fail('REPORT_UNSTABLE', 'Quell-Snapshots unterscheiden sich')
except (OSError, ValueError) as error:
    fail('REPORT_INVALID', f'Quell-Snapshot: {error}')
if not isinstance(expected, dict) or not expected or any(
        not isinstance(k, str) or not re.fullmatch(r'[0-9a-f]{64}', v or '')
        for k, v in expected.items()):
    fail('REPORT_INVALID', 'Quellhashliste unvollständig')
evidence_hashes = {path: digest(path) for path in (report_path, before, after)}

def source_snapshot():
    allowed = {'.mjs', '.swift', '.sh', '.css', '.html', '.md', '.json', '.icns'}
    items = {}
    for folder, dirs, names in os.walk(desktop, followlinks=False):
        dirs[:] = sorted(d for d in dirs if d != 'build' and not d.startswith('.'))
        for name in sorted(names):
            path = Path(folder) / name
            if name.startswith('.') or path.suffix not in allowed:
                continue
            if path.is_symlink() or not path.is_file():
                fail('SOURCE_UNSAFE', str(path))
            items[str(path.relative_to(root))] = digest(path)
    for path in sorted((root / 'src').rglob('*')):
        if path.is_symlink():
            fail('SOURCE_UNSAFE', str(path))
        if path.is_file():
            items[str(path.relative_to(root))] = digest(path)
    return items

if source_snapshot() != expected:
    fail('REPORT_STALE', 'Aktuelle Desktop-Quellen weichen vom grünen T2-Lauf ab')
if not app.is_dir() or app.is_symlink():
    fail('APP_MISSING', str(app))
files = regular_files(app)
plist = app / 'Contents/Info.plist'
try:
    info = plistlib.loads(plist.read_bytes())
except (OSError, ValueError, plistlib.InvalidFileException) as error:
    fail('PLIST_INVALID', str(error))
expected_bundle = xcconfig_value(desktop / 'config' / 'Signing.xcconfig', 'PRODUCT_BUNDLE_IDENTIFIER')
if (info.get('CFBundleIdentifier') != expected_bundle
        or info.get('CFBundlePackageType') != 'APPL'
        or info.get('CFBundleExecutable') != 'CashCountBudget'):
    fail('PLIST_INVALID', 'Bundle-Kennung, Typ oder Executable falsch')
exe = app / 'Contents/MacOS/CashCountBudget'
if not exe.is_file() or not os.access(exe, os.X_OK):
    fail('EXECUTABLE_INVALID', str(exe))
file_result = subprocess.run(['file', '-b', str(exe)], capture_output=True, text=True)
if file_result.returncode or 'Mach-O' not in file_result.stdout:
    fail('EXECUTABLE_INVALID', 'Executable ist kein Mach-O')
for command in (['plutil', '-lint', str(plist)], ['codesign', '--verify', '--strict', str(app)]):
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode:
        fail('APP_VALIDATION', (result.stderr or result.stdout).strip())

resources = app / 'Contents/Resources/Desktop'
source_names = {'index.html'}
for section in ('ui', 'core'):
    base = desktop / section
    if not base.is_dir():
        fail('SOURCE_MISSING', section)
    for path in base.rglob('*'):
        if path.is_symlink():
            fail('SOURCE_UNSAFE', str(path))
        if path.is_file():
            source_names.add(str(path.relative_to(desktop)))
if (desktop / 'config.mjs').is_file():
    source_names.add('config.mjs')
actual_names = set(regular_files(resources)) if resources.is_dir() else set()
if source_names != actual_names:
    fail('RESOURCE_SET_MISMATCH', f'Fehlt: {sorted(source_names-actual_names)}; extra: {sorted(actual_names-source_names)}')
for name in sorted(source_names):
    if digest(desktop / name) != digest(resources / name):
        fail('STALE_APP', f'Bundle-Ressource weicht von Quelle ab: {name}')
if not {'ui/main.mjs', 'core/model.mjs', 'config.mjs'} <= source_names:
    fail('RESOURCE_SET_MISMATCH', 'Pflichtmodule fehlen')
module_pattern = re.compile(r'''(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["'](\.{1,2}/[^"']+)["']''')
for name in sorted(n for n in source_names if n.endswith('.mjs')):
    source = (resources / name).read_text(encoding='utf-8')
    for spec in module_pattern.findall(source):
        target = (resources / name).parent / spec
        resolved = target.resolve()
        if not resolved.is_relative_to(resources.resolve()) or not resolved.is_file() or resolved.suffix != '.mjs':
            fail('MJS_CLOSURE', f'{name} -> {spec}')
html = (resources / 'index.html').read_text(encoding='utf-8')
if 'ui/main.mjs' not in html:
    fail('MJS_CLOSURE', 'index.html lädt ui/main.mjs nicht')
for ref in re.findall(r'''(?:src|href)=["']([^"']+)["']''', html):
    if re.match(r'^[a-zA-Z][a-zA-Z0-9+.-]*:', ref) or ref.startswith(('#', '//')):
        continue
    target = (resources / ref.split('?', 1)[0].split('#', 1)[0].lstrip('/')).resolve()
    if not target.is_relative_to(resources.resolve()) or not target.is_file():
        fail('RESOURCE_CLOSURE', ref)

# The build script has no embedded source provenance. A native edit after linking
# invalidates this build; bundle resources additionally use byte-level equality.
native_inputs = list((desktop / 'native').glob('*.swift')) + [desktop / 'scripts/build-mac.sh', desktop / 'assets/CashCountBudget.icns']
if any(not p.is_file() or p.stat().st_mtime_ns > exe.stat().st_mtime_ns for p in native_inputs):
    fail('STALE_APP', 'Native-/Buildquelle oder Icon ist neuer als das Executable')
if digest(desktop / 'assets/CashCountBudget.icns') != digest(app / 'Contents/Resources/CashCountBudget.icns'):
    fail('STALE_APP', 'Icon weicht von Quelle ab')

source_hash = hashlib.sha256(json.dumps(expected, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
release_id = args.release_id or datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + source_hash[:12]
if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,95}', release_id) or release_id in ('.', '..'):
    fail('RELEASE_ID_INVALID', release_id)
releases = build / 'releases'
releases.mkdir(parents=True, exist_ok=True)
destination = releases / release_id
if destination.exists():
    fail('RELEASE_EXISTS', str(destination))
stage = releases / ('.' + release_id + f'.{os.getpid()}.tmp')
if stage.exists():
    fail('RELEASE_EXISTS', str(stage))
created_destination = False
try:
    stage.mkdir()
    copied_app = stage / app.name
    shutil.copytree(app, copied_app, symlinks=False)
    shutil.copy2(report_path, stage / 'verify-report.json')
    shutil.copy2(after, stage / 'verified-sources.json')
    # Deployable iOS/PWA source, tied to the same verified snapshot as the Mac app.
    from zipfile import ZipInfo, ZIP_DEFLATED
    mobile_zip = stage / 'CashCount iOS.zip'
    with ZipFile(mobile_zip, 'w', compression=ZIP_DEFLATED) as archive:
        for name in sorted(name for name in expected if name.startswith('src/')):
            data = (root/name).read_bytes()
            if hashlib.sha256(data).hexdigest() != expected[name]:
                fail('SOURCE_CHANGED', name)
            info = ZipInfo(name[4:], date_time=(1980,1,1,0,0,0))
            info.compress_type = ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data)
    zip_path = stage / 'CashCount Budget.zip'
    result = subprocess.run(['ditto', '-c', '-k', '--norsrc', '--keepParent', str(copied_app), str(zip_path)], capture_output=True, text=True)
    if result.returncode:
        fail('ZIP_FAILED', (result.stderr or result.stdout).strip())
    with ZipFile(zip_path) as archive:
        zip_members = {item.filename: item for item in archive.infolist() if not item.is_dir()}
        expected_members = {f'{app.name}/{name}' for name in files}
        if set(zip_members) != expected_members:
            fail('ZIP_MISMATCH', 'ZIP-Dateiliste weicht von der App-Kopie ab')
        for name, path in files.items():
            with archive.open(zip_members[f'{app.name}/{name}']) as stream:
                if hashlib.sha256(stream.read()).hexdigest() != digest(path):
                    fail('ZIP_MISMATCH', name)
    if (source_snapshot() != expected
            or any(digest(path) != value for path, value in evidence_hashes.items())
            or digest(stage / 'verify-report.json') != evidence_hashes[report_path]
            or digest(stage / 'verified-sources.json') != evidence_hashes[after]
            or regular_files(copied_app).keys() != files.keys()):
        fail('SNAPSHOT_CHANGED', 'Quelle oder kopiertes Bundle änderte sich während des Freeze')
    for name in files:
        if digest(files[name]) != digest(copied_app / name):
            fail('SNAPSHOT_CHANGED', f'Bundle-Datei änderte sich: {name}')
    entries = []
    for path in sorted(p for p in stage.rglob('*') if p.is_file()):
        entries.append({'path': str(path.relative_to(stage)), 'sha256': digest(path), 'bytes': path.stat().st_size})
    manifest = {'format': 'CashCountReleaseFreeze', 'version': 1, 'releaseId': release_id,
                'sourceSnapshotSha256': source_hash, 'files': entries}
    (stage / 'SHA256-MANIFEST.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    destination.mkdir()  # exclusive: an existing release is never replaced, even on a race
    created_destination = True
    for child in stage.iterdir():
        child.rename(destination / child.name)
    stage.rmdir()
except BaseException:
    shutil.rmtree(stage, ignore_errors=True)
    if created_destination:
        shutil.rmtree(destination, ignore_errors=True)
    raise
print(f'FROZEN: {destination}')
print(f'SOURCE_SHA256: {source_hash}')
print(f'FILES: {len(entries)}')
PY
