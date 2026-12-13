#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

root="$tmp/repo"
home="$tmp/home"
fakebin="$tmp/bin"
log="$tmp/npx.log"
mkdir -p "$root/scripts" "$home" "$fakebin"

cp "$repo_root/scripts/skills.mjs" "$root/scripts/skills.mjs"

source "$repo_root/tests/lib.sh"

cat > "$fakebin/npx" <<'SH'
#!/usr/bin/env bash
log="${SKILLS_LOG:?}"
printf 'argv: %s\n' "$*" >> "$log"
printf 'env: OPENCODE=%s AI_AGENT=%s CLAUDECODE=%s\n' \
  "${OPENCODE-unset}" "${AI_AGENT-unset}" "${CLAUDECODE-unset}" >> "$log"

case " $* " in
  *" -l "*)
    cat <<'OUT'
│
◇  Source: Th3Un1q3/agent-cockpit
│
◇  Found 2 skills
│
◇  Available Skills
│
│    environment-check
│
│      Verify the container is healthy before starting,
│      and says so in one line.
│
│    other-skill
│
│      A second sample skill.
│
│    Tip: use the --yes (-y) and --global (-g) flags to install without prompts.
OUT
    ;;
  *" -s "*)
    name=""
    previous=""
    for argument in "$@"; do
      [ "$previous" = "-s" ] && name="$argument"
      previous="$argument"
    done
    if [ -n "$name" ] && [ "$name" != "missing" ]; then
      mkdir -p ".agents/skills/$name"
      printf -- '---\nname: %s\ndescription: fake\n---\n' "$name" > ".agents/skills/$name/SKILL.md"
      printf 'installed %s\n' "$name"
    fi
    ;;
esac
exit 0
SH
chmod +x "$fakebin/npx"

run_skills() {
  ( cd "$root" && HOME="$home" PATH="$fakebin:$PATH" SKILLS_LOG="$log" skills_entry "$@" )
}

# Wrapper so OPENCODE and friends are present in the environment, as they are
# inside an agent session. The CLI must scrub them before calling npx.
skills_entry() {
  OPENCODE=1 AI_AGENT=1 CLAUDECODE=1 \
    node "$root/scripts/skills.mjs" "$root" "$@"
}

output="$(run_skills list 2>&1)"
check "list names a skill" contains "$output" "environment-check"
check "list shows the description" contains "$output" "Verify the container is healthy"
check "list joins a wrapped description" contains "$output" "starting, and says so in one line."
check "list ignores the footer tip" bash -c "! grep -q 'Tip:' <<< \"\$1\"" _ "$output"
check "list counts only real skills" contains "$output" "offers 2 skills"
check "list shows the install hint" contains "$output" "just skills add"
check "list never installs" test ! -d "$root/.agents"
check "list passes -l to the CLI" contains "$(cat "$log")" "add Th3Un1q3/agent-cockpit -l"

: > "$log"
output="$(run_skills add environment-check 2>&1)"
check "add installs the named skill" test -f "$root/.agents/skills/environment-check/SKILL.md"
check "add reports success" contains "$output" "Installed environment-check"
check "add always names one skill" contains "$(cat "$log")" "-s environment-check"
check "add is non-interactive" contains "$(cat "$log")" "--yes"

: > "$log"
set +e
output="$(run_skills add missing 2>&1)"
status=$?
set -e
check "add fails when nothing was installed" test "$status" -ne 0
check "add explains the failure" contains "$output" "cannot install"

# The agent variables must not reach the CLI: it installs everything it sees when
# it detects an agent session.
: > "$log"
run_skills list >/dev/null 2>&1
check "agent variables are scrubbed" contains "$(cat "$log")" "OPENCODE=unset AI_AGENT=unset CLAUDECODE=unset"

# The catalogue is printed once per container, then replaced by a pointer.
rm -f "$home/.local/state/agent-cockpit/skills-notice"
output="$(run_skills notice 2>&1)"
check "first notice prints the catalogue" contains "$output" "environment-check"
output="$(run_skills notice 2>&1)"
check "later notice prints a pointer" contains "$output" "just skills"
check "later notice omits the catalogue" bash -c "! printf '%s' '$output' | grep -q environment-check"

# The catalogue leads with what consumers are offered, not this repo's installs.
# catalog.md is a repo-root document and never ships in the payload, so these
# assertions only run where it exists.
if [ -f "$repo_root/catalog.md" ]; then
  check "catalogue leads with the offered skills" \
    bash -c "awk '/^## Offered to consumers/{o=NR} /^## Installed in this repo only/{i=NR} END{exit !(o && i && o<i)}' '$repo_root/catalog.md'"
  check "offered section lists the authored skills" \
    bash -c "sed -n '/^## Offered to consumers/,/^## Installed in this repo only/p' '$repo_root/catalog.md' | grep -q 'manage-skills'"
fi

report
