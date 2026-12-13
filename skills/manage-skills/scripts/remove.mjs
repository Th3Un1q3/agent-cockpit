#!/usr/bin/env node
// Remove a lock-tracked installed skill (plus its patches), or clean up
// orphan patches for a skill already removed from the lock by hand.
// Authored skills are refused: removing them is ordinary Git work.

import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ManageError, usage } from "./lib/errors.mjs";
import { deriveOwnership } from "./lib/derive.mjs";
import { loadPatchRegistry, savePatchRegistry } from "./lib/patches.mjs";
import { loadPolicy } from "./lib/policy.mjs";
import { assertCleanManaged, resolveRoot, rollbackNewPaths, skillDirOf, takeRootFlag } from "./lib/repo.mjs";
import { runSkills } from "./lib/skills-cli.mjs";

try {
  main();
} catch (error) {
  process.stderr.write(`manage-skills remove: ${error.message}\n`);
  process.exit(error instanceof ManageError ? error.exitCode : 1);
}

function main() {
  const { rootArg, rest } = takeRootFlag(process.argv.slice(2));
  if (rest.some((arg) => arg === "--help" || arg === "-h")) {
    process.stdout.write("usage: remove.mjs <skill> [--root <path>]\n");
    return;
  }
  for (const arg of rest) if (arg.startsWith("-")) usage(`unknown flag: ${arg}`);
  if (rest.length !== 1) usage("usage: remove.mjs <skill> [--root <path>]");
  const id = rest[0];

  const root = resolveRoot(rootArg);
  const skillDir = skillDirOf(import.meta.url);
  const loaded = loadPolicy(root, skillDir);
  const registry = loadPatchRegistry(loaded);
  const derived = deriveOwnership(root);
  const managedPaths = [".agents/skills", "skills-lock.json", loaded.policy.patchDir];

  const dropPatches = () => {
    rmSync(join(loaded.patchDirAbs, id), { recursive: true, force: true });
    if ((registry.data.patches[id] ?? []).length > 0) {
      delete registry.data.patches[id];
      savePatchRegistry(loaded, registry.data);
    }
  };

  if (derived.installedById.has(id)) {
    const entry = derived.installedById.get(id);
    assertCleanManaged(root, managedPaths, "remove");
    try {
      runSkills(["remove", id, "-y"], { cwd: root, version: loaded.policy.cli.version });
      dropPatches();
    } catch (error) {
      rollbackNewPaths(root, managedPaths, []);
      throw error;
    }
    process.stdout.write(`removed ${id} from ${entry.source}\n`);
    const sourceStillUsed = derived.installed.some((e) => e.id !== id && e.source === entry.source);
    if (!sourceStillUsed && entry.source) {
      process.stdout.write(`note: license notice for ${entry.source} may now be orphaned; run verify to check\n`);
    }
    return;
  }

  if (derived.authoredById.has(id)) {
    throw new ManageError(`"${id}" is authored, not installed; remove it with Git instead`);
  }

  if ((registry.data.patches[id] ?? []).length > 0 || existsSync(join(loaded.patchDirAbs, id))) {
    assertCleanManaged(root, [loaded.policy.patchDir], "remove");
    dropPatches();
    process.stdout.write(`cleaned orphan patches for ${id} (skill already absent)\n`);
    return;
  }

  throw new ManageError(`unknown skill "${id}": not installed, authored, or patched`);
}
