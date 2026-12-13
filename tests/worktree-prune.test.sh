#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
source "$repo_root/tests/lib.sh"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

origin="$tmp/origin"
old="2000-01-01T00:00:00Z"

git init -q -b main "$origin"
git -C "$origin" config user.email "test@example.com"
git -C "$origin" config user.name "Test"
printf 'one\n' > "$origin/file.txt"
git -C "$origin" add -A
git -C "$origin" commit -qm "initial"

# A merged branch with an old commit, a merged branch left dirty, an unmerged
# branch, and a merged branch whose commit is recent.
git -C "$origin" worktree add -q -b feat/landed "$tmp/landed"
printf 'landed\n' > "$tmp/landed/landed.txt"
git -C "$tmp/landed" add -A
GIT_AUTHOR_DATE="$old" GIT_COMMITTER_DATE="$old" \
  git -C "$tmp/landed" commit -qm "landed"
git -C "$origin" merge -q --ff-only feat/landed

git -C "$origin" worktree add -q -b feat/dirty "$tmp/dirty"
printf 'dirty\n' > "$tmp/dirty/dirty.txt"
git -C "$tmp/dirty" add -A
GIT_AUTHOR_DATE="$old" GIT_COMMITTER_DATE="$old" \
  git -C "$tmp/dirty" commit -qm "dirty"
git -C "$origin" merge -q --ff-only feat/dirty
printf 'uncommitted\n' >> "$tmp/dirty/file.txt"

git -C "$origin" worktree add -q -b feat/wip "$tmp/wip"
printf 'wip\n' > "$tmp/wip/wip.txt"
git -C "$tmp/wip" add -A
GIT_AUTHOR_DATE="$old" GIT_COMMITTER_DATE="$old" \
  git -C "$tmp/wip" commit -qm "wip"

git -C "$origin" worktree add -q -b feat/fresh "$tmp/fresh"
printf 'fresh\n' > "$tmp/fresh/fresh.txt"
git -C "$tmp/fresh" add -A
git -C "$tmp/fresh" commit -qm "fresh"
git -C "$origin" merge -q --ff-only feat/fresh

dir_present() { [ -d "$tmp/$1" ]; }
ref_present() { git -C "$origin" show-ref --verify --quiet "refs/heads/$1"; }
ref_absent() { ! ref_present "$1"; }

# --dry-run reports the removal and changes nothing.
set +e
output="$(node "$repo_root/scripts/worktree-prune.mjs" "$origin" --dry-run 2>&1)"
status=$?
set -e

check "dry run exits 0" test "$status" -eq 0
check "dry run reports the stale worktree" contains "$output" "would remove feat/landed"
check "dry run keeps the worktree" dir_present landed
check "dry run keeps the branch" ref_present feat/landed
check "dry run keeps the dirty worktree" contains "$output" "kept feat/dirty: uncommitted changes"
check "dry run keeps the unmerged worktree" contains "$output" "kept feat/wip: not merged into main"
check "dry run keeps the fresh worktree" contains "$output" "kept feat/fresh: recent commit"
check "dry run names the main worktree" contains "$output" "main worktree"

# A stale worktree is removed together with its merged branch.
set +e
output="$(node "$repo_root/scripts/worktree-prune.mjs" "$origin" 2>&1)"
status=$?
set -e

check "prune exits 0" test "$status" -eq 0
check "prune deletes the directory" test ! -d "$tmp/landed"
check "prune deletes the branch" ref_absent feat/landed
check "prune reports the removal" contains "$output" "removed feat/landed"
check "prune keeps the trunk worktree" dir_present origin
check "prune keeps the dirty worktree" dir_present dirty
check "prune keeps the unmerged worktree" dir_present wip
check "prune keeps the fresh worktree" dir_present fresh
check "prune summary counts one removal" contains "$output" "1 removed, 3 kept"

# The idle threshold is a guard, not a hard rule.
set +e
output="$(node "$repo_root/scripts/worktree-prune.mjs" "$origin" --idle-days 0 2>&1)"
status=$?
set -e

check "idle override exits 0" test "$status" -eq 0
check "idle override removes the recent worktree" test ! -d "$tmp/fresh"
check "idle override still keeps the dirty worktree" dir_present dirty
check "idle override still keeps the unmerged worktree" dir_present wip
check "idle override summary counts one removal" contains "$output" "1 removed, 2 kept"

# A locked worktree is never touched.
git -C "$origin" worktree add -q -b feat/locked "$tmp/locked"
git -C "$origin" worktree lock "$tmp/locked"
set +e
output="$(node "$repo_root/scripts/worktree-prune.mjs" "$origin" --idle-days 0 2>&1)"
status=$?
set -e
check "locked run exits 0" test "$status" -eq 0
check "locked worktree is kept" contains "$output" "kept feat/locked: locked"
check "locked worktree survives" dir_present locked

report
