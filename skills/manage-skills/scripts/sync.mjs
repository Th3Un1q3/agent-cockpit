#!/usr/bin/env node
// Reconstruct installed skills as pristine-plus-patches: reverse every
// patch, prove the result equals the pristine lock content restored
// through the CLI, then reapply the patches. Fails closed on any drift.

import { join } from "node:path";
import { ManageError, usage } from "./lib/errors.mjs";
import { deriveOwnership } from "./lib/derive.mjs";
import {
  applyPatchFile, capturePristineTree, checkPatch, compareTrees,
  loadPatchRegistry, patchAbsPath,
} from "./lib/patches.mjs";
import { loadPolicy } from "./lib/policy.mjs";
import { assertCleanManaged, managedPathsFor, resolveRoot, rollbackNewPaths, skillDirOf, takeRootFlag } from "./lib/repo.mjs";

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

  const managedPaths = managedPathsFor(loaded);
  assertCleanManaged(root, managedPaths, "sync");
  try {
    for (const id of targets) {
      const entry = derived.installedById.get(id);
      const patches = registry.data.patches[id] ?? [];
      for (const patch of [...patches].reverse()) {
        const abs = patchAbsPath(loaded, patch.file);
        if (!checkPatch(root, abs, true)) {
          throw new ManageError(`sync: patch ${patch.file} is not cleanly applied; the tree has drifted from pristine-plus-patches (capture edits with patch create, or restore the committed tree)`);
        }
        applyPatchFile(root, abs, patch.file, true);
      }
      const pristine = capturePristineTree(root, id, entry.entry, loaded);
      try {
        const differing = compareTrees(pristine.dir, join(root, ".agents/skills", id));
        if (differing.length > 0) {
          throw new ManageError(`sync: "${id}" differs from pristine lock content outside its patches: ${differing.slice(0, 10).join(", ")}`);
        }
      } finally {
        pristine.cleanup();
      }
      for (const patch of patches) {
        applyPatchFile(root, patchAbsPath(loaded, patch.file), patch.file, false);
      }
      process.stdout.write(`synced ${id} (${patches.length} patch${patches.length === 1 ? "" : "es"})\n`);
    }
  } catch (error) {
    rollbackNewPaths(root, managedPaths, []);
    throw error;
  }
}
