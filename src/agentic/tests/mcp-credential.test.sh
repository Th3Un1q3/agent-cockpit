#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

workspace="$tmp/workspace"
mkdir -p "$workspace/mcp" "$workspace/scripts"

cp "$repo_root/justfile" "$workspace/justfile"
for script in mcp-sync.mjs mcp-lib.mjs; do
  cp "$repo_root/scripts/$script" "$workspace/scripts/$script"
done

source "$repo_root/tests/lib.sh"

write_definitions() {
  cat > "$workspace/mcp/servers.json"
}

run_sync() {
  ( cd "$workspace" && CONTEXT7_API_KEY=documented-key just mcp-sync )
}

run_without_key() {
  ( cd "$workspace" && env -u CONTEXT7_API_KEY just mcp-sync )
}

write_definitions <<'JSON'
{
  "servers": {
    "context7": {
      "transport": "http",
      "url": "https://mcp.context7.com/mcp",
      "auth": "none",
      "headers": { "Authorization": "Bearer ${CONTEXT7_API_KEY}" },
      "enabled": true
    }
  }
}
JSON

printf 'CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\n' > "$workspace/.env.example"

run_sync
check "documented reference becomes an env reference" \
  jq -e '.mcp.servers.context7.headers.Authorization == "Bearer {env:CONTEXT7_API_KEY}"' \
  <(jsonc_cat "$workspace/opencode.jsonc")

# The pass-through line is the contract: without it sync must refuse.
before="$(cat "$workspace/opencode.jsonc")"
printf '# no variables here\n' > "$workspace/.env.example"

set +e
output="$(run_sync 2>&1)"
status=$?
set -e
check "undocumented variable exits non-zero" test "$status" -ne 0
check "undocumented variable names the server" contains "$output" 'server "context7"'
check "undocumented variable names the variable" contains "$output" "CONTEXT7_API_KEY"
check "undocumented variable names .env.example" contains "$output" ".env.example"
check "undocumented variable leaves opencode untouched" \
  test "$(cat "$workspace/opencode.jsonc")" = "$before"

# Restore the contract, then prove an unset value fails the same way.
printf 'CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\n' > "$workspace/.env.example"
set +e
output="$(run_without_key 2>&1)"
status=$?
set -e
check "unset variable exits non-zero" test "$status" -ne 0
check "unset variable names the variable" contains "$output" "CONTEXT7_API_KEY"
check "unset variable leaves opencode untouched" \
  test "$(cat "$workspace/opencode.jsonc")" = "$before"

# A malformed reference must never reach the config as a literal.
write_definitions <<'JSON'
{
  "servers": {
    "broken": {
      "transport": "http",
      "url": "https://broken.example/mcp",
      "auth": "none",
      "headers": { "Authorization": "Bearer ${NOT-A-NAME}" },
      "enabled": true
    }
  }
}
JSON
set +e
output="$(run_sync 2>&1)"
status=$?
set -e
check "malformed reference exits non-zero" test "$status" -ne 0
check "malformed reference is reported" contains "$output" "unresolved reference"
check "malformed reference leaves opencode untouched" \
  test "$(cat "$workspace/opencode.jsonc")" = "$before"
check "malformed reference never reaches the config" \
  bash -c "! grep -q 'NOT-A-NAME' '$workspace/opencode.jsonc'"

report
