import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createWorkspace, repoRoot } from "./harness.mjs";
import {
  applyToFile,
  hasMarkers,
  MANAGED_BEGIN,
  MANAGED_END,
  readManagedBlock,
  renderManagedBlock,
  replaceManagedBlock,
} from "../scripts/agents-block.mjs";

test("agents-block direct exports", () => {
  const block = renderManagedBlock();
  assert.match(block, /You are an agent in a dev container/);
  assert.match(block, /Use `just` for everything/);

  const initial = `# AGENTS.md\n\n## Project notes\n\nMine, and it must stay.\n`;
  const inserted = replaceManagedBlock(initial);
  assert.ok(hasMarkers(inserted));
  assert.equal(readManagedBlock(inserted)?.trim(), block.trim());
  assert.match(inserted, /Mine, and it must stay\./);
  assert.match(inserted, /^# AGENTS\.md\n/);

  const stale = inserted.replace(block, "\nstale\n");
  assert.notEqual(readManagedBlock(stale)?.trim(), block.trim());
  const repaired = replaceManagedBlock(stale);
  assert.equal(readManagedBlock(repaired)?.trim(), block.trim());
  assert.match(repaired, /Mine, and it must stay\./);

  const noMarkers = `# AGENTS.md\n\nFree text only.\n`;
  assert.equal(hasMarkers(noMarkers), false);
  assert.equal(readManagedBlock(noMarkers), null);
  assert.ok(hasMarkers(replaceManagedBlock(noMarkers)));
});

test("agents-block CLI", () => {
  const ws = createWorkspace();
  const runBlock = (...args) =>
    ws.runScript("scripts/agents-block.mjs", [ws.root, ...args]);

  ws.write(
    "AGENTS.md",
    "# AGENTS.md\n\n## Project notes\n\nMine, and it must stay.\n",
  );
  assert.equal(runBlock("--write").ok, true);
  assert.match(ws.read("AGENTS.md"), /You are an agent in a dev container/);
  assert.equal(ws.read("AGENTS.md").split("\n")[0], "# AGENTS.md");
  assert.match(ws.read("AGENTS.md"), /Mine, and it must stay\./);

  const before = ws.read("AGENTS.md");
  assert.equal(runBlock("--write").ok, true);
  assert.equal(ws.read("AGENTS.md"), before);
  assert.equal(runBlock("--check").ok, true);

  const stale = ws.read("AGENTS.md");
  const start = stale.indexOf(MANAGED_BEGIN);
  const end = stale.indexOf(MANAGED_END);
  ws.write(
    "AGENTS.md",
    `${stale.slice(0, start)}${MANAGED_BEGIN}\nstale\n${stale.slice(end)}`,
  );
  assert.notEqual(runBlock("--check").status, 0);
  assert.equal(runBlock("--write").ok, true);
  assert.match(ws.read("AGENTS.md"), /Use `just` for everything/);
  assert.match(ws.read("AGENTS.md"), /Mine, and it must stay\./);
  assert.equal(runBlock("--check").ok, true);

  ws.write("AGENTS.md", "# AGENTS.md\n\nFree text only.\n");
  assert.equal(runBlock("--write").ok, true);
  assert.equal(runBlock("--check").ok, true);
  assert.match(ws.read("AGENTS.md"), /Free text only\./);

  const file = join(ws.root, "standalone.md");
  ws.write("standalone.md", "# Title\n\nBody\n");
  assert.equal(applyToFile(file), true);
  assert.equal(applyToFile(file), false);
  assert.ok(existsSync(file));

  // The direct CLI adapter also accepts --print and rejects bad options.
  const printed = ws.runScript("scripts/agents-block.mjs", [ws.root, "--print"]);
  assert.equal(printed.ok, true);
  assert.match(printed.stdout, /Use `just` for everything/);
  const bad = ws.runScript("scripts/agents-block.mjs", [ws.root, "--bogus"]);
  assert.equal(bad.status, 2);
  assert.ok(repoRoot.length > 0);
});
