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

decide() {
  node "$repo_root/tools/release-decision.mjs" "$@" 2>&1
}

repo="$(make_repo plain 0.1.0)"

output="$(decide --repo "$repo" --trigger push --before-version 0.1.0)" && status=0 || status=$?
check "unchanged version exits ok" test "$status" = "0"
check "unchanged version is a no-op" contains "$output" "decision=noop"

output="$(decide --repo "$repo" --trigger push --before-version 0.0.9)" && status=0 || status=$?
check "changed version exits ok" test "$status" = "0"
check "changed version releases" contains "$output" "decision=release"
check "changed version names its tag" contains "$output" "tag=v0.1.0"
check "changed version creates the tag" contains "$output" "skip_tag=false"

output="$(decide --repo "$repo" --trigger dispatch)" && status=0 || status=$?
check "dispatch releases without a version change" contains "$output" "decision=release"

output="$(decide --repo "$repo" --trigger dispatch --dry-run)" && status=0 || status=$?
check "dry run is reported" contains "$output" "dry_run=true"
check "dry run still decides release" contains "$output" "decision=release"

output="$(decide --repo "$repo" --trigger push)" && status=0 || status=$?
check "push without a before-version fails" test "$status" = "1"
check "push without a before-version is refused" contains "$output" "decision=refuse"

bad="$(make_repo bad 0.1)"
output="$(decide --repo "$bad" --trigger dispatch)" && status=0 || status=$?
check "malformed version fails" test "$status" = "1"
check "malformed version is refused" contains "$output" "decision=refuse"

output="$(decide --repo "$repo" --trigger dispatch --releases v0.1.0)" && status=0 || status=$?
check "release without a tag fails" test "$status" = "1"
check "release without a tag is refused" contains "$output" "decision=refuse"

git -C "$repo" tag v0.1.0
output="$(decide --repo "$repo" --trigger dispatch)" && status=0 || status=$?
check "tagged but unreleased resumes" contains "$output" "decision=resume"
check "resume skips tag creation" contains "$output" "skip_tag=true"

output="$(decide --repo "$repo" --trigger dispatch --releases v0.1.0)" && status=0 || status=$?
check "fully released version exits ok" test "$status" = "0"
check "fully released version is a no-op" contains "$output" "decision=noop"

report
