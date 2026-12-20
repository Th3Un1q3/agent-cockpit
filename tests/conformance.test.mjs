import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createWorkspace, repoRoot } from "./harness.mjs";
import { parseJsonc as parseMcpJsonc } from "../scripts/mcp-lib.mjs";
import {
  parseCatalogOutput,
  scrubbedEnv,
} from "../skills/manage-skills/scripts/lib/skills-cli.mjs";
import { parseJsonc as parseManageJsonc } from "../skills/manage-skills/scripts/lib/jsonc.mjs";
import { parseJsonc as parseSharedJsonc } from "../scripts/jsonc.mjs";
import { parseJsonc as parseOracleJsonc } from "./jsonc-cat.mjs";

const fixtures = join(repoRoot, "tests/fixtures/conformance");
const tuiDir = join(fixtures, "skills-cli");
const jsoncDir = join(fixtures, "jsonc");

const NPX_STUB = `#!/usr/bin/env node
const fs = require("node:fs");
if (process.env.CONFORMANCE_ENV_LOG) {
  const names = JSON.parse(fs.readFileSync(process.env.CONFORMANCE_AGENT_VARIABLES, "utf8"));
  const seen = {};
  for (const name of names) {
    seen[name] = Object.hasOwn(process.env, name) ? process.env[name] : null;
  }
  fs.writeFileSync(process.env.CONFORMANCE_ENV_LOG, JSON.stringify(seen));
}
process.stdout.write(fs.readFileSync(process.env.CONFORMANCE_TUI_FIXTURE, "utf8"));
`;

function makeWorkspace() {
  const ws = createWorkspace();
  ws.stub("npx", NPX_STUB);
  return ws;
}

function assertPrintedCatalog(stdout, expected) {
  const lines = stdout.split(/\r?\n/);
  const headerIndex = lines.findIndex((line) => line.includes(" offers "));
  assert.ok(headerIndex >= 0, `missing catalogue header in:\n${stdout}`);
  assert.match(lines[headerIndex], /^conformance\/source@v1 offers \d+ skills?:$/);
  const rows = [];
  for (let index = headerIndex + 2; index < lines.length; index += 1) {
    if (lines[index].trim() === "") break;
    rows.push(lines[index]);
  }
  assert.equal(rows.length, expected.length, `unexpected printed rows:\n${rows.join("\n")}`);
  for (let index = 0; index < expected.length; index += 1) {
    const row = rows[index];
    assert.match(row, new RegExp(`^\\s*${index + 1}\\s+`));
    assert.ok(row.includes(expected[index].name), `missing name in row: ${row}`);
    if (expected[index].description) {
      assert.ok(
        row.includes(expected[index].description),
        `missing description in row: ${row}`,
      );
    }
  }
}

test("skills CLI catalogue conformance fixtures", async (t) => {
  const files = readdirSync(tuiDir)
    .filter((name) => name.endsWith(".txt"))
    .sort();
  assert.ok(files.length > 0);
  for (const file of files) {
    const input = readFileSync(join(tuiDir, file), "utf8");
    const expected = JSON.parse(
      readFileSync(join(tuiDir, file.replace(/\.txt$/, ".expected.json")), "utf8"),
    );
    await t.test(file, async (t) => {
      await t.test("shipped scripts/skills.mjs", () => {
        const ws = makeWorkspace();
        const listed = ws.runScript("scripts/skills.mjs", [ws.root, "list"], {
          env: {
            AGENT_COCKPIT_SKILLS_SOURCE: "conformance/source@v1",
            CONFORMANCE_TUI_FIXTURE: join(tuiDir, file),
          },
        });
        assert.equal(listed.status, 0, listed.output);
        assertPrintedCatalog(listed.stdout, expected);
      });
      await t.test("manage-skills parseCatalogOutput", () => {
        assert.deepEqual(parseCatalogOutput(input), expected);
      });
    });
  }
});

test("agent environment scrubbing conformance", () => {
  const variables = JSON.parse(
    readFileSync(join(tuiDir, "agent-variables.json"), "utf8"),
  );
  const ws = makeWorkspace();
  const log = join(ws.root, "agent-env.json");
  const overrides = { ...Object.fromEntries(variables.map((name) => [name, "1"])) };
  ws.runScript("scripts/skills.mjs", [ws.root, "list"], {
    env: {
      ...overrides,
      AGENT_COCKPIT_SKILLS_SOURCE: "conformance/source@v1",
      CONFORMANCE_TUI_FIXTURE: join(tuiDir, "catalog-1.10.1.txt"),
      CONFORMANCE_AGENT_VARIABLES: join(tuiDir, "agent-variables.json"),
      CONFORMANCE_ENV_LOG: log,
    },
  });
  const seen = JSON.parse(readFileSync(log, "utf8"));
  assert.deepEqual(
    seen,
    Object.fromEntries(variables.map((name) => [name, null])),
    "shipped skills.mjs did not scrub every agent variable",
  );

  const saved = new Map(variables.map((name) => [name, process.env[name]]));
  try {
    for (const name of variables) process.env[name] = "1";
    const scrubbed = scrubbedEnv();
    for (const name of variables) {
      assert.equal(Object.hasOwn(scrubbed, name), false, `manage-skills kept ${name}`);
    }
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("authored skill entrypoints resolve and reference every sibling reference file", () => {
  const skillsRoot = join(repoRoot, "skills");
  const skills = readdirSync(skillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(skillsRoot, entry.name, "SKILL.md")));
  assert.ok(skills.length > 0, "expected the authored skills library");
  for (const skill of skills) {
    const dir = join(skillsRoot, skill.name);
    const entrypoint = readFileSync(join(dir, "SKILL.md"), "utf8");
    const targets = [...entrypoint.matchAll(/\]\((references\/[^)#\s]+)(?:#[^)]*)?\)/g)]
      .map((match) => match[1]);
    for (const target of targets) {
      assert.ok(existsSync(join(dir, target)), `${skill.name}/SKILL.md links to missing ${target}`);
    }
    const refsDir = join(dir, "references");
    if (!existsSync(refsDir)) continue;
    const files = readdirSync(refsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => `references/${entry.name}`)
      .sort();
    for (const file of files) {
      assert.ok(targets.includes(file), `${skill.name}/${file} is not reachable from SKILL.md`);
    }
  }
});

test("JSONC conformance fixtures", async (t) => {
  const parsers = [
    ["scripts/mcp-lib.mjs", parseMcpJsonc],
    ["scripts/jsonc.mjs", parseSharedJsonc],
    ["skills/manage-skills/scripts/lib/jsonc.mjs", parseManageJsonc],
    ["tests/jsonc-cat.mjs", parseOracleJsonc],
  ];
  const files = readdirSync(jsoncDir)
    .filter((name) => name.endsWith(".jsonc"))
    .sort();
  assert.ok(files.length > 0);
  for (const file of files) {
    const text = readFileSync(join(jsoncDir, file), "utf8");
    const expected = JSON.parse(
      readFileSync(join(jsoncDir, file.replace(/\.jsonc$/, ".expected.json")), "utf8"),
    );
    await t.test(file, async (t) => {
      for (const [label, parser] of parsers) {
        await t.test(label, () => {
          assert.deepEqual(parser(text), expected);
        });
      }
    });
  }
});
