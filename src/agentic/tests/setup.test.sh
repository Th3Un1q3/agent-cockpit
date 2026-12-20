#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

workspace="$tmp/workspace"
home="$tmp/home"
fakebin="$tmp/bin"
logs="$tmp/logs"
mkdir -p "$workspace/mcp" "$workspace/.devcontainer" "$home" "$fakebin" "$logs"

cp "$repo_root/justfile" "$workspace/justfile"
cp "$repo_root/.devcontainer/gitconfig" "$workspace/.devcontainer/gitconfig"
cp "$repo_root/AGENTS.md" "$workspace/AGENTS.md"
cp "$repo_root/mcp/servers.json" "$workspace/mcp/servers.json"
cp "$repo_root/.env.example" "$workspace/.env.example"
cp -a "$repo_root/scripts" "$workspace/scripts"

source "$repo_root/tests/lib.sh"

# Start stale and keep user content so setup has to patch only the managed block.
python3 - "$workspace/AGENTS.md" <<'PY'
import sys
path = sys.argv[1]
text = open(path).read()
start = text.index("<!-- agent-cockpit:begin -->")
end = text.index("<!-- agent-cockpit:end -->")
open(path, "w").write(
    text[:start] + "<!-- agent-cockpit:begin -->\nstale\n" + text[end:]
    + "\n## Project notes\n\nKeep me.\n"
)
PY

ln -s "$(command -v node)" "$fakebin/node"
ln -s "$(command -v just)" "$fakebin/just"
ln -s "$(command -v git)" "$fakebin/git"
ln -s /bin/bash "$fakebin/bash"
ln -s /bin/sh "$fakebin/sh"
ln -s "$(command -v cat)" "$fakebin/cat"
ln -s "$(command -v mkdir)" "$fakebin/mkdir"
ln -s "$(command -v chmod)" "$fakebin/chmod"

cat > "$fakebin/gh" <<'SH'
#!/usr/bin/env bash
if [ "$1" = "--version" ]; then echo "gh version 9.9.9 (test)"; exit 0; fi
if [ "$1" = "auth" ] && [ "$2" = "status" ]; then exit 0; fi
exit 0
SH

cat > "$fakebin/curl" <<'SH'
#!/usr/bin/env bash
url=""
for argument in "$@"; do url="$argument"; done
printf '%s\n' "$*" >> "$SETUP_CURL_LOG"
case "$url" in
  *browse/install*)
    [ "${SETUP_CURL_FAIL:-0}" = "1" ] && { echo "network down" >&2; exit 1; }
    cat <<'SCRIPT'
if [ -n "${SETUP_BROWSE_ARGS:-}" ]; then printf '%s\n' "$*" >> "$SETUP_BROWSE_ARGS"; fi
mkdir -p "$HOME/.local/bin"
printf '%s\n' '#!/usr/bin/env bash' 'if [ "$1" = "--version" ]; then echo "browse 0.5.1 (test)"; exit 0; fi' 'exit 0' \
  > "$HOME/.local/bin/browse"
chmod +x "$HOME/.local/bin/browse"
SCRIPT
    ;;
  *opencode.ai*)
    [ "${SETUP_CURL_FAIL:-0}" = "1" ] && { echo "network down" >&2; exit 1; }
    mkdir -p "$HOME/.opencode/bin"
    printf '%s\n' '#!/usr/bin/env bash' 'echo "opencode v9.9.9 (installed)"' \
      > "$HOME/.opencode/bin/opencode"
    chmod +x "$HOME/.opencode/bin/opencode"
    ;;
esac
SH

cat > "$fakebin/sudo" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$SETUP_SUDO_LOG"
case "$*" in
  *'apt-get install'*)
    printf '%s\n' '#!/usr/bin/env bash' 'echo "pdftotext 1.0 (test)"' > "$FAKEBIN/pdftotext"
    chmod +x "$FAKEBIN/pdftotext"
    ;;
esac
exit 0
SH

chmod +x "$fakebin/gh" "$fakebin/curl" "$fakebin/sudo"
safe_path="$fakebin"

run_setup() {
  ( cd "$workspace" && HOME="$home" PATH="$safe_path" \
      CONTEXT7_API_KEY="test-key-123" \
      SETUP_CURL_FAIL="${SETUP_CURL_FAIL:-0}" \
      SETUP_CURL_LOG="$logs/curl.log" \
      SETUP_SUDO_LOG="$logs/sudo.log" \
      SETUP_BROWSE_ARGS="$logs/browse-args.log" \
      FAKEBIN="$fakebin" \
      node "$workspace/scripts/provision.mjs" "$workspace" "$@" )
}

check "postCreate calls just setup" \
  grep -q '"postCreateCommand": "just setup"' "$repo_root/.devcontainer/devcontainer.json"
check "justfile exposes the setup recipe" grep -q '^setup \*args:' "$repo_root/justfile"
check "post-create hook is removed" test ! -e "$repo_root/.devcontainer/hooks/post-create.sh"
check "opencode installer lives only in provisioning" \
  bash -c "! grep -R -n 'curl.*opencode.ai' '$repo_root/scripts' | grep -v 'scripts/provision.mjs:'"

# Fresh container setup installs all missing software and patches the agentic setup.
set +e
output="$(run_setup 2>&1)"
status=$?
set -e
check "setup exits zero on a fresh workspace" test "$status" -eq 0
check "setup creates .env from the example" test -f "$workspace/.env"
check "setup creates the ownership directories" test -d "$home/.local/share/opencode"
check "setup creates the browse data directory" test -d "$home/.local/share/browse"
check "setup wires the git-config include" grep -q "gitconfig" "$home/.gitconfig"
check "setup installs opencode" test -x "$home/.opencode/bin/opencode"
check "setup installs browse" test -x "$home/.local/bin/browse"
check "setup installs poppler-utils" test -x "$fakebin/pdftotext"
check "setup invokes the opencode installer" contains "$(cat "$logs/curl.log")" "opencode.ai/v2/install"
check "setup invokes the browse installer" contains "$(cat "$logs/curl.log")" "browse/install"
check "setup leaves browse agent config to the project" contains "$(cat "$logs/browse-args.log")" "--agent none"
check "setup uses apt for poppler-utils" contains "$(cat "$logs/sudo.log")" "poppler-utils"
check "setup patches the managed AGENTS block" grep -q 'Use `just` for everything' "$workspace/AGENTS.md"
check "setup preserves user AGENTS notes" grep -q 'Keep me.' "$workspace/AGENTS.md"
check "setup generates the MCP config" test -f "$workspace/opencode.jsonc"
check "generated config references context7 env" \
  grep -q 'Bearer {env:CONTEXT7_API_KEY}' "$workspace/opencode.jsonc"
check "generated config includes browse" grep -q '"/home/vscode/.local/bin/browse"' "$workspace/opencode.jsonc"

# Setup check mode exits 0 when everything is in place; the just recipe forwards --check.
set +e
output="$(run_setup --check 2>&1)"
status=$?
set -e
check "setup check passes when current" test "$status" -eq 0
check "setup check reports no actions" contains "$output" "0 actions"
set +e
output="$(cd "$workspace" && HOME="$home" PATH="$safe_path" \
  CONTEXT7_API_KEY="test-key-123" SETUP_CURL_LOG="$logs/curl.log" \
  SETUP_SUDO_LOG="$logs/sudo.log" SETUP_BROWSE_ARGS="$logs/browse-args.log" \
  FAKEBIN="$fakebin" just setup --check 2>&1)"
status=$?
set -e
check "just setup runs the provisioning check" test "$status" -eq 0
check "just setup forwards --check" contains "$output" "0 actions"

# Running setup again is a no-op for installed tools.
: > "$logs/curl.log"
: > "$logs/sudo.log"
set +e
output="$(run_setup 2>&1)"
status=$?
set -e
check "second setup run still passes" test "$status" -eq 0
check "second setup run skips installers" test ! -s "$logs/curl.log"
check "second setup run skips apt" test ! -s "$logs/sudo.log"

# Existing OpenCode stays untouched even if OPENCODE_VERSION changes.
printf '#!/usr/bin/env bash\necho custom-opencode\n' > "$home/.opencode/bin/opencode"
chmod +x "$home/.opencode/bin/opencode"
printf 'OPENCODE_VERSION=9.9.9\n' >> "$workspace/.env"
: > "$logs/curl.log"
run_setup >/dev/null 2>&1
check "existing opencode is left alone" grep -q custom-opencode "$home/.opencode/bin/opencode"
check "existing installs are not overwritten" test ! -s "$logs/curl.log"

# Setup tries every missing install and reports all failures.
rm -f "$home/.opencode/bin/opencode" "$home/.local/bin/browse" "$fakebin/pdftotext"
: > "$logs/curl.log"
set +e
output="$(SETUP_CURL_FAIL=1 run_setup 2>&1)"
status=$?
set -e
check "setup fails when installs fail" test "$status" -ne 0
check "setup reports the opencode failure" contains "$output" "tool.opencode"
check "setup reports the browse failure" contains "$output" "tool.browse"
check "setup tries both installers" contains "$(cat "$logs/curl.log")" "opencode.ai/v2/install"
check "setup tries the second installer too" contains "$(cat "$logs/curl.log")" "browse/install"
check "setup reports installer failure details" contains "$output" "network down"

# Check mode is read-only and reports every missing piece.
check_workspace="$tmp/check-workspace"
check_home="$tmp/check-home"
check_bin="$tmp/check-bin"
mkdir -p "$check_workspace/mcp" "$check_workspace/.devcontainer" "$check_home" "$check_bin"
cp "$repo_root/justfile" "$check_workspace/justfile"
cp "$repo_root/.devcontainer/gitconfig" "$check_workspace/.devcontainer/gitconfig"
cp "$repo_root/AGENTS.md" "$check_workspace/AGENTS.md"
cp "$repo_root/mcp/servers.json" "$check_workspace/mcp/servers.json"
cp "$repo_root/.env.example" "$check_workspace/.env.example"
cp -a "$repo_root/scripts" "$check_workspace/scripts"
ln -s "$(command -v node)" "$check_bin/node"
ln -s "$(command -v just)" "$check_bin/just"
ln -s "$(command -v git)" "$check_bin/git"
ln -s /bin/bash "$check_bin/bash"
ln -s /bin/sh "$check_bin/sh"
printf '%s\n' '#!/usr/bin/env bash' 'echo "gh version 9.9.9 (test)"' > "$check_bin/gh"
chmod +x "$check_bin/gh"
set +e
output="$(HOME="$check_home" PATH="$check_bin" \
  node "$check_workspace/scripts/provision.mjs" "$check_workspace" --check 2>&1)"
status=$?
set -e
check "setup check fails with missing pieces" test "$status" -ne 0
check "setup check names the missing .env" contains "$output" "config.env"
check "setup check names the missing opencode" contains "$output" "tool.opencode"
check "setup check names the missing browse" contains "$output" "tool.browse"
check "setup check writes no .env" test ! -e "$check_workspace/.env"
check "setup check creates no home directories" test ! -d "$check_home/.local"
check "setup check generates no MCP config" test ! -e "$check_workspace/opencode.jsonc"
set +e
node "$check_workspace/scripts/provision.mjs" "$check_workspace" --bogus >/dev/null 2>&1
status=$?
set -e
check "setup check exits 2 on a broken invocation" test "$status" -eq 2

report
