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
    },
    "browse": {
      "transport": "stdio",
      "command": ["/home/vscode/.local/bin/browse", "mcp"],
      "cwd": "/home/vscode",
      "pool": true,
      "environment": { "OPENCODE_BROWSER_RUNTIME": "auto-update" },
      "enabled": true
    }
  }
}
JSON

printf 'CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\n' > "$workspace/.env.example"
export CONTEXT7_API_KEY="test-key-123"

source "$repo_root/tests/lib.sh"

run_sync() {
  ( cd "$workspace" && just mcp-sync )
}

run_check() {
  ( cd "$workspace" && just mcp-check )
}

run_sync
check "clean local setup passes" run_check
check "local server becomes a local config" \
  jq -e '.mcp.servers.browse.type == "local"' <(jsonc_cat "$workspace/opencode.jsonc")
check "local server keeps its command" \
  jq -e '.mcp.servers.browse.command == ["/home/vscode/.local/bin/browse", "mcp"]' \
  <(jsonc_cat "$workspace/opencode.jsonc")
check "local server keeps its cwd" \
  jq -e '.mcp.servers.browse.cwd == "/home/vscode"' <(jsonc_cat "$workspace/opencode.jsonc")
check "local server keeps pool" \
  jq -e '.mcp.servers.browse.pool == true' <(jsonc_cat "$workspace/opencode.jsonc")
check "local server keeps environment" \
  jq -e '.mcp.servers.browse.environment == {"OPENCODE_BROWSER_RUNTIME": "auto-update"}' \
  <(jsonc_cat "$workspace/opencode.jsonc")
check "local server stays enabled" \
  jq -e '.mcp.servers.browse.disabled == false' <(jsonc_cat "$workspace/opencode.jsonc")
check "local server has no remote url" \
  jq -e '.mcp.servers.browse.url == null' <(jsonc_cat "$workspace/opencode.jsonc")

# A local server without a command is rejected and leaves the config untouched.
before="$(cat "$workspace/opencode.jsonc")"
cat > "$workspace/mcp/servers.json" <<'JSON'
{
  "servers": {
    "browse": {
      "transport": "stdio",
      "enabled": true
    }
  }
}
JSON
set +e
output="$(run_sync 2>&1)"
status=$?
set -e
check "missing command exits non-zero" test "$status" -ne 0
check "missing command names the server" contains "$output" 'server "browse"'
check "missing command names the field" contains "$output" "command"
check "missing command leaves opencode untouched" \
  test "$(cat "$workspace/opencode.jsonc")" = "$before"

# An unknown transport is rejected explicitly.
cat > "$workspace/mcp/servers.json" <<'JSON'
{
  "servers": {
    "mystery": {
      "transport": "carrier-pigeon",
      "enabled": true
    }
  }
}
JSON
set +e
output="$(run_sync 2>&1)"
status=$?
set -e
check "unknown transport exits non-zero" test "$status" -ne 0
check "unknown transport is reported" contains "$output" 'transport must be "http" or "stdio"'

# Environment references resolve to OpenCode env references and are gated like headers.
cat > "$workspace/mcp/servers.json" <<'JSON'
{
  "servers": {
    "browse": {
      "transport": "stdio",
      "command": ["browse", "mcp"],
      "environment": { "DEMO_TOKEN": "${DEMO_TOKEN}" },
      "enabled": true
    }
  }
}
JSON
printf 'CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\nDEMO_TOKEN=${DEMO_TOKEN}\n' > "$workspace/.env.example"
set +e
output="$(run_sync 2>&1)"
status=$?
set -e
check "unset environment reference exits non-zero" test "$status" -ne 0
check "unset environment reference names the variable" contains "$output" "DEMO_TOKEN"
( cd "$workspace" && DEMO_TOKEN=test-token-123 just mcp-sync )
check "environment reference becomes an env reference" \
  jq -e '.mcp.servers.browse.environment.DEMO_TOKEN == "{env:DEMO_TOKEN}"' \
  <(jsonc_cat "$workspace/opencode.jsonc")

report
