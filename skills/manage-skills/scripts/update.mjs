#!/usr/bin/env node
// Update installed skills through the CLI, then replay their patches.
// Policy audit runs first and aborts before the CLI writes anything; a
// patch that no longer applies rolls the whole operation back to HEAD.

import { ManageError, usage } from "./lib/errors.mjs";
import { evaluateInstalled, formatEvaluation } from "./lib/audit.mjs";
import { deriveOwnership } from "./lib/derive.mjs";
import { loadPatchRegistry, replayPatches } from "./lib/patches.mjs";
import { loadPolicy } from "./lib/policy.mjs";
import { assertCleanManaged, resolveRoot, rollbackNewPaths, skillDirOf, takeRootFlag } from "./lib/repo.mjs";
import { runSkills } from "./lib/skills-cli.mjs";

main().catch((error) => {
  process.stderr.write(`manage-skills update: ${error.message}\n`);
  process.exit(error instanceof ManageError ? error.exitCode : 1);
});

async function main() {
  const { rootArg, rest } = takeRootFlag(process.argv.slice(2));
  if (rest.some((arg) => arg === "--help" || arg === "-h")) {
    process.stdout.write("usage: update.mjs [<skill>...] [--root <path>]\n");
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
      throw new ManageError(`"${id}" is not a lock-tracked installed skill; nothing to update`);
    }
  }
  if (targets.length === 0) {
    process.stdout.write("no installed skills to update\n");
    return;
  }

  const entries = targets.map((id) => derived.installedById.get(id));
  const evaluations = await evaluateInstalled(
    entries.map((e) => ({ id: e.originalName, source: e.source })),
    loaded.policy,
  );
  const rejected = [...evaluations.values()].filter((e) => e.verdict === "reject");
  if (rejected.length > 0) {
    throw new ManageError(`audit policy rejects update:\n${rejected.map(formatEvaluation).map((b) => b.split("\n").map((l) => `  ${l}`).join("\n")).join("\n")}`);
  }

  const managedPaths = [".agents/skills", "skills-lock.json", loaded.policy.patchDir];
  assertCleanManaged(root, managedPaths, "update");
  try {
    runSkills(["update", "-p", "-y", ...targets], { cwd: root, version: loaded.policy.cli.version });
    for (const id of targets) {
      const applied = replayPatches(root, id, loaded, registry, "auto");
      process.stdout.write(`updated ${id} (${applied.length} patch${applied.length === 1 ? "" : "es"} replayed)\n`);
    }
  } catch (error) {
    rollbackNewPaths(root, managedPaths, []);
    throw error;
  }
}
