#!/usr/bin/env node
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build, compare } from "../tools/dist.mjs";

test("dist inventory and drift checks", () => {
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const distScript = join(repoRoot, "tools/dist.mjs");
const work = mkdtempSync(join(tmpdir(), "agent-cockpit-dist-test-"));
const payload = join(work, "payload");

let passed = 0;
let failed = 0;

function check(name, assertion) {
  try {
    assertion();
    console.log(`ok   ${name}`);
    passed += 1;
  } catch (error) {
    console.log(`FAIL ${name}`);
    const message = error?.message ? String(error.message) : String(error);
    console.log(`     ${message.split("\n")[0]}`);
    failed += 1;
  }
}

function contains(value, needle) {
  assert.ok(value.includes(needle), `expected to find ${JSON.stringify(needle)} in:\n${value}`);
}

const read = (path) => readFileSync(path, "utf8");
const runDist = (root, args = []) => {
  const result = spawnSync(process.execPath, [distScript, root, ...args], { encoding: "utf8" });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
};
const modeOf = (path) => statSync(path).mode & 0o777;
const flipExecute = (path) => {
  const mode = modeOf(path);
  chmodSync(path, mode & 0o111 ? mode & ~0o111 : mode | 0o111);
};

function makeFixture(name) {
  const root = join(work, name);
  for (const entry of [
    ".devcontainer",
    ".opencode",
    "mcp",
    "scripts",
    "tests",
    "template",
    ".env.example",
    ".gitignore",
    "AGENTS.md",
    "justfile",
    "opencode.jsonc",
  ]) {
    cpSync(join(repoRoot, entry), join(root, entry), { recursive: true });
  }
  return root;
}

try {
  check("fresh build matches compare", () => {
    build(repoRoot, payload);
    assert.deepEqual(compare(repoRoot, payload), []);
  });

  check("payload has the container definition", () => {
    assert.ok(existsSync(join(payload, ".devcontainer/devcontainer.json")));
  });
  check("payload has the feature lock", () => {
    assert.ok(existsSync(join(payload, ".devcontainer/devcontainer-lock.json")));
  });
  check("payload has the template metadata", () => {
    assert.ok(existsSync(join(payload, "devcontainer-template.json")));
  });
  check("payload has the harness scripts", () => {
    assert.ok(existsSync(join(payload, "scripts/doctor.mjs")));
  });
  check("payload has the test suite", () => {
    assert.ok(existsSync(join(payload, "tests/doctor.test.mjs")));
  });
  check("payload has the justfile", () => {
    assert.ok(existsSync(join(payload, "justfile")));
  });
  check("payload has the managed AGENTS.md", () => {
    assert.ok(read(join(payload, "AGENTS.md")).includes("agent-cockpit:begin"));
  });
  check("template licenseURL targets the default branch", () => {
    assert.ok(read(join(payload, "devcontainer-template.json")).includes("blob/master/LICENSE"));
  });
  check("payload volume is per-project", () => {
    assert.ok(
      read(join(payload, ".devcontainer/devcontainer.json")).includes(
        "source=agent-cockpit-${localWorkspaceFolderBasename}-opencode-data",
      ),
    );
  });
  check("payload forwards the browse relay port", () => {
    assert.ok(read(join(payload, ".devcontainer/devcontainer.json")).includes('"forwardPorts": [19988]'));
  });
  check("payload persists browse pairing data", () => {
    assert.ok(
      read(join(payload, ".devcontainer/devcontainer.json")).includes(
        "source=agent-cockpit-${localWorkspaceFolderBasename}-browse-data,target=/home/vscode/.local/share/browse,type=volume",
      ),
    );
  });
  check("payload configures the browse MCP server", () => {
    assert.ok(read(join(payload, "opencode.jsonc")).includes('"browse": {'));
  });
  check("payload preserves file modes", () => {
    assert.equal(modeOf(join(payload, "tests/doctor.test.mjs")), modeOf(join(repoRoot, "tests/doctor.test.mjs")));
  });

  check("skills source pin matches template version", () => {
    const version = JSON.parse(read(join(repoRoot, "template/devcontainer-template.json"))).version;
    const shipped = read(join(payload, "scripts/skills.mjs"));
    const sourcePin = shipped.match(/DEFAULT_SOURCE\s*=\s*"([^"]+)"/)?.[1];
    assert.equal(sourcePin, `Th3Un1q3/agent-cockpit@v${version}`);
  });
  check("skills CLI pin matches manage-skills policy", () => {
    const shipped = read(join(payload, "scripts/provision.mjs"));
    const cliPin = shipped.match(/SKILLS_CLI_VERSION\s*=\s*"([^"]+)"/)?.[1];
    const policy = read(join(repoRoot, "skills/manage-skills/policy.default.jsonc"));
    const policyPin = policy.match(/"cli"\s*:\s*\{\s*"version"\s*:\s*"([^"]+)"/)?.[1];
    assert.ok(cliPin && cliPin === policyPin, `CLI pin ${cliPin} != policy pin ${policyPin}`);
  });
  check("pinned source examples in docs", () => {
    const version = JSON.parse(read(join(repoRoot, "template/devcontainer-template.json"))).version;
    assert.ok(read(join(repoRoot, "README.md")).includes(`Th3Un1q3/agent-cockpit@v${version}`));
    assert.ok(read(join(repoRoot, "catalog.md")).includes(`Th3Un1q3/agent-cockpit@v${version}`));
  });

  check("payload excludes the skills library", () => {
    assert.ok(!existsSync(join(payload, "skills")));
  });
  check("payload excludes the docs", () => {
    assert.ok(!existsSync(join(payload, "README.md")));
    assert.ok(!existsSync(join(payload, "docs")));
    assert.ok(!existsSync(join(payload, "catalog.md")));
  });
  check("payload excludes maintainer tooling", () => {
    assert.ok(!existsSync(join(payload, "tools")));
    assert.ok(!existsSync(join(payload, ".github")));
  });
  check("payload excludes installed third-party skills", () => {
    assert.ok(!existsSync(join(payload, ".agents")));
  });
  check("payload excludes this repository's notes", () => {
    assert.ok(!read(join(payload, "AGENTS.md")).includes("repository is the cockpit itself"));
  });
  check("payload justfile has no maintainer import", () => {
    assert.ok(!read(join(payload, "justfile")).includes("tools/dev.just"));
  });
  check("payload justfile still has the harness recipes", () => {
    contains(read(join(payload, "justfile")), "doctor *args:");
  });

  check("payload tests pass", () => {
    const files = readdirSync(join(payload, "tests"))
      .filter((name) => name.endsWith(".test.mjs"))
      .sort()
      .map((name) => join("tests", name));
    const result = spawnSync(process.execPath, ["--test", "--test-reporter=spec", ...files], {
      cwd: payload,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  });

  check("compare rejects a stale payload", () => {
    writeFileSync(join(payload, "justfile"), `${read(join(payload, "justfile"))}\n# drift\n`);
    const problems = compare(repoRoot, payload);
    contains(problems.join("\n"), "differs justfile");
    build(repoRoot, payload);
  });
  check("compare rejects a missing file", () => {
    rmSync(join(payload, "scripts/doctor.mjs"));
    const problems = compare(repoRoot, payload);
    contains(problems.join("\n"), "payload is missing: scripts/doctor.mjs");
    build(repoRoot, payload);
  });
  check("compare rejects an unlisted payload file", () => {
    writeFileSync(join(payload, "scripts/extra.mjs"), "// extra\n");
    const problems = compare(repoRoot, payload);
    contains(problems.join("\n"), "payload has an unlisted file: scripts/extra.mjs");
    build(repoRoot, payload);
  });
  check("compare rejects mode-only drift", () => {
    const script = join(payload, "tests/doctor.test.mjs");
    flipExecute(script);
    const problems = compare(repoRoot, payload);
    contains(problems.join("\n"), "mode differs tests/doctor.test.mjs");
    build(repoRoot, payload);
  });
  check("compare is clean after rebuilding", () => {
    assert.deepEqual(compare(repoRoot, payload), []);
  });

  const fixture = makeFixture("fixture");
  const fixturePayload = join(fixture, "src/agentic");

  check("fixture payload builds cleanly", () => {
    build(fixture, fixturePayload);
    assert.deepEqual(compare(fixture, fixturePayload), []);
  });
  check("unaccounted file under a packed directory fails compare", () => {
    const added = join(fixture, "scripts/unlisted-helper.mjs");
    writeFileSync(added, "// not in the inventory\n");
    try {
      const problems = compare(fixture, fixturePayload);
      contains(problems.join("\n"), "unaccounted file: scripts/unlisted-helper.mjs");
    } finally {
      rmSync(added);
    }
  });
  check("dist --check names an unaccounted file", () => {
    const added = join(fixture, "scripts/unlisted-helper.mjs");
    writeFileSync(added, "// not in the inventory\n");
    try {
      const result = runDist(fixture, ["--check"]);
      assert.notEqual(result.status, 0);
      contains(result.output, "scripts/unlisted-helper.mjs");
    } finally {
      rmSync(added);
    }
  });
  check("build refuses an unaccounted file", () => {
    const added = join(fixture, "scripts/unlisted-helper.mjs");
    writeFileSync(added, "// not in the inventory\n");
    try {
      assert.throws(
        () => build(fixture, join(work, "refused-payload")),
        /unaccounted file: scripts\/unlisted-helper\.mjs/,
      );
    } finally {
      rmSync(added);
    }
  });
  check("missing listed source fails compare", () => {
    const source = join(fixture, "scripts/doctor.mjs");
    const backup = join(work, "doctor.mjs.backup");
    renameSync(source, backup);
    try {
      const problems = compare(fixture, fixturePayload);
      contains(problems.join("\n"), "listed source is missing: scripts/doctor.mjs");
    } finally {
      renameSync(backup, source);
    }
  });
  check("dist --check rejects mode-only drift", () => {
    const script = join(fixturePayload, "tests/doctor.test.mjs");
    flipExecute(script);
    const result = runDist(fixture, ["--check"]);
    assert.notEqual(result.status, 0);
    contains(result.output, "mode differs tests/doctor.test.mjs");
    build(fixture, fixturePayload);
  });
  check("fixture payload is current after repair", () => {
    const result = runDist(fixture, ["--check"]);
    assert.equal(result.status, 0, result.output);
    contains(result.output, "payload is current");
  });
} finally {
  rmSync(work, { recursive: true, force: true });
}
assert.equal(failed, 0, `${failed} dist checks failed`);
});
