#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

source "$repo_root/tests/lib.sh"

make_repo() {
  local name="$1" version="$2"
  local dir="$tmp/$name"
  mkdir -p "$dir/template"
  printf '{"version":"%s"}\n' "$version" > "$dir/template/devcontainer-template.json"
  git init -q "$dir"
  git -C "$dir" config user.email test@example.com
  git -C "$dir" config user.name test
  git -C "$dir" add .
  git -C "$dir" commit -qm fixture
  printf '%s' "$dir"
}

# run_decide captures the script's output and exit status into $output/$status
# so each case reads as arrange/act/assert.
run_decide() {
  output="$(node "$repo_root/tools/release-decision.mjs" "$@" 2>&1)" && status=0 || status=$?
}

repo="$(make_repo plain 0.1.0)"

run_decide --repo "$repo" --trigger push --before-version 0.1.0
check "unchanged version exits ok" test "$status" = "0"
check "unchanged version is a no-op" contains "$output" "decision=noop"

run_decide --repo "$repo" --trigger push --before-version 0.0.9
check "changed version exits ok" test "$status" = "0"
check "changed version releases" contains "$output" "decision=release"
check "changed version names its tag" contains "$output" "tag=v0.1.0"
check "changed version creates the tag" contains "$output" "skip_tag=false"
check "changed version proceeds" contains "$output" "proceed=true"

run_decide --repo "$repo" --trigger dispatch
check "dispatch releases without a version change" contains "$output" "decision=release"

run_decide --repo "$repo" --trigger workflow_dispatch
check "workflow_dispatch is the dispatch dialect" contains "$output" "decision=release"

run_decide --repo "$repo" --trigger dispatch --dry-run
check "dry run is reported" contains "$output" "dry_run=true"
check "dry run still decides release" contains "$output" "decision=release"

run_decide --repo "$repo" --trigger push
check "push without a before-version fails" test "$status" = "1"
check "push without a before-version is refused" contains "$output" "decision=refuse"

bad="$(make_repo bad 0.1)"
run_decide --repo "$bad" --trigger dispatch
check "malformed version fails" test "$status" = "1"
check "malformed version is refused" contains "$output" "decision=refuse"

run_decide --repo "$repo" --trigger dispatch --releases v0.1.0
check "release without a tag fails" test "$status" = "1"
check "release without a tag is refused" contains "$output" "decision=refuse"

git -C "$repo" tag v0.1.0
run_decide --repo "$repo" --trigger dispatch
check "tagged but unreleased resumes" contains "$output" "decision=resume"
check "resume skips tag creation" contains "$output" "skip_tag=true"

run_decide --repo "$repo" --trigger dispatch --releases v0.1.0
check "fully released version exits ok" test "$status" = "0"
check "fully released version is a no-op" contains "$output" "decision=noop"

report
