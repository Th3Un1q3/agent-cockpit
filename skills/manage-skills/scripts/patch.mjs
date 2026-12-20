#!/usr/bin/env node
// Capture, list, and remove patches for lock-tracked installed skills.
// A patch is a text unified diff against pristine-plus-registered-patches,
// recorded with a required reason in the patch registry.

import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ManageError, usage } from "./lib/errors.mjs";
import { deriveOwnership } from "./lib/derive.mjs";
import {
  applyPatchFile, captureBaseTree, diffAgainstBase, formatPatchNumber,
  isBinaryPatchText, listPatchFiles, loadPatchRegistry, nextPatchFile,
  patchAbsPath, savePatchRegistry, slugifyReason,
} from "./lib/patches.mjs";
import { loadPolicy } from "./lib/policy.mjs";
import { assertCleanManaged, dirtyPaths, managedPathsFor, porcelainLinePaths, resolveRoot, rollbackNewPaths, skillDirOf, takeRootFlag } from "./lib/repo.mjs";

try {
  main();
} catch (error) {
  process.stderr.write(`manage-skills patch: ${error.message}\n`);
  process.exit(error instanceof ManageError ? error.exitCode : 1);
}

function main() {
  const { rootArg, rest } = takeRootFlag(process.argv.slice(2));
  const [subcommand, ...args] = rest;
  if (subcommand === "--help" || subcommand === "-h" || !subcommand) {
    process.stdout.write("usage: patch.mjs create <id> --reason \"...\" | list [<id>] | remove <id> <file-or-index> [--root <path>]\n");
    if (!subcommand) process.exitCode = 2;
    return;
  }
  const root = resolveRoot(rootArg);
  const skillDir = skillDirOf(import.meta.url);
  const loaded = loadPolicy(root, skillDir);
  const registry = loadPatchRegistry(loaded);
  const managedPaths = managedPathsFor(loaded);

  if (subcommand === "list") {
    const [id, ...extra] = args;
    if (extra.length > 0) usage("usage: patch.mjs list [<id>]");
    let any = false;
    for (const [skillId, entries] of Object.entries(registry.data.patches)) {
      if (id && skillId !== id) continue;
      for (const entry of entries) {
        process.stdout.write(`${skillId}  ${entry.file}  ${entry.reason}\n`);
        any = true;
      }
    }
    if (!any) process.stdout.write("no patches registered\n");
    return;
  }

  if (subcommand === "create") {
    const [id, ...flags] = args;
    if (!id) usage('usage: patch.mjs create <id> --reason "..."');
    let reason;
    for (let i = 0; i < flags.length; i++) {
      if (flags[i] === "--reason") {
        if (!flags[i + 1]) usage("--reason requires a value");
        reason = flags[++i];
      } else if (flags[i].startsWith("--reason=")) reason = flags[i].slice("--reason=".length);
      else usage(`unknown flag: ${flags[i]}`);
    }
    if (!reason || reason.trim() === "") usage('patch create requires --reason "..."');

    const derived = deriveOwnership(root);
    const installed = derived.installedById.get(id);
    if (!installed) {
      if (derived.authoredById.has(id)) {
        throw new ManageError(`"${id}" is authored, not installed; patch create only applies to lock-tracked skills`);
      }
      throw new ManageError(`unknown skill "${id}"; patch create needs a lock-tracked installed skill`);
    }
    const targetRel = `.agents/skills/${id}`;
    const patchStoreRel = loaded.policy.patchDir;
    const offenders = dirtyPaths(root, managedPaths).filter((line) => {
      const allowed = (path) => path === targetRel || path.startsWith(`${targetRel}/`) || targetRel.startsWith(path)
        || path === patchStoreRel || path.startsWith(`${patchStoreRel}/`) || patchStoreRel.startsWith(path);
      return !porcelainLinePaths(line).every(allowed);
    });
    if (offenders.length > 0) {
      throw new ManageError(`patch create: managed paths other than ${targetRel} are dirty; commit or stash them first:\n${offenders.join("\n")}`);
    }
    if (!existsSync(join(root, targetRel, "SKILL.md"))) {
      throw new ManageError(`installed skill "${id}" is missing from ${targetRel}`);
    }

    const base = captureBaseTree(root, id, installed.entry, loaded, registry);
    let diff;
    try {
      diff = diffAgainstBase(root, id, base.dir);
    } finally {
      base.cleanup();
    }
    if (!diff.changed) throw new ManageError(`no changes to capture for "${id}"`);
    if (isBinaryPatchText(diff.text)) throw new ManageError(`binary changes cannot be captured as a patch for "${id}"`);

    const entries = registry.data.patches[id] ?? [];
    const file = `${id}/${formatPatchNumber(nextPatchFile(id, entries, listPatchFiles(loaded)))}-${slugifyReason(reason)}.patch`;
    const registryBefore = structuredClone(registry.data);
    try {
      mkdirSync(join(loaded.patchDirAbs, id), { recursive: true });
      writeFileSync(patchAbsPath(loaded, file), diff.text.endsWith("\n") ? diff.text : `${diff.text}\n`);
      registry.data.patches[id] = [...entries, { file, reason: reason.trim() }];
      savePatchRegistry(loaded, registry.data);
    } catch (error) {
      rmSync(patchAbsPath(loaded, file), { force: true });
      if (registry.exists) savePatchRegistry(loaded, registryBefore);
      else rmSync(loaded.patchRegistryPath, { force: true });
      throw error;
    }
    process.stdout.write(`created ${file} for ${id}\n`);
    return;
  }

  if (subcommand === "remove") {
    const [id, locator, ...extra] = args;
    if (!id || !locator || extra.length > 0) usage("usage: patch.mjs remove <id> <file-or-index>");
    const entries = registry.data.patches[id] ?? [];
    let entry;
    if (/^\d+$/.test(locator)) entry = entries[Number(locator) - 1];
    else entry = entries.find((e) => e.file === locator || e.file === `${id}/${locator}` || e.file.split("/").pop() === locator);
    if (!entry) throw new ManageError(`no patch "${locator}" registered for "${id}"`);

    assertCleanManaged(root, managedPaths, "patch remove");
    const abs = patchAbsPath(loaded, entry.file);
    if (!existsSync(abs)) throw new ManageError(`registered patch is missing: ${entry.file}`);
    try {
      applyPatchFile(root, abs, entry.file, true);
      rmSync(abs, { force: true });
      const remaining = entries.filter((e) => e !== entry);
      if (remaining.length > 0) registry.data.patches[id] = remaining;
      else delete registry.data.patches[id];
      savePatchRegistry(loaded, registry.data);
    } catch (error) {
      rollbackNewPaths(root, managedPaths, []);
      throw error;
    }
    process.stdout.write(`removed ${entry.file} from ${id}\n`);
    return;
  }

  usage(`unknown patch subcommand: ${subcommand}`);
}
