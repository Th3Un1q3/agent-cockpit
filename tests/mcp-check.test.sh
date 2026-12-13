#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

workspace="$tmp/workspace"
mkdir -p "$workspace/mcp" "$workspace/scripts"

cp "$repo_root/justfile" "$workspace/justfile"
for script in mcp-sync.mjs mcp-check.mjs mcp-check-lib.mjs mcp-lib.mjs; do
  cp "$repo_root/scripts/$script" "$workspace/scripts/$script"
done

cat > "$workspace/mcp/servers.json" <<'JSON'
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

# Sync and check both validate the referenced credential, so the fixture must
# provide it rather than depend on the caller's shell.
export CONTEXT7_API_KEY="test-key-123"

source "$repo_root/tests/lib.sh"

run_sync() {
  ( cd "$workspace" && just mcp-sync )
}

run_check() {
  ( cd "$workspace" && just mcp-check )
}

run_sync
check "clean setup passes" run_check

# The generated section must carry the two-line banner above "mcp".
cat > "$workspace/opencode.jsonc" <<'JSON'
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "context7": {
        "type": "remote",
        "url": "https://mcp.context7.com/mcp",
        "oauth": false,
        "disabled": false,
        "headers": { "Authorization": "Bearer {env:CONTEXT7_API_KEY}" }
      }
    }
  }
}
JSON

set +e
output="$(run_check 2>&1)"
status=$?
set -e
check "missing banner exits non-zero" test "$status" -ne 0
check "missing banner is reported" contains "$output" "banner"

run_sync
check "clean setup passes again" run_check

# Drift in the committed config, with the banner intact so only drift is reported.
cp "$workspace/opencode.jsonc" "$tmp/opencode.clean"
sed 's#https://mcp.context7.com/mcp#https://wrong.example/mcp#' \
  "$tmp/opencode.clean" > "$workspace/opencode.jsonc"

set +e
output="$(run_check 2>&1)"
status=$?
set -e
check "drift exits non-zero" test "$status" -ne 0
check "drift names the server and field" contains "$output" "mcp.servers.context7.url"

# A literal credential in a committed file.
run_sync
printf 'CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\nLEAK=ctx7sk-abcdefgh12345678\n' > "$workspace/.env.example"

set +e
output="$(run_check 2>&1)"
status=$?
set -e
check "credential literal exits non-zero" test "$status" -ne 0
check "credential literal is reported" contains "$output" "credential-shaped"

# The check must never modify the config, including on failure.
before="$(sha256sum "$workspace/opencode.jsonc" | cut -d' ' -f1)"
run_check >/dev/null 2>&1 || true
check "failed check leaves opencode unmodified" \
  test "$(sha256sum "$workspace/opencode.jsonc" | cut -d' ' -f1)" = "$before"

# An undocumented variable.
printf '# nothing documented\n' > "$workspace/.env.example"
set +e
output="$(run_check 2>&1)"
status=$?
set -e
check "undocumented variable exits non-zero" test "$status" -ne 0
check "undocumented variable is reported" contains "$output" "missing from .env.example"

# A clean rerun after restoring the contract.
printf 'CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\n' > "$workspace/.env.example"
run_sync
check "clean setup passes again after restore" run_check

report
