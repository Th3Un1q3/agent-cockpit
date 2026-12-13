#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

source "$repo_root/tests/lib.sh"

root="$tmp/repo"
mkdir -p "$root/scripts"

cp "$repo_root/scripts/agents-block.mjs" "$root/scripts/agents-block.mjs"

run_block() {
  node "$root/scripts/agents-block.mjs" "$root" "$@"
}

cat > "$root/AGENTS.md" <<'MD'
# AGENTS.md

## Project notes

Mine, and it must stay.
MD

run_block --write >/dev/null
check "write inserts the managed block" grep -q 'You are an agent in a dev container' "$root/AGENTS.md"
check "write keeps the heading first" test "$(head -n 1 "$root/AGENTS.md")" = "# AGENTS.md"
check "write keeps the project notes" grep -q 'Mine, and it must stay.' "$root/AGENTS.md"

before="$(cat "$root/AGENTS.md")"
run_block --write >/dev/null
check "write is idempotent" test "$(cat "$root/AGENTS.md")" = "$before"

check "check passes on a fresh block" run_block --check

# A stale block is detected and then repaired without touching the rest.
python3 - "$root/AGENTS.md" <<'PY'
import sys
path = sys.argv[1]
text = open(path).read()
start = text.index("<!-- agent-cockpit:begin -->")
end = text.index("<!-- agent-cockpit:end -->")
open(path, "w").write(text[:start] + "<!-- agent-cockpit:begin -->\nstale\n" + text[end:])
PY

set +e
run_block --check >/dev/null 2>&1
status=$?
set -e
check "check rejects a stale block" test "$status" -ne 0

run_block --write >/dev/null
check "repair restores the block" grep -q 'Use `just` for everything' "$root/AGENTS.md"
check "repair keeps user content" grep -q 'Mine, and it must stay.' "$root/AGENTS.md"
check "repair is idempotent" run_block --check

# Markers are inserted when a file has none, without losing its text.
cat > "$root/AGENTS.md" <<'MD'
# AGENTS.md

Free text only.
MD
run_block --write >/dev/null
check "missing markers are inserted" run_block --check
check "insertion keeps free text" grep -q 'Free text only.' "$root/AGENTS.md"

report
