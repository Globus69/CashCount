#!/bin/sh
# Signing-Pruefung fuer CashCount.
#
# Der Aufruf geht an die zentrale Pruefung im Arbeitsbereich
# (_shared/scripts/account/check-signing.sh). Es werden keine Werte ausgegeben,
# nur ob sie gesetzt sind.
#
# Aufruf: scripts/account/check-signing.sh [--profile free|paid]
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repo_root=$(CDPATH= cd -- "$script_dir/../.." && pwd)
shared="$repo_root/../_shared/scripts/account/check-signing.sh"

if [ ! -x "$shared" ]; then
  printf 'Die zentrale Pruefung fehlt: %s\n' "$shared" >&2
  printf 'Erwartet wird der Arbeitsbereich mit _shared/ neben dem Repository.\n' >&2
  exit 2
fi

profile=paid
while [ $# -gt 0 ]; do
  case "$1" in
    --profile) profile=${2:?}; shift 2 ;;
    *) printf 'Unbekanntes Argument: %s\n' "$1" >&2; exit 2 ;;
  esac
done

exec "$shared" --app "$repo_root" --profile "$profile" \
  --identifiers desktop/config/AppIdentifiers.xcconfig \
  --entitlements desktop/config/CashCount.entitlements
