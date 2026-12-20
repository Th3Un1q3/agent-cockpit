#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
server_pid=""

cleanup() {
  if [ -n "$server_pid" ]; then
    kill "$server_pid" 2>/dev/null || true
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT

workspace="$tmp/workspace"
home="$tmp/home"
fakebin="$tmp/bin"
mkdir -p "$workspace/mcp" "$home" "$fakebin" \
  "$home/.local/bin" "$home/.local/state" \
  "$home/.local/share/opencode" "$home/.local/share/browse"

cp -a "$repo_root/.devcontainer" "$workspace/.devcontainer"
cp -a "$repo_root/scripts" "$workspace/scripts"
cp -a "$repo_root/tests" "$workspace/tests"
cp "$repo_root/AGENTS.md" "$workspace/AGENTS.md"
cp "$repo_root/justfile" "$workspace/justfile"

cat > "$workspace/mcp/servers.json" <<'JSON'
{
  "servers": {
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
cp "$workspace/.env.example" "$workspace/.env"

source "$repo_root/tests/lib.sh"

ln -s "$(command -v node)" "$fakebin/node"
ln -s "$(command -v just)" "$fakebin/just"
ln -s "$(command -v git)" "$fakebin/git"
ln -s /bin/bash "$fakebin/bash"
ln -s /bin/sh "$fakebin/sh"

printf '%s\n' '#!/usr/bin/env bash' 'if [ "$1" = "--version" ]; then echo "opencode 1.0.0 (test)"; exit 0; fi' 'exit 0' \
  > "$fakebin/opencode"
printf '%s\n' '#!/usr/bin/env bash' 'if [ "$1" = "--version" ]; then echo "browse 1.0.0 (test)"; exit 0; fi' 'exit 0' \
  > "$fakebin/browse"
printf '%s\n' '#!/usr/bin/env bash' 'echo "pdftotext 1.0 (test)"' > "$fakebin/pdftotext"
cat > "$fakebin/gh" <<'SH'
#!/usr/bin/env bash
if [ "$1" = "--version" ]; then echo "gh version 9.9.9 (test)"; exit 0; fi
if [ "$1" = "auth" ] && [ "$2" = "status" ]; then exit 0; fi
if [ "$1" = "api" ] && [ "$2" = "user" ]; then echo '{"login":"test"}'; exit 0; fi
exit 0
SH
chmod +x "$fakebin/opencode" "$fakebin/browse" "$fakebin/pdftotext" "$fakebin/gh"

HOME="$home" git config --global --add include.path "$workspace/.devcontainer/gitconfig"
safe_path="$fakebin:/usr/local/bin:/usr/bin:/bin"

run_doctor() {
  ( cd "$workspace" && HOME="$home" PATH="$safe_path" \
      CONTEXT7_API_KEY="test-key-123" \
      node "$workspace/scripts/doctor.mjs" "$workspace" "$@" )
}

run_doctor_online() {
  local api="${DOCTOR_UPSTREAM_API_URL:-$online_api}"
  local raw="${DOCTOR_UPSTREAM_RAW_URL:-$online_api}"
  ( cd "$workspace" && HOME="$home" PATH="$safe_path" \
      CONTEXT7_API_KEY="test-key-123" \
      DOCTOR_UPSTREAM_API_URL="$api" DOCTOR_UPSTREAM_RAW_URL="$raw" \
      node "$workspace/scripts/doctor.mjs" "$workspace" --online "$@" )
}

run_doctor >/dev/null 2>&1 || true

# Build a clean maintainer-owned baseline from the consumer-shaped workspace.
baseline="$tmp/baseline-src"
mkdir -p "$baseline/mcp"
cp -a "$workspace/.devcontainer" "$baseline/.devcontainer"
cp -a "$workspace/scripts" "$baseline/scripts"
cp -a "$workspace/tests" "$baseline/tests"
cp "$workspace/mcp/servers.json" "$baseline/mcp/servers.json"
cp "$workspace/justfile" "$baseline/justfile"
cp "$workspace/AGENTS.md" "$baseline/AGENTS.md"

upstream="$tmp/upstream"
sync_upstream() {
  rm -rf "$upstream/src"
  mkdir -p "$upstream/src/agentic"
  cp -a "$baseline/." "$upstream/src/agentic/"
}
sync_upstream

cat > "$tmp/server.mjs" <<'NODE'
import { createServer } from "node:http";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";

const root = resolve(process.env.UPSTREAM_ROOT);
const tag = process.env.UPSTREAM_TAG;
const repo = "Th3Un1q3/agent-cockpit";
const payload = join(root, "src", "agentic");

function walk(directory, prefix = "") {
  const files = [];
  for (const entry of readdirSync(directory).sort()) {
    const relative = prefix ? `${prefix}/${entry}` : entry;
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) files.push(...walk(full, relative));
    else files.push(relative);
  }
  return files;
}

const server = createServer((request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  const path = decodeURIComponent(url.pathname);
  if (path === `/repos/${repo}/releases/latest`) {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ tag_name: tag }));
    return;
  }
  if (path === `/repos/${repo}/git/trees/${tag}`) {
    if (!existsSync(payload)) {
      response.writeHead(404);
      response.end();
      return;
    }
    const tree = walk(payload).map((relative) => ({
      path: `src/agentic/${relative}`,
      type: "blob",
      mode: "100644",
    }));
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ tree }));
    return;
  }
  const rawPrefix = `/${repo}/${tag}/src/agentic/`;
  if (path.startsWith(rawPrefix)) {
    const relative = path.slice(rawPrefix.length);
    const file = resolve(payload, relative);
    if (!file.startsWith(payload + sep) || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404);
      response.end();
      return;
    }
    response.end(readFileSync(file));
    return;
  }
  response.writeHead(404);
  response.end();
});
server.listen(0, "127.0.0.1", () => process.stdout.write(String(server.address().port)));
NODE

UPSTREAM_ROOT="$upstream" UPSTREAM_TAG=v9.9.9 node "$tmp/server.mjs" > "$tmp/port" &
server_pid=$!
for _ in $(seq 1 100); do
  [ -s "$tmp/port" ] && break
  sleep 0.05
done
online_api="http://127.0.0.1:$(cat "$tmp/port")"

workspace_snapshot() {
  ( cd "$workspace" && find . -type f -print0 | sort -z | xargs -0 sha256sum )
}

# Offline mode keeps the existing contract: no upstream probe is attempted.
set +e
output="$(run_doctor --check 2>&1)"
status=$?
set -e
check "offline check passes" test "$status" -eq 0
check "offline check omits the upstream probe" bash -c "! grep -q 'upstream.drift' <<< \"\$1\"" _ "$output"

# Up-to-date consumer: online against its current release reports a match.
set +e
output="$(run_doctor_online --check 2>&1)"
status=$?
set -e
check "online up-to-date check passes" test "$status" -eq 0
check "online up-to-date reports the latest release" contains "$output" "matches latest release v9.9.9"

# A consumer on an older release sees a non-failing notice naming drifted files.
printf '\n// upstream release change\n' >> "$upstream/src/agentic/scripts/doctor.mjs"
printf '# new upstream test\n' > "$upstream/src/agentic/tests/new-upstream.test.sh"
before="$(workspace_snapshot)"
set +e
output="$(run_doctor_online --check 2>&1)"
status=$?
set -e
after="$(workspace_snapshot)"
check "drift notice does not fail --check" test "$status" -eq 0
check "drift notice names the changed file" contains "$output" "scripts/doctor.mjs"
check "drift notice names the missing file" contains "$output" "tests/new-upstream.test.sh"
check "drift notice is visible" contains "$output" "notice"
check "drift notice explains manual merge" contains "$output" "templates apply overwrites files"
check "drift --check is non-mutating" test "$before" = "$after"

# Consumer-owned edits are never reported as drift.
sync_upstream
printf '\n## My project notes\n\nKeep these.\n' >> "$workspace/AGENTS.md"
printf '\n# project comment\n' >> "$workspace/.env"
printf '\n// consumer comment\n' >> "$workspace/opencode.jsonc"
printf 'project notes\n' > "$workspace/NOTES.md"
printf '\n# project recipe\ndeploy:\n    @echo deploy\n' >> "$workspace/justfile"
set +e
output="$(run_doctor_online --check 2>&1)"
status=$?
set -e
check "consumer-owned edits keep the check passing" test "$status" -eq 0
check "consumer-owned edits are not reported as drift" contains "$output" "matches latest release v9.9.9"

# Managed AGENTS block and harness recipes are maintainer-owned.
sync_upstream
python3 - "$upstream/src/agentic/AGENTS.md" <<'PY'
import sys
path = sys.argv[1]
text = open(path).read()
text = text.replace("Use `just` for everything", "Use just for nothing", 1)
open(path, "w").write(text)
PY
python3 - "$upstream/src/agentic/justfile" <<'PY'
import sys
path = sys.argv[1]
text = open(path).read()
text = text.replace(
    '    @bash "{{justfile_directory()}}/tests/run.sh"',
    "    @echo changed",
    1,
)
open(path, "w").write(text)
PY
set +e
output="$(run_doctor_online --check 2>&1)"
status=$?
set -e
check "managed block and recipe drift do not fail --check" test "$status" -eq 0
check "managed block drift is named" contains "$output" "AGENTS.md (managed block)"
check "justfile recipe drift is named" contains "$output" "justfile (recipe test)"

# Offline network degrades to an ok notice, never a failure.
sync_upstream
set +e
output="$(DOCTOR_UPSTREAM_API_URL="http://127.0.0.1:1" DOCTOR_UPSTREAM_RAW_URL="http://127.0.0.1:1" \
  run_doctor_online --check 2>&1)"
status=$?
set -e
check "unreachable upstream does not fail --check" test "$status" -eq 0
check "unreachable upstream degrades to skipped" contains "$output" "upstream.drift"
check "unreachable upstream reports skipped detail" contains "$output" "skipped (offline or unavailable)"

report
