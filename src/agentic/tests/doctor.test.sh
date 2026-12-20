#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"

workspace="$tmp/workspace"
home="$tmp/home"
fakebin="$tmp/bin"
install_log="$tmp/install.log"
browse_args="$tmp/browse-args.log"
cleanup() {
  rm -rf "$tmp"
}
trap cleanup EXIT
mkdir -p "$workspace/mcp" "$workspace/scripts" "$workspace/.devcontainer" "$home" "$fakebin"

cp "$repo_root/justfile" "$workspace/justfile"
cp "$repo_root/.devcontainer/gitconfig" "$workspace/.devcontainer/gitconfig"
cp "$repo_root/AGENTS.md" "$workspace/AGENTS.md"
cp "$repo_root/mcp/servers.json" "$workspace/mcp/servers.json"
cp "$repo_root/.env.example" "$workspace/.env.example"
cp -a "$repo_root/scripts/." "$workspace/scripts/"

source "$repo_root/tests/lib.sh"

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
if [ -n "${DOCTOR_INSTALL_LOG:-}" ]; then echo "$url" >> "$DOCTOR_INSTALL_LOG"; fi
case "$url" in
  *browse/install*)
    cat <<'SCRIPT'
if [ -n "${DOCTOR_BROWSE_ARGS:-}" ]; then printf '%s\n' "$*" >> "$DOCTOR_BROWSE_ARGS"; fi
mkdir -p "$HOME/.local/bin"
printf '%s\n' '#!/usr/bin/env bash' 'if [ "$1" = "--version" ]; then echo "browse 0.5.1 (test)"; exit 0; fi' 'exit 0' \
  > "$HOME/.local/bin/browse"
chmod +x "$HOME/.local/bin/browse"
SCRIPT
    ;;
  *opencode.ai*)
    mkdir -p "$HOME/.opencode/bin"
    printf '%s\n' '#!/usr/bin/env bash' 'echo "opencode v9.9.9 (installed)"' \
      > "$HOME/.opencode/bin/opencode"
    chmod +x "$HOME/.opencode/bin/opencode"
    ;;
esac
SH

cat > "$fakebin/sudo" <<'SH'
#!/usr/bin/env bash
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

run_doctor() {
  ( cd "$workspace" && HOME="$home" PATH="$safe_path" \
      CONTEXT7_API_KEY="test-key-123" DOCTOR_INSTALL_LOG="$install_log" \
      DOCTOR_BROWSE_ARGS="$browse_args" FAKEBIN="$fakebin" \
      node "$workspace/scripts/doctor.mjs" "$workspace" "$@" )
}

run_doctor_without_context7() {
  (
    unset CONTEXT7_API_KEY
    cd "$workspace" || exit 1
    HOME="$home" PATH="$safe_path" \
      DOCTOR_INSTALL_LOG="$install_log" \
      DOCTOR_BROWSE_ARGS="$browse_args" FAKEBIN="$fakebin" \
      node "$workspace/scripts/doctor.mjs" "$workspace" "$@"
  )
}

# --version is the cheap smoke test the container start relies on.
check "version is printed" contains "$(node "$workspace/scripts/doctor.mjs" --version)" "doctor 1."

# A fresh workspace reports exactly what is missing, and --check changes nothing.
set +e
output="$(run_doctor --check 2>&1)"
status=$?
set -e
check "check mode exits non-zero with actions" test "$status" -ne 0
check "check names the container tool install" contains "$output" "tool.opencode"
check "check names the browse tool install" contains "$output" "tool.browse"
check "check names the system tool install" contains "$output" "tool.poppler"
check "check names the missing .env" contains "$output" "config.env"
check "check names the git include" contains "$output" "config.git"
check "check writes no .env" test ! -e "$workspace/.env"

# A real run repairs everything it owns.
output="$(run_doctor 2>&1)"
check "open code is installed into the user prefix" test -x "$home/.opencode/bin/opencode"
check "browse is installed into the user prefix" test -x "$home/.local/bin/browse"
check "poppler-utils is installed" test -x "$fakebin/pdftotext"
check "installer was invoked" contains "$(cat "$install_log")" "opencode.ai"
check "browse installer was invoked" contains "$(cat "$install_log")" "browse/install"
check "browse installer leaves agent config to the project" contains "$(cat "$browse_args")" "--agent none"
check "browse installer does not write global opencode config" \
  bash -c "! grep -q -- '--agent opencode' '$browse_args'"
check ".env is created from the example" test -f "$workspace/.env"
check "git config is wired" grep -q "gitconfig" "$home/.gitconfig"
check "ownership directories exist" test -d "$home/.local/share/opencode"
check "browse data directory exists" test -d "$home/.local/share/browse"
check "mcp config is generated" test -f "$workspace/opencode.jsonc"

set +e
output="$(run_doctor --check 2>&1)"
status=$?
set -e
check "check mode passes after repair" test "$status" -eq 0
check "quiet mode prints no ok lines" bash -c \
  "! HOME='$home' PATH='$safe_path' CONTEXT7_API_KEY=test-key-123 node '$workspace/scripts/doctor.mjs' '$workspace' --check --quiet | grep -q 'ok '"

# The managed block is repaired in place, and user content survives.
python3 - "$workspace/AGENTS.md" <<'PY'
import sys
path = sys.argv[1]
text = open(path).read()
start = text.index("<!-- agent-cockpit:begin -->")
end = text.index("<!-- agent-cockpit:end -->")
open(path, "w").write(text[:start] + "<!-- agent-cockpit:begin -->\nstale\n" + text[end:])
PY
printf '\n## Project notes\n\nKeep me.\n' >> "$workspace/AGENTS.md"

run_doctor >/dev/null 2>&1 || true
check "doctor rewrites a stale managed block" grep -q 'Use `just` for everything' "$workspace/AGENTS.md"
check "doctor keeps user content" grep -q 'Keep me.' "$workspace/AGENTS.md"
check "doctor is idempotent on the block" \
  bash -c "! HOME='$home' PATH='$safe_path' CONTEXT7_API_KEY=test-key-123 node '$workspace/scripts/doctor.mjs' '$workspace' --check --quiet | grep -q agent.agents"

# MCP config shape is repaired even when the Context7 credential is missing.
rm -f "$workspace/opencode.jsonc"
set +e
output="$(run_doctor_without_context7 2>&1)"
status=$?
set -e
check "doctor exits with credential action when context7 key is missing" test "$status" -ne 0
check "doctor repairs mcp config without context7 key" test -f "$workspace/opencode.jsonc"
check "repaired config references context7 env variable" \
  grep -q 'Bearer {env:CONTEXT7_API_KEY}' "$workspace/opencode.jsonc"
check "repaired config includes browse" grep -q '"/home/vscode/.local/bin/browse"' "$workspace/opencode.jsonc"

report
