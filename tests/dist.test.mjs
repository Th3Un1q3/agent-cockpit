#!/usr/bin/env node
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { build, compare } from "../tools/dist.mjs";
import { createWorkspace, repoRoot } from "./harness.mjs";

test("dist inventory and drift checks", async (t) => {
  const ws = createWorkspace();
  const work = ws.base;
  const payload = join(work, "payload");
  const distScript = join(repoRoot, "tools/dist.mjs");
  const check = (name, assertion) => t.test(name, assertion);

  function contains(value, needle) {
    assert.ok(value.includes(needle), `expected to find ${JSON.stringify(needle)} in:\n${value}`);
  }

  const read = (file) => readFileSync(file, "utf8");
  const runDist = (root, args = []) => {
    const result = ws.run(process.execPath, [distScript, root, ...args]);
    return { status: result.status, output: result.output };
  };
  const modeOf = (file) => statSync(file).mode & 0o777;
  const flipExecute = (file) => {
    const mode = modeOf(file);
    chmodSync(file, mode & 0o111 ? mode & ~0o111 : mode | 0o111);
  };

  let fixtureWs;
  try {
    await check("fresh build matches compare", () => {
      build(repoRoot, payload);
      assert.deepEqual(compare(repoRoot, payload), []);
    });

    await check("payload has the container definition", () => {
      assert.ok(existsSync(join(payload, ".devcontainer/devcontainer.json")));
    });
    await check("payload has the feature lock", () => {
      assert.ok(existsSync(join(payload, ".devcontainer/devcontainer-lock.json")));
    });
    await check("payload has the template metadata", () => {
      assert.ok(existsSync(join(payload, "devcontainer-template.json")));
    });
    await check("payload has the harness scripts", () => {
      assert.ok(existsSync(join(payload, "scripts/doctor.mjs")));
    });
    await check("payload has the test suite", () => {
      assert.ok(existsSync(join(payload, "tests/doctor.test.mjs")));
    });
    await check("payload has the justfile", () => {
      assert.ok(existsSync(join(payload, "justfile")));
    });
    await check("payload has the managed AGENTS.md", () => {
      assert.ok(read(join(payload, "AGENTS.md")).includes("agent-cockpit:begin"));
    });
    await check("template licenseURL targets the default branch", () => {
      assert.ok(read(join(payload, "devcontainer-template.json")).includes("blob/master/LICENSE"));
    });
    await check("payload volume is per-project", () => {
      assert.ok(
        read(join(payload, ".devcontainer/devcontainer.json")).includes(
          "source=agent-cockpit-${localWorkspaceFolderBasename}-opencode-data",
        ),
      );
    });
    await check("payload forwards the browse relay port", () => {
      assert.ok(read(join(payload, ".devcontainer/devcontainer.json")).includes('"forwardPorts": [19988, 8765]'));
    });
    await check("payload persists browse pairing data", () => {
      assert.ok(
        read(join(payload, ".devcontainer/devcontainer.json")).includes(
          "source=agent-cockpit-${localWorkspaceFolderBasename}-browse-data,target=/home/vscode/.local/share/browse,type=volume",
        ),
      );
    });
    await check("payload configures the browse MCP server", () => {
      assert.ok(read(join(payload, "opencode.jsonc")).includes('"browse": {'));
    });
    await check("payload preserves file modes", () => {
      assert.equal(modeOf(join(payload, "tests/doctor.test.mjs")), modeOf(join(repoRoot, "tests/doctor.test.mjs")));
    });

    await check("skills source pin matches template version", () => {
      const version = JSON.parse(read(join(repoRoot, "template/devcontainer-template.json"))).version;
      const shipped = read(join(payload, "scripts/skills.mjs"));
      const sourcePin = shipped.match(/DEFAULT_SOURCE\s*=\s*"([^"]+)"/)?.[1];
      assert.equal(sourcePin, `Th3Un1q3/agent-cockpit@v${version}`);
    });
    await check("skills CLI pin matches manage-skills policy", () => {
      const shipped = read(join(payload, "scripts/provision.mjs"));
      const cliPin = shipped.match(/SKILLS_CLI_VERSION\s*=\s*"([^"]+)"/)?.[1];
      const policy = read(join(repoRoot, "skills/manage-skills/policy.default.jsonc"));
      const policyPin = policy.match(/"cli"\s*:\s*\{\s*"version"\s*:\s*"([^"]+)"/)?.[1];
      assert.ok(cliPin && cliPin === policyPin, `CLI pin ${cliPin} != policy pin ${policyPin}`);
    });
    await check("pinned source examples in docs", () => {
      const version = JSON.parse(read(join(repoRoot, "template/devcontainer-template.json"))).version;
      assert.ok(read(join(repoRoot, "README.md")).includes(`Th3Un1q3/agent-cockpit@v${version}`));
      assert.ok(read(join(repoRoot, "catalog.md")).includes(`Th3Un1q3/agent-cockpit@v${version}`));
    });

    await check("payload excludes the skills library", () => {
      assert.ok(!existsSync(join(payload, "skills")));
    });
    await check("payload excludes the docs", () => {
      assert.ok(!existsSync(join(payload, "README.md")));
      assert.ok(!existsSync(join(payload, "docs")));
      assert.ok(!existsSync(join(payload, "catalog.md")));
    });
    await check("payload excludes maintainer tooling", () => {
      assert.ok(!existsSync(join(payload, "tools")));
      assert.ok(!existsSync(join(payload, ".github")));
    });
    await check("payload excludes skills-library conformance tests", () => {
      assert.ok(!existsSync(join(payload, "tests/conformance.test.mjs")));
      assert.ok(!existsSync(join(payload, "tests/fixtures")));
    });
    await check("payload excludes installed third-party skills", () => {
      assert.ok(!existsSync(join(payload, ".agents")));
    });
    await check("payload excludes this repository's notes", () => {
      assert.ok(!read(join(payload, "AGENTS.md")).includes("repository is the cockpit itself"));
    });
    await check("payload justfile has no maintainer import", () => {
      assert.ok(!read(join(payload, "justfile")).includes("tools/dev.just"));
    });
    await check("payload justfile still has the harness recipes", () => {
      contains(read(join(payload, "justfile")), "doctor *args:");
    });

    await check("payload tests pass", () => {
      const files = readdirSync(join(payload, "tests"))
        .filter((name) => name.endsWith(".test.mjs"))
        .sort()
        .map((name) => join("tests", name));
      const result = ws.run(process.execPath, ["--test", "--test-reporter=spec", ...files], {
        cwd: payload,
      });
      assert.equal(result.status, 0, result.output);
    });

    await check("compare rejects a stale payload", () => {
      writeFileSync(join(payload, "justfile"), `${read(join(payload, "justfile"))}\n# drift\n`);
      const problems = compare(repoRoot, payload);
      contains(problems.join("\n"), "differs justfile");
      build(repoRoot, payload);
    });
    await check("compare rejects a missing file", () => {
      rmSync(join(payload, "scripts/doctor.mjs"));
      const problems = compare(repoRoot, payload);
      contains(problems.join("\n"), "payload is missing: scripts/doctor.mjs");
      build(repoRoot, payload);
    });
    await check("compare rejects an unlisted payload file", () => {
      writeFileSync(join(payload, "scripts/extra.mjs"), "// extra\n");
      const problems = compare(repoRoot, payload);
      contains(problems.join("\n"), "payload has an unlisted file: scripts/extra.mjs");
      build(repoRoot, payload);
    });
    await check("compare rejects mode-only drift", () => {
      const script = join(payload, "tests/doctor.test.mjs");
      flipExecute(script);
      const problems = compare(repoRoot, payload);
      contains(problems.join("\n"), "mode differs tests/doctor.test.mjs");
      build(repoRoot, payload);
    });
    await check("compare is clean after rebuilding", () => {
      assert.deepEqual(compare(repoRoot, payload), []);
    });

    fixtureWs = createWorkspace();
    fixtureWs.copyFromRepo("tests");
    fixtureWs.copyFromRepo("template");
    fixtureWs.copyFromRepo(".gitignore");
    const fixture = fixtureWs.root;
    const fixturePayload = join(fixture, "src/agentic");

    await check("fixture payload builds cleanly", () => {
      build(fixture, fixturePayload);
      assert.deepEqual(compare(fixture, fixturePayload), []);
    });
    await check("unaccounted file under a packed directory fails compare", () => {
      const added = join(fixture, "scripts/unlisted-helper.mjs");
      writeFileSync(added, "// not in the inventory\n");
      try {
        const problems = compare(fixture, fixturePayload);
        contains(problems.join("\n"), "unaccounted file: scripts/unlisted-helper.mjs");
      } finally {
        rmSync(added);
      }
    });
    await check("dist --check names an unaccounted file", () => {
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
    await check("build refuses an unaccounted file", () => {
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
    await check("missing listed source fails compare", () => {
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
    await check("dist --check rejects mode-only drift", () => {
      const script = join(fixturePayload, "tests/doctor.test.mjs");
      flipExecute(script);
      const result = runDist(fixture, ["--check"]);
      assert.notEqual(result.status, 0);
      contains(result.output, "mode differs tests/doctor.test.mjs");
      build(fixture, fixturePayload);
    });
    await check("fixture payload is current after repair", () => {
      const result = runDist(fixture, ["--check"]);
      assert.equal(result.status, 0, result.output);
      contains(result.output, "payload is current");
    });
  } finally {
    fixtureWs?.cleanup();
    ws.cleanup();
  }
});
