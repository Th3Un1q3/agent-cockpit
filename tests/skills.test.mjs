import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createWorkspace, repoRoot } from "./harness.mjs";

const STUB = `#!/usr/bin/env bash
log="\${SKILLS_LOG:?}"
printf 'argv: %s\\n' "$*" >> "$log"
printf 'env: OPENCODE=%s AI_AGENT=%s CLAUDECODE=%s\\n' \\
  "\${OPENCODE-unset}" "\${AI_AGENT-unset}" "\${CLAUDECODE-unset}" >> "$log"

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
      printf -- '---\\nname: %s\\ndescription: fake\\n---\\n' "$name" > ".agents/skills/$name/SKILL.md"
      printf 'installed %s\\n' "$name"
    fi
    ;;
esac
exit 0
`;

test("skills catalogue and install flows", () => {
  const ws = createWorkspace();
  const log = join(ws.root, "npx.log");
  ws.stub("npx", STUB);

  const runSkills = (args, overrides = {}) =>
    ws.runScript("scripts/skills.mjs", [ws.root, ...args], {
      env: {
        SKILLS_LOG: log,
        OPENCODE: "1",
        AI_AGENT: "1",
        CLAUDECODE: "1",
        ...overrides,
      },
    });
  const clearLog = () => ws.write("npx.log", "");
  const readLog = () => (ws.exists("npx.log") ? ws.read("npx.log") : "");

  clearLog();
  const listed = runSkills(["list"]);
  assert.match(listed.output, /manage-skills/);
  assert.match(listed.output, /Manage third-party skills through their full lifecycle with/);
  assert.match(listed.output, /the skills CLI — initialize project policy, and more\./);
  assert.doesNotMatch(listed.output, /Tip:/);
  assert.match(listed.output, /offers 2 skills/);
  assert.match(listed.output, /just skills add/);
  assert.equal(ws.exists(".agents"), false);
  assert.match(readLog(), /add Th3Un1q3\/agent-cockpit@v0\.1\.1 -l/);
  assert.match(readLog(), /skills@1\.10\.1/);

  clearLog();
  const added = runSkills(["add", "manage-skills"]);
  assert.equal(ws.exists(".agents/skills/manage-skills/SKILL.md"), true);
  assert.match(added.output, /Installed manage-skills/);
  assert.match(readLog(), /-s manage-skills/);
  assert.match(readLog(), /skills@1\.10\.1 add Th3Un1q3\/agent-cockpit@v0\.1\.1 -s manage-skills/);
  assert.match(readLog(), /--yes/);

  clearLog();
  const missing = runSkills(["add", "missing"]);
  assert.notEqual(missing.status, 0);
  assert.match(missing.output, /cannot install/);

  clearLog();
  runSkills(["list"]);
  assert.match(readLog(), /OPENCODE=unset AI_AGENT=unset CLAUDECODE=unset/);

  clearLog();
  runSkills(["list"], { AGENT_COCKPIT_SKILLS_SOURCE: "example/override-source" });
  assert.match(readLog(), /add example\/override-source -l/);

  clearLog();
  runSkills(["list"], { SKILLS_CLI_VERSION: "9.9.9" });
  assert.match(readLog(), /skills@9\.9\.9/);

  const unknownAction = runSkills(["bogus"]);
  assert.equal(unknownAction.status, 2);
  assert.match(unknownAction.output, /unknown action: bogus/);

  ws.remove(".local/state/agent-cockpit/skills-notice");
  const firstNotice = runSkills(["notice"]);
  assert.match(firstNotice.output, /manage-skills/);
  const laterNotice = runSkills(["notice"]);
  assert.match(laterNotice.output, /just skills/);
  assert.doesNotMatch(laterNotice.output, /manage-skills/);

  const catalogPath = join(repoRoot, "catalog.md");
  if (existsSync(catalogPath)) {
    const catalog = readFileSync(catalogPath, "utf8").split("\n");
    const offeredIndex = catalog.findIndex((line) => line.startsWith("## Offered to consumers"));
    const installedIndex = catalog.findIndex((line) =>
      line.startsWith("## Installed in this repo only"),
    );
    assert.ok(offeredIndex >= 0 && installedIndex > offeredIndex);
    const section = catalog.slice(offeredIndex, installedIndex).join("\n");
    assert.equal((section.match(/`manage-skills`/g) ?? []).length, 1);
    assert.equal((section.match(/`conventional-commit`/g) ?? []).length, 1);
    assert.equal((section.match(/`writing`/g) ?? []).length, 1);
    assert.doesNotMatch(section, /environment-check/);
  }
});
