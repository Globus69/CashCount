#!/usr/bin/env python3
"""Liest einen Wert aus einer xcconfig-Kette.

Der Kettenaufloeser folgt den Anweisungen `#include` und `#include?` und ersetzt
Verweise der Form `$(VARIABLE)`. Er wird von `build-mac.sh` und
`freeze-release.sh` benutzt, damit die Bundle-Kennung genau an einer Stelle
steht: in der Konfiguration.

Aufruf:
    python3 xcconfig_value.py <datei> <name>
"""
import re
import sys
from pathlib import Path

ASSIGNMENT = re.compile(r'^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$')
INCLUDE = re.compile(r'^\s*#include(\?)?\s+"([^"]+)"')
REFERENCE = re.compile(r'\$\(([A-Za-z_][A-Za-z0-9_]*)\)')


def _without_comment(line):
    if line.lstrip().startswith('//'):
        return ''
    head, sep, tail = line.partition('//')
    return head if sep and tail.strip() == '' else line


def read(path, seen=None):
    """Liest eine Datei und ihre Includes; spaetere Zuweisung gewinnt."""
    path = Path(path).resolve()
    seen = set() if seen is None else seen
    if path in seen or not path.is_file():
        return {}
    seen.add(path)
    values = {}
    for raw in path.read_text(encoding='utf-8').splitlines():
        line = _without_comment(raw)
        include = INCLUDE.match(line)
        if include:
            optional, target = include.groups()
            child = path.parent / target
            if child.is_file():
                values.update(read(child, seen))
            elif not optional:
                raise SystemExit(f'INCLUDE_MISSING: {target} (aus {path})')
            continue
        match = ASSIGNMENT.match(line)
        if match:
            values[match.group(1)] = match.group(2).strip()
    return values


def expand(values, name, depth=0):
    if depth > 10:
        raise SystemExit(f'INCLUDE_CYCLE: {name}')

    def replace(match):
        key = match.group(1)
        return expand(values, key, depth + 1) if key in values else ''

    return REFERENCE.sub(replace, values.get(name, ''))


def value(path, name):
    return expand(read(path), name)


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('Aufruf: xcconfig_value.py <datei> <name>')
    print(value(sys.argv[1], sys.argv[2]))
