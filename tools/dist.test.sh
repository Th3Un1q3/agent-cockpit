#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

source "$repo_root/tests/lib.sh"

# Work on a copy so the repository's own payload is never touched.
copy="$tmp/repo"
mkdir -p "$copy"
( cd "$repo_root" && tar --exclude=.tmp --exclude=.git -cf - . ) | ( cd "$copy" && tar -xf - )

run_dist() {
  node "$copy/tools/dist.mjs" "$copy" "$@"
}

run_dist >/dev/null

payload="$copy/src/agentic"

check "payload has the container definition" test -f "$payload/.devcontainer/devcontainer.json"
check "payload has the feature lock" test -f "$payload/.devcontainer/devcontainer-lock.json"
check "payload has the template metadata" test -f "$payload/devcontainer-template.json"
check "payload has the harness scripts" test -f "$payload/scripts/doctor.mjs"
check "payload has the test suite" test -f "$payload/tests/run.sh"
check "payload has the justfile" test -f "$payload/justfile"
check "payload has the managed AGENTS.md" grep -q 'agent-cockpit:begin' "$payload/AGENTS.md"
check "template licenseURL targets the default branch" \
  grep -q 'blob/master/LICENSE' "$payload/devcontainer-template.json"
check "payload volume is per-project" \
  grep -Fq 'source=agent-cockpit-${localWorkspaceFolderBasename}-opencode-data' "$payload/.devcontainer/devcontainer.json"
check "payload forwards the browse relay port" \
  grep -Fq '"forwardPorts": [19988]' "$payload/.devcontainer/devcontainer.json"
check "payload persists browse pairing data" \
  grep -Fq 'source=agent-cockpit-${localWorkspaceFolderBasename}-browse-data,target=/home/vscode/.local/share/browse,type=volume' "$payload/.devcontainer/devcontainer.json"
check "payload configures the browse MCP server" \
  grep -Fq '"browse": {' "$payload/opencode.jsonc"
skills_source_pin_matches_template() {
  node -e '
    const fs = require("fs");
    const version = JSON.parse(fs.readFileSync(process.argv[1], "utf8")).version;
    const shipped = fs.readFileSync(process.argv[2], "utf8");
    const sourcePin = shipped.match(/DEFAULT_SOURCE\s*=\s*"([^"]+)"/)?.[1];
    process.exit(sourcePin === `Th3Un1q3/agent-cockpit@v${version}` ? 0 : 1);
  ' "$copy/template/devcontainer-template.json" "$copy/scripts/skills.mjs"
}
skills_cli_pin_matches_policy() {
  node -e '
    const fs = require("fs");
    const shipped = fs.readFileSync(process.argv[1], "utf8");
    const cliPin = shipped.match(/DEFAULT_CLI_VERSION\s*=\s*"([^"]+)"/)?.[1];
    const policy = fs.readFileSync(process.argv[2], "utf8");
    const policyPin = policy.match(/"cli"\s*:\s*\{\s*"version"\s*:\s*"([^"]+)"/)?.[1];
    process.exit(cliPin && cliPin === policyPin ? 0 : 1);
  ' "$copy/scripts/skills.mjs" "$copy/skills/manage-skills/policy.default.jsonc"
}
pinned_examples_in_docs() {
  local version
  version="$(node -p "require('$copy/template/devcontainer-template.json').version")"
  grep -Fq "Th3Un1q3/agent-cockpit@v$version" "$copy/README.md" &&
    grep -Fq "Th3Un1q3/agent-cockpit@v$version" "$copy/catalog.md"
}
check "skills source pin matches template version" skills_source_pin_matches_template
check "skills CLI pin matches manage-skills policy" skills_cli_pin_matches_policy
check "pinned source examples in docs" pinned_examples_in_docs

# The three things that must never ship.
check "payload excludes the skills library" test ! -e "$payload/skills"
check "payload excludes the docs" test ! -e "$payload/README.md" -a ! -e "$payload/ROADMAP.md"
check "payload excludes the maintainer tooling" test ! -e "$payload/tools"
check "payload excludes this repository's notes" \
  bash -c "! grep -q 'repository is the cockpit itself' '$payload/AGENTS.md'"
check "payload justfile has no maintainer import" \
  bash -c "! grep -q 'tools/dev.just' '$payload/justfile'"
check "payload justfile still has the harness recipes" \
  grep -q '^doctor \*args:' "$payload/justfile"

# The payload's own test suite must pass from inside a consumer-shaped tree.
check "payload tests pass" bash "$payload/tests/run.sh"

# Idempotence and drift detection.
cp "$payload/justfile" "$tmp/justfile.clean"
check "check passes on a fresh payload" run_dist --check

printf '\n# drift\n' >> "$payload/justfile"
set +e
output="$(run_dist --check 2>&1)"
status=$?
set -e
check "check rejects a stale payload" test "$status" -ne 0
check "check names the drift" contains "$output" "differs justfile"

rm -f "$payload/scripts/doctor.mjs"
set +e
output="$(run_dist --check 2>&1)"
status=$?
set -e
check "check rejects a missing file" test "$status" -ne 0
check "check names the missing file" contains "$output" "payload is missing: scripts/doctor.mjs"

# Rebuilding heals both drifts.
run_dist >/dev/null
check "rebuild heals the payload" run_dist --check

report
