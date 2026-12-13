#!/usr/bin/env bash
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

failures=0
for test in tests/*.test.sh; do
  printf '\n== %s ==\n' "$test"
  if bash "$test"; then
    echo "PASS"
  else
    echo "FAIL"
    failures=$((failures + 1))
  fi
done

if [ "$failures" -ne 0 ]; then
  echo "$failures test file(s) failed"
  exit 1
fi
