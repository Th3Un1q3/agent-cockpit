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
│    manage-skills
│
│      Manage third-party skills through their full lifecycle with
│      the skills CLI — initialize project policy, and more.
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
check "list names a skill" contains "$output" "manage-skills"
check "list shows the description" contains "$output" "Manage third-party skills through their full lifecycle with"
check "list joins a wrapped description" contains "$output" "the skills CLI — initialize project policy, and more."
check "list ignores the footer tip" bash -c "! grep -q 'Tip:' <<< \"\$1\"" _ "$output"
check "list counts only real skills" contains "$output" "offers 2 skills"
check "list shows the install hint" contains "$output" "just skills add"
check "list never installs" test ! -d "$root/.agents"
# Bump this literal with the template version; tools/dist.test.sh enforces
# the scripts/skills.mjs pin against template/devcontainer-template.json.
check "list passes -l to the CLI" contains "$(cat "$log")" "add Th3Un1q3/agent-cockpit@v0.1.1 -l"
check "CLI version is pinned by default" contains "$(cat "$log")" "skills@1.10.1"

: > "$log"
output="$(run_skills add manage-skills 2>&1)"
check "add installs the named skill" test -f "$root/.agents/skills/manage-skills/SKILL.md"
check "add reports success" contains "$output" "Installed manage-skills"
check "add always names one skill" contains "$(cat "$log")" "-s manage-skills"
check "add uses the pinned source and CLI" contains "$(cat "$log")" "skills@1.10.1 add Th3Un1q3/agent-cockpit@v0.1.1 -s manage-skills"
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

# Maintainer overrides still win over the pinned defaults.
: > "$log"
AGENT_COCKPIT_SKILLS_SOURCE=example/override-source run_skills list >/dev/null 2>&1
check "source env override wins" contains "$(cat "$log")" "add example/override-source -l"

: > "$log"
SKILLS_CLI_VERSION=9.9.9 run_skills list >/dev/null 2>&1
check "CLI version env override wins" contains "$(cat "$log")" "skills@9.9.9"

# The catalogue is printed once per container, then replaced by a pointer.
rm -f "$home/.local/state/agent-cockpit/skills-notice"
output="$(run_skills notice 2>&1)"
check "first notice prints the catalogue" contains "$output" "manage-skills"
output="$(run_skills notice 2>&1)"
check "later notice prints a pointer" contains "$output" "just skills"
check "later notice omits the catalogue" bash -c "! printf '%s' '$output' | grep -q manage-skills"

# The catalogue leads with what consumers are offered, not this repo's installs.
# catalog.md is a repo-root document and never ships in the payload, so these
# assertions only run where it exists.
offered_heading='## Offered to consumers'
installed_heading='## Installed in this repo only'
catalogue_section() {
  sed -n "/^${offered_heading}/,/^${installed_heading}/p" "$repo_root/catalog.md"
}
catalogue_leads_with_offered_skills() {
  local offered_line installed_line
  offered_line="$(grep -nF "$offered_heading" "$repo_root/catalog.md" | head -1 | cut -d: -f1)"
  installed_line="$(grep -nF "$installed_heading" "$repo_root/catalog.md" | head -1 | cut -d: -f1)"
  [ -n "$offered_line" ] && [ -n "$installed_line" ] && [ "$offered_line" -lt "$installed_line" ]
}
catalogue_offers_each_authored_skill_once() {
  # Must cover exactly the authored skills in skills/; extend this when a
  # nominated skill (#10) joins the library.
  local count
  count="$(catalogue_section | grep -oF '`manage-skills`' | wc -l)"
  [ "$count" -eq 1 ]
}
catalogue_does_not_offer_environment_check() {
  ! catalogue_section | grep -q 'environment-check'
}
if [ -f "$repo_root/catalog.md" ]; then
  check "catalogue leads with the offered skills" catalogue_leads_with_offered_skills
  check "offered section lists each authored skill once" catalogue_offers_each_authored_skill_once
  check "placeholder skill is not offered" catalogue_does_not_offer_environment_check
fi

report
