#!/usr/bin/env node
// Reconstruct installed skills as pristine-plus-patches: every patch must
// reverse cleanly, then all patches are reapplied in order. Offline.

import { ManageError, usage } from "./lib/errors.mjs";
import { deriveOwnership } from "./lib/derive.mjs";
import { loadPatchRegistry, replayPatches } from "./lib/patches.mjs";
import { loadPolicy } from "./lib/policy.mjs";
import { assertCleanManaged, resolveRoot, rollbackNewPaths, skillDirOf, takeRootFlag } from "./lib/repo.mjs";

try {
  main();
} catch (error) {
  process.stderr.write(`manage-skills sync: ${error.message}\n`);
  process.exit(error instanceof ManageError ? error.exitCode : 1);
}

function main() {
  const { rootArg, rest } = takeRootFlag(process.argv.slice(2));
  if (rest.some((arg) => arg === "--help" || arg === "-h")) {
    process.stdout.write("usage: sync.mjs [<skill>...] [--root <path>]\n");
    return;
  }
  for (const arg of rest) if (arg.startsWith("-")) usage(`unknown flag: ${arg}`);

  const root = resolveRoot(rootArg);
  const skillDir = skillDirOf(import.meta.url);
  const loaded = loadPolicy(root, skillDir);
  const registry = loadPatchRegistry(loaded);
  const derived = deriveOwnership(root);
  const targets = rest.length > 0 ? rest : derived.installed.map((e) => e.id);
  for (const id of targets) {
    if (!derived.installedById.has(id)) {
      throw new ManageError(`"${id}" is not a lock-tracked installed skill; nothing to sync`);
    }
  }

  const managedPaths = [".agents/skills", "skills-lock.json", loaded.policy.patchDir];
  assertCleanManaged(root, managedPaths, "sync");
  try {
    for (const id of targets) {
      const applied = replayPatches(root, id, loaded, registry, "sync");
      process.stdout.write(`synced ${id} (${applied.length} patch${applied.length === 1 ? "" : "es"})\n`);
    }
  } catch (error) {
    rollbackNewPaths(root, managedPaths, []);
    throw error;
  }
}
