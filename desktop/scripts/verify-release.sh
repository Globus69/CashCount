#!/bin/sh
# Headless release verification. All generated files stay in ignored desktop/build/.
set -u
export LC_ALL=C

case "${1:-}" in
  '') mode=full ;;
  --prepare) mode=prepare ;;
  *) printf 'Usage: %s [--prepare]\n' "$0" >&2; exit 64 ;;
esac
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 70
root=$(CDPATH= cd -- "$script_dir/../.." && pwd) || exit 70
verify_dir="$root/desktop/build/verify"
mkdir -p "$verify_dir" || exit 73
run_dir=$(mktemp -d "$verify_dir/run.XXXXXXXX") || exit 73
status_file="$run_dir/status.tsv"
: > "$status_file"

record() {
  printf '%s\t%s\t%s\n' "$1" "$2" "$3" >> "$status_file"
  printf '%s: %s (exit %s)\n' "$1" "$2" "$3"
}

snapshot() {
  python3 - "$root" "$1" <<'PY'
import hashlib, json, os, sys
from pathlib import Path
root, output = Path(sys.argv[1]), Path(sys.argv[2])
base = root / 'desktop'
allowed = {'.mjs', '.swift', '.sh', '.css', '.html', '.md', '.json', '.icns'}
items = {}
for folder, dirs, names in os.walk(base, followlinks=False):
    dirs[:] = sorted(d for d in dirs if d != 'build' and not d.startswith('.'))
    for name in sorted(names):
        path = Path(folder) / name
        if name.startswith('.') or path.suffix not in allowed:
            continue
        if path.is_symlink() or not path.is_file():
            raise SystemExit(f'SNAPSHOT_UNSAFE_PATH: {path.relative_to(root)}')
        items[str(path.relative_to(root))] = hashlib.sha256(path.read_bytes()).hexdigest()
for path in sorted((root / 'src').rglob('*')):
    if path.is_symlink():
        raise SystemExit('MOBILE_SOURCE_SYMLINK')
    if path.is_file():
        items[str(path.relative_to(root))] = hashlib.sha256(path.read_bytes()).hexdigest()
output.write_text(json.dumps(items, sort_keys=True, indent=2) + '\n')
print(f'SNAPSHOT_FILES={len(items)}')
PY
}

check_mobile_baseline() {
  python3 - "$root" "$run_dir/mobile-baseline.json" <<'PY'
import hashlib, json, subprocess, sys
from pathlib import Path
root, output = Path(sys.argv[1]), Path(sys.argv[2])
baseline = '16cdb72'
def git(*args):
    return subprocess.run(['git', *args], cwd=root, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, check=True).stdout
try:
    commit = git('rev-parse', '--verify', baseline + '^{commit}').decode().strip()
    tree = git('ls-tree', '-r', '-z', commit, '--', 'src')
    expected = {}
    for entry in tree.split(b'\0'):
        if not entry:
            continue
        meta, name = entry.split(b'\t', 1)
        mode, kind, oid = meta.decode().split(' ')
        if kind != 'blob' or mode not in ('100644', '100755'):
            raise ValueError('MOBILE_BASELINE_UNSAFE_ENTRY')
        expected[name.decode()] = oid
    current = {}
    for path in (root / 'src').rglob('*'):
        if path.is_symlink():
            raise ValueError('MOBILE_SOURCE_SYMLINK')
        if not path.is_file():
            continue
        data = path.read_bytes()
        current[str(path.relative_to(root))] = hashlib.sha1(
            b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()
    changed = sorted(k for k in expected.keys() | current.keys()
                     if expected.get(k) != current.get(k))
    manifest = json.loads((root / 'desktop/release/mobile-sources.json').read_text())
    if manifest.get('format') != 'CashCountMobileSourceManifest' or manifest.get('baseline') != baseline:
        raise ValueError('MOBILE_MANIFEST_INVALID')
    allowed = manifest.get('files', {})
    if not isinstance(allowed, dict) or any(not name.startswith('src/') or '..' in Path(name).parts for name in allowed):
        raise ValueError('MOBILE_MANIFEST_INVALID')
    unexpected = [name for name in changed if name not in allowed or not (root/name).is_file() or
                  hashlib.sha256((root/name).read_bytes()).hexdigest() != allowed[name]]
    stale = [name for name, value in allowed.items() if name not in changed or not (root/name).is_file() or
             hashlib.sha256((root/name).read_bytes()).hexdigest() != value]
    identical = sum(expected.get(name) == value for name,value in current.items())
    report = {'baselineCommit': commit, 'baselineFiles': len(expected), 'files': len(current),
              'identicalFiles': identical, 'changedPaths': changed, 'authorizedChangedFiles': len(changed)-len(unexpected),
              'unexpectedChangedPaths': unexpected, 'staleManifestPaths': stale,
              'compatible': not unexpected and not stale, 'byteIdentical': not changed}
    output.write_text(json.dumps(report, indent=2) + '\n')
    print(f'MOBILE_FILES={len(current)} MOBILE_IDENTICAL={identical} AUTHORIZED_CHANGES={len(changed)-len(unexpected)}')
    if unexpected or stale:
        print('MOBILE_MANIFEST_MISMATCH: ' + ', '.join(unexpected+stale), file=sys.stderr)
        raise SystemExit(1)
except (subprocess.CalledProcessError, ValueError, OSError) as error:
    print(f'MOBILE_BASELINE_ERROR: {error}', file=sys.stderr)
    raise SystemExit(2)
PY
}

check_closure() {
  python3 - "$root" <<'PY'
import re, sys
from pathlib import Path
from urllib.parse import unquote, urlsplit
root = Path(sys.argv[1]) / 'desktop'
sources = list(root.rglob('*.mjs'))
sources = [path for path in sources if 'build' not in path.relative_to(root).parts]
missing = []
imports = 0
pattern = re.compile(r'''(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["'](\.{1,2}/[^"']+)["']''')
for path in sources:
    if not path.is_file():
        missing.append(str(path.relative_to(root)))
        continue
    for spec in pattern.findall(path.read_text(encoding='utf-8')):
        imports += 1
        target = (path.parent / spec).resolve()
        if not target.is_file() or not target.is_relative_to(root.resolve()):
            missing.append(f'{path.relative_to(root)} -> {spec}')
html = root / 'index.html'
if not html.is_file():
    missing.append('index.html')
else:
    for ref in re.findall(r'''(?:src|href)=["']([^"']+)["']''', html.read_text(encoding='utf-8')):
        parts = urlsplit(ref)
        if parts.scheme or ref.startswith(('#', '//')):
            continue
        imports += 1
        target = (root / unquote(parts.path).lstrip('/')).resolve()
        if not target.is_file() or not target.is_relative_to(root.resolve()):
            missing.append(f'index.html -> {ref}')
print(f'RESOURCE_REFERENCES={imports} MISSING={len(missing)}')
for item in missing:
    print('RESOURCE_MISSING: ' + item, file=sys.stderr)
raise SystemExit(bool(missing))
PY
}

check_syntax() {
  result=0
  find "$root/desktop" -path "$root/desktop/build" -prune -o -type f -name '*.mjs' -print | while IFS= read -r file; do
    node --check "$file" || exit 1
  done
  test "$?" -eq 0 || result=1
  find "$root/src/js" -type f -name '*.js' -print | while IFS= read -r file; do
    node --check "$file" || exit 1
  done
  test "$?" -eq 0 || result=1
  node --check "$root/src/service-worker.js" || result=1
  find "$root/desktop/scripts" "$root/desktop/native" -maxdepth 1 -type f -name '*.sh' -print | while IFS= read -r file; do
    if head -n 1 "$file" | grep -q '^#!/bin/zsh'; then
      zsh -n "$file" || exit 1
    else
      sh -n "$file" || exit 1
    fi
  done
  test "$?" -eq 0 || result=1
  return "$result"
}

snapshot "$run_dir/sources-before.json" > "$run_dir/snapshot-before.log" 2>&1
record SNAPSHOT_BEFORE snapshot "$?"
check_mobile_baseline > "$run_dir/mobile-baseline.log" 2>&1
record MOBILE_BASELINE baseline "$?"
check_closure > "$run_dir/resource-closure.log" 2>&1
record RESOURCE_CLOSURE imports-and-html "$?"
check_syntax > "$run_dir/syntax.log" 2>&1
record SOURCE_SYNTAX node-and-shell "$?"

if [ "$mode" = full ]; then
  (cd "$root" && node --test --test-reporter=tap desktop/tests/*.test.mjs \
    desktop/tests/integration/*.test.mjs desktop/tests/acceptance/*.test.mjs) \
    > "$run_dir/node-tests.log" 2>&1
  node_exit=$?
  python3 - "$run_dir/node-tests.log" "$run_dir/node-tests.json" "$node_exit" <<'PY'
import json, re, sys
from pathlib import Path
log, output, exit_code = Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3])
text = log.read_text(errors='replace')
counts = {}
for key in ('tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'):
    hits = re.findall(r'^# ' + key + r' (\d+)\s*$', text, re.M)
    counts[key] = int(hits[-1]) if hits else None
valid = (exit_code == 0 and text.startswith('TAP version 13\n')
         and counts['tests'] is not None and counts['tests'] > 0
         and all(counts[k] is not None for k in counts)
         and counts['pass'] > 0
         and counts['fail'] == counts['cancelled'] == 0
         and counts['tests'] == sum(counts[k] for k in ('pass', 'fail', 'cancelled', 'skipped', 'todo')))
output.write_text(json.dumps({'processExit': exit_code, 'counts': counts, 'validPass': valid}, indent=2) + '\n')
print('NODE_TESTS=' + str(counts))
raise SystemExit(0 if valid else 1)
PY
  record NODE_TESTS all-including-acceptance "$?"
  native_fixture="$run_dir/fixture/desktop/native"
  mkdir -p "$native_fixture/Tests/JournalStorage"
  cp "$root/desktop/native/"*.swift "$root/desktop/native/test-headless.sh" "$native_fixture/" \
    && cp "$root/desktop/native/Tests/"*.swift "$native_fixture/Tests/" \
    && cp "$root/desktop/native/Tests/JournalStorage/main.swift" "$native_fixture/Tests/JournalStorage/"
  fixture_exit=$?
  if [ "$fixture_exit" -eq 0 ]; then
    "$native_fixture/test-headless.sh" > "$run_dir/native-tests.log" 2>&1
    native_exit=$?
  else
    printf 'NATIVE_FIXTURE_COPY_FAILED\n' > "$run_dir/native-tests.log"
    native_exit="$fixture_exit"
  fi
  python3 - "$run_dir/native-tests.log" "$run_dir/native-tests.json" "$native_exit" <<'PY'
import json, re, sys
from pathlib import Path
log, output, code = Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3])
text = log.read_text(errors='replace')
# All three Swift binaries print PASS assertions and distinct final markers.
count = len(re.findall(r'^PASS: ', text, re.M))
host = text.count('Alle nativen Headless-Tests bestanden') == 1
github = text.count('Alle GitHub-Transporttests bestanden') == 1
journal = text.count('Journal-Storage-Tests bestanden') == 1
valid = code == 0 and count > 0 and host and github and journal and not re.search(r'^FAIL:', text, re.M)
output.write_text(json.dumps({'processExit': code, 'passedAssertions': count,
                              'hostSuiteComplete': host, 'githubSuiteComplete': github,
                              'journalSuiteComplete': journal,
                              'validPass': valid}, indent=2) + '\n')
print(f'NATIVE_PASS_ASSERTIONS={count} HOST_COMPLETE={host} GITHUB_COMPLETE={github} JOURNAL_COMPLETE={journal} PROCESS_EXIT={code}')
raise SystemExit(0 if valid else 1)
PY
  record NATIVE_TESTS host-github-journal "$?"

  (cd "$root/desktop/native/CashCountKit" && swift test --scratch-path "$run_dir/kit-build") \
    > "$run_dir/kit-tests.log" 2>&1
  kit_exit=$?
  python3 - "$run_dir/kit-tests.log" "$run_dir/kit-tests.json" "$kit_exit" <<'PY'
import json, re, sys
from pathlib import Path
log, output, code = Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3])
text = log.read_text(errors='replace')
executed = [(int(a), int(b)) for a, b in re.findall(r'Executed (\d+) tests?, with (\d+) failures?', text)]
tests = sum(item[0] for item in executed)
failures = sum(item[1] for item in executed)
valid = code == 0 and tests > 0 and failures == 0
output.write_text(json.dumps({'processExit': code, 'tests': tests, 'failures': failures, 'validPass': valid}, indent=2) + '\n')
print(f'KIT_TESTS={tests} KIT_FAILURES={failures} PROCESS_EXIT={code}')
raise SystemExit(0 if valid else 1)
PY
  record CASHCOUNT_KIT_TESTS swiftpm "$?"

else
  record NODE_TESTS deferred 77
  record NATIVE_TESTS deferred 77
  record CASHCOUNT_KIT_TESTS deferred 77
fi

snapshot "$run_dir/sources-after.json" > "$run_dir/snapshot-after.log" 2>&1
record SNAPSHOT_AFTER snapshot "$?"
if [ -f "$run_dir/sources-before.json" ] && [ -f "$run_dir/sources-after.json" ]; then
  cmp -s "$run_dir/sources-before.json" "$run_dir/sources-after.json"
  snapshot_exit=$?
else
  snapshot_exit=2
fi
record SNAPSHOT_STABLE before-equals-after "$snapshot_exit"
check_mobile_baseline > "$run_dir/mobile-baseline-after.log" 2>&1
record MOBILE_BASELINE_AFTER baseline "$?"

python3 - "$run_dir" "$mode" <<'PY'
import json, sys
from pathlib import Path
folder, mode = Path(sys.argv[1]), sys.argv[2]
checks = []
for line in (folder / 'status.tsv').read_text().splitlines():
    code, label, value = line.split('\t')
    checks.append({'code': code, 'label': label, 'exit': int(value)})
bad = [item for item in checks if item['exit'] and not (mode == 'prepare' and item['exit'] == 77)]
state = ('SNAPSHOT_CHANGED' if any(x['code'] == 'SNAPSHOT_STABLE' and x['exit'] for x in checks)
         else 'PREPARED' if mode == 'prepare' and not bad
         else 'PASS' if not bad else 'FAIL')
report = {'status': state, 'mode': mode, 'checks': checks}
for name in ('mobile-baseline', 'node-tests', 'native-tests'):
    file = folder / (name + '.json')
    if file.exists():
        report[name] = json.loads(file.read_text())
(folder / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
print(f'STATUS={state} FAILED_CHECKS={len(bad)} REPORT={folder / "report.json"}')
raise SystemExit(0 if state in ('PASS', 'PREPARED') else 1)
PY
