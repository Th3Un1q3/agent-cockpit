#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

workspace="$tmp/workspace"
home="$tmp/home"
mkdir -p "$workspace/mcp" "$workspace/scripts" "$home"

cp "$repo_root/justfile" "$workspace/justfile"
cp "$repo_root/scripts/mcp-sync.mjs" "$workspace/scripts/mcp-sync.mjs"
cp "$repo_root/scripts/mcp-lib.mjs" "$workspace/scripts/mcp-lib.mjs"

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

source "$repo_root/tests/lib.sh"

run_sync() {
  ( cd "$workspace" && HOME="$home" CONTEXT7_API_KEY="$1" just mcp-sync )
}

# Hand-written state must survive a sync.
cat > "$workspace/opencode.jsonc" <<'JSON'
{
  // hand-written settings must survive; comments and trailing commas are valid here
  "$schema": "https://opencode.ai/config.json",
  "model": "opencode/big-pickle",
  "mcp": {
    "servers": {
      "stale": { "type": "remote", "url": "https://stale.example" },
    },
  },
}
JSON

run_sync test-key-123

check "opencode keeps unrelated keys" \
  jq -e '.["$schema"] == "https://opencode.ai/config.json" and .model == "opencode/big-pickle"' \
  <(jsonc_cat "$workspace/opencode.jsonc")
check "opencode replaces a stale server" \
  jq -e '.mcp.servers | has("stale") | not' <(jsonc_cat "$workspace/opencode.jsonc")
check "opencode uses an environment reference" \
  jq -e '.mcp.servers.context7.headers.Authorization == "Bearer {env:CONTEXT7_API_KEY}"' \
  <(jsonc_cat "$workspace/opencode.jsonc")
check "opencode disables oauth explicitly" \
  jq -e '.mcp.servers.context7.oauth == false' <(jsonc_cat "$workspace/opencode.jsonc")
check "opencode keeps the endpoint" \
  jq -e '.mcp.servers.context7.url == "https://mcp.context7.com/mcp"' \
  <(jsonc_cat "$workspace/opencode.jsonc")
check "opencode keeps hand-written comment" \
  grep -q '^  // hand-written settings must survive; comments and trailing commas are valid here$' \
  "$workspace/opencode.jsonc"
check "opencode has generated banner" \
  grep -q '^  // Generated from mcp/servers.json; run just mcp-sync to refresh it.$' \
  "$workspace/opencode.jsonc"
check "opencode banner warns against hand edits" \
  grep -q '^  // Do not hand-edit this generated section.$' "$workspace/opencode.jsonc"

# A no-op sync produces no diff.
before="$(cat "$workspace/opencode.jsonc")"
run_sync test-key-123
check "no-op sync leaves opencode unchanged" test "$(cat "$workspace/opencode.jsonc")" = "$before"

# Unset variable: non-zero, names the server and the variable, writes nothing.
rm -f "$workspace/opencode.jsonc"
set +e
output="$( cd "$workspace" && HOME="$home" env -u CONTEXT7_API_KEY just mcp-sync 2>&1 )"
status=$?
set -e

check "unset variable exits non-zero" test "$status" -ne 0
check "unset variable names the server" contains "$output" 'server "context7"'
check "unset variable names the variable" contains "$output" "CONTEXT7_API_KEY"
check "unset variable writes no config" test ! -e "$workspace/opencode.jsonc"

# A failed rerun must leave successful output untouched.
run_sync keep-me
before="$(cat "$workspace/opencode.jsonc")"
set +e
( cd "$workspace" && HOME="$home" env -u CONTEXT7_API_KEY just mcp-sync ) >/dev/null 2>&1
status=$?
set -e

check "failed rerun exits non-zero" test "$status" -ne 0
check "failed rerun leaves opencode untouched" test "$(cat "$workspace/opencode.jsonc")" = "$before"

report
