#!/usr/bin/env node
// Capture pre-existing local edits to lock-tracked installed skills as
// patches, appending them to the patch registry.

import { existsSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ManageError, usage } from "./lib/errors.mjs";
import { deriveOwnership } from "./lib/derive.mjs";
import {
  captureBaseTree, diffAgainstBase, formatPatchNumber, isBinaryPatchText,
  listPatchFiles, loadPatchRegistry, nextPatchFile, patchAbsPath,
  savePatchRegistry, slugifyReason,
} from "./lib/patches.mjs";
import { loadPolicy } from "./lib/policy.mjs";
import { dirtyPaths, managedPathsFor, resolveRoot, skillDirOf, takeRootFlag } from "./lib/repo.mjs";

const DEFAULT_REASON = "pre-existing local changes (baseline)";

try {
  main();
} catch (error) {
  process.stderr.write(`manage-skills baseline: ${error.message}\n`);
  process.exit(error instanceof ManageError ? error.exitCode : 1);
}

function main() {
  const { rootArg, rest } = takeRootFlag(process.argv.slice(2));
  let reason = DEFAULT_REASON;
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--help" || arg === "-h") {
      process.stdout.write("usage: baseline.mjs [<skill>...] [--reason \"...\"] [--root <path>]\n");
      return;
    } else if (arg === "--reason") {
      if (!rest[i + 1]) usage("--reason requires a value");
      reason = rest[++i];
    } else if (arg.startsWith("--reason=")) reason = arg.slice("--reason=".length);
    else if (arg.startsWith("-")) usage(`unknown flag: ${arg}`);
    else positional.push(arg);
  }
  if (!reason || reason.trim() === "") usage('baseline requires a non-empty reason (--reason "...")');
  reason = reason.trim();

  const root = resolveRoot(rootArg);
  const skillDir = skillDirOf(import.meta.url);
  const loaded = loadPolicy(root, skillDir);
  const registry = loadPatchRegistry(loaded);
  const derived = deriveOwnership(root);

  const ids = positional.length > 0
    ? [...new Set(positional)].sort((a, b) => a.localeCompare(b))
    : derived.installed.map((entry) => entry.id).sort((a, b) => a.localeCompare(b));

  for (const id of ids) {
    if (!derived.installedById.has(id)) {
      if (derived.authoredById.has(id)) {
        throw new ManageError(`"${id}" is authored, not installed; baseline only applies to lock-tracked skills`);
      }
      throw new ManageError(`unknown skill "${id}"; baseline needs a lock-tracked installed skill`);
    }
  }
  if (ids.length === 0) {
    process.stdout.write("no installed skills to baseline\n");
    return;
  }

  const managedPaths = managedPathsFor(loaded);
  const targetRels = ids.map((id) => `.agents/skills/${id}`);
  const patchStoreRel = loaded.policy.patchDir;
  const pathAllowed = (path, allowedPath) => path === allowedPath || path.startsWith(`${allowedPath}/`) || allowedPath.startsWith(path);
  const offenders = dirtyPaths(root, managedPaths).filter((line) => {
    const path = line.slice(3).split(" -> ").pop();
    return !(pathAllowed(path, patchStoreRel) || targetRels.some((allowedPath) => pathAllowed(path, allowedPath)));
  });
  if (offenders.length > 0) {
    throw new ManageError(`baseline: managed paths other than selected installed skills and the patch store are dirty; commit or stash them first:\n${offenders.join("\n")}`);
  }

  const registeredFiles = new Set();
  for (const [id, entries] of Object.entries(registry.data.patches)) {
    if (!derived.installedById.has(id)) {
      throw new ManageError(`baseline: patch registry entry for "${id}" has no lock-tracked installed skill (orphan)`);
    }
    for (const entry of entries) {
      registeredFiles.add(entry.file);
      const abs = patchAbsPath(loaded, entry.file);
      if (!existsSync(abs)) throw new ManageError(`baseline: registered patch is missing: ${entry.file}`);
      if (isBinaryPatchText(readFileSync(abs, "utf8"))) throw new ManageError(`baseline: patch is not a text diff: ${entry.file}`);
    }
  }
  const existingFiles = listPatchFiles(loaded);
  for (const file of existingFiles) {
    if (!registeredFiles.has(file)) throw new ManageError(`baseline: orphan patch file in patch store: ${file}`);
  }

  const nextData = structuredClone(registry.data);
  const planned = [];
  for (const id of ids) {
    const installed = derived.installedById.get(id);
    if (!installed.commit) {
      throw new ManageError(`installed skill "${id}" has no commit in skills-lock.json (pin required)`);
    }
    const targetRel = `.agents/skills/${id}`;
    if (!existsSync(join(root, targetRel, "SKILL.md"))) {
      throw new ManageError(`installed skill "${id}" is missing from ${targetRel}`);
    }
    let base;
    try {
      base = captureBaseTree(root, id, installed.entry, loaded, registry);
    } catch (error) {
      if (error instanceof ManageError) {
        throw new ManageError(`baseline: cannot prepare "${id}": ${error.message}`, error.exitCode);
      }
      throw error;
    }
    let diff;
    try {
      diff = diffAgainstBase(root, id, base.dir);
    } finally {
      base.cleanup();
    }
    if (!diff.changed) {
      planned.push({ id, changed: false });
      continue;
    }
    if (isBinaryPatchText(diff.text)) {
      throw new ManageError(`binary changes cannot be captured as a patch for "${id}"`);
    }
    const entries = registry.data.patches[id] ?? [];
    const file = `${id}/${formatPatchNumber(nextPatchFile(id, entries, existingFiles))}-${slugifyReason(reason)}.patch`;
    nextData.patches[id] = [...(nextData.patches[id] ?? []), { file, reason }];
    planned.push({ id, changed: true, file, text: diff.text });
  }

  const changed = planned.filter((item) => item.changed);
  if (changed.length > 0) {
    const registryExisted = existsSync(loaded.patchRegistryPath);
    const registryRaw = registryExisted ? readFileSync(loaded.patchRegistryPath) : null;
    const createdDirs = [];
    const ensureDir = (dir) => {
      const missing = [];
      let current = dir;
      while (!existsSync(current)) {
        missing.push(current);
        const parent = dirname(current);
        if (parent === current) break;
        current = parent;
      }
      mkdirSync(dir, { recursive: true });
      createdDirs.push(...missing);
    };
    try {
      for (const item of changed) {
        ensureDir(dirname(patchAbsPath(loaded, item.file)));
        writeFileSync(patchAbsPath(loaded, item.file), item.text.endsWith("\n") ? item.text : `${item.text}\n`);
      }
      savePatchRegistry(loaded, nextData);
    } catch (error) {
      for (const item of changed) rmSync(patchAbsPath(loaded, item.file), { force: true });
      if (registryExisted) writeFileSync(loaded.patchRegistryPath, registryRaw);
      else rmSync(loaded.patchRegistryPath, { force: true });
      for (const dir of createdDirs.sort((a, b) => b.length - a.length)) {
        try { rmdirSync(dir); } catch { /* not empty or already removed */ }
      }
      throw error;
    }
  }

  for (const item of planned) {
    if (item.changed) process.stdout.write(`created ${item.file} for ${item.id}\n`);
    else process.stdout.write(`unchanged ${item.id}\n`);
  }
  process.stdout.write(`baseline: ${changed.length} captured, ${planned.length - changed.length} unchanged\n`);
}
