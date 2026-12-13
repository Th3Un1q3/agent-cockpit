#!/usr/bin/env node
// Verify the whole third-party skills arrangement from derived sources:
// lock vs installed tree, patch registry and replayability, license
// notices, pins, authored catalogue, and (with --online) current audits.

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ManageError, usage } from "./lib/errors.mjs";
import { evaluateInstalled, formatEvaluation } from "./lib/audit.mjs";
import { AUTHORED_ROOTS, authoredIdSet, deriveOwnership, installedDirIds } from "./lib/derive.mjs";
import { isBinaryPatchText, listPatchFiles, loadPatchRegistry, patchAbsPath, reverseAppliesCleanly } from "./lib/patches.mjs";
import { loadPolicy } from "./lib/policy.mjs";
import { makeScratchDir, resolveRoot, skillDirOf, takeRootFlag } from "./lib/repo.mjs";
import { listSourceSkills } from "./lib/skills-cli.mjs";

main().catch((error) => {
  process.stderr.write(`manage-skills verify: ${error.message}\n`);
  process.exit(error instanceof ManageError ? error.exitCode : 1);
});

async function main() {
  const { rootArg, rest } = takeRootFlag(process.argv.slice(2));
  let json = false;
  let online = false;
  for (const arg of rest) {
    if (arg === "--json") json = true;
    else if (arg === "--online") online = true;
    else if (arg === "--help" || arg === "-h") {
      process.stdout.write("usage: verify.mjs [--online] [--json] [--root <path>]\n");
      return;
    } else usage(`unknown flag: ${arg}`);
  }

  const root = resolveRoot(rootArg);
  const skillDir = skillDirOf(import.meta.url);
  const loaded = loadPolicy(root, skillDir);
  const errors = [];
  const err = (message) => errors.push(message);

  const nodeParts = process.versions.node.split(".").map(Number);
  if (nodeParts[0] < 22 || (nodeParts[0] === 22 && nodeParts[1] < 20)) {
    err(`Node >= 22.20 is required (found ${process.versions.node})`);
  }
  if (spawnSync("git", ["--version"], { encoding: "utf8" }).status !== 0) {
    err("git is required but was not found");
  }

  const derived = deriveOwnership(root);
  const registry = loadPatchRegistry(loaded);

  // Lock vs installed tree.
  const presentIds = new Set(installedDirIds(root));
  for (const entry of derived.installed) {
    if (!presentIds.has(entry.id)) err(`installed skill "${entry.id}" is missing from .agents/skills`);
    if (!entry.commit) err(`installed skill "${entry.id}" has no commit in skills-lock.json (pin required)`);
  }

  // Authored ambiguity.
  for (const id of derived.duplicateAuthoredIds) {
    err(`duplicate authored skill "${id}" at ${derived.authoredById.get(id).map((a) => a.path).join(", ")}`);
  }

  // Patch registry: subset of installed, files exact, text-only, applied.
  const registeredFiles = new Set();
  for (const id of Object.keys(registry.data.patches)) {
    if (!derived.installedById.has(id)) err(`patch registry entry for "${id}" has no lock-tracked installed skill (orphan)`);
    for (const entry of registry.data.patches[id]) registeredFiles.add(entry.file);
  }
  const actualFiles = listPatchFiles(loaded);
  for (const file of registeredFiles) {
    const abs = patchAbsPath(loaded, file);
    if (!existsSync(abs)) err(`registered patch is missing: ${file}`);
    else if (isBinaryPatchText(readFileSync(abs, "utf8"))) err(`patch is not a text diff: ${file}`);
  }
  for (const file of actualFiles) {
    if (!registeredFiles.has(file)) err(`orphan patch file: ${file}`);
  }
  for (const entry of derived.installed) {
    const patches = registry.data.patches[entry.id] ?? [];
    if (patches.length === 0) continue;
    if (patches.some((p) => !existsSync(patchAbsPath(loaded, p.file)))) continue;
    if (!reverseAppliesCleanly(root, entry.id, loaded, registry)) {
      err(`patch for "${entry.id}" is not cleanly applied (reverse check failed): ${patches.map((p) => p.file).join(", ")}`);
    }
  }

  // License notices cover exactly the installed sources.
  const sources = [...new Set(derived.installed.map((e) => e.source).filter(Boolean))].sort();
  const licenseExpected = new Map(sources.map((source) => {
    const [owner, repo] = source.split("/");
    return [`${owner}-${repo}.txt`, source];
  }));
  if (sources.length > 0 && !existsSync(join(root, "THIRD-PARTY.md"))) {
    err("missing license notice THIRD-PARTY.md for installed sources");
  }
  if (sources.length > 0 && existsSync(join(root, "THIRD-PARTY.md"))) {
    const notices = readFileSync(join(root, "THIRD-PARTY.md"), "utf8");
    for (const source of sources) {
      if (!notices.includes(source)) err(`THIRD-PARTY.md does not mention installed source ${source}`);
    }
  }
  const licensesDir = join(root, "licenses");
  const licenseFiles = existsSync(licensesDir)
    ? readdirSync(licensesDir).filter((name) => name.endsWith(".txt")).sort()
    : [];
  for (const [file, source] of licenseExpected) {
    if (!licenseFiles.includes(file)) err(`missing license file licenses/${file} for ${source}`);
  }
  for (const file of licenseFiles) {
    if (!licenseExpected.has(file)) err(`orphan license file licenses/${file}`);
  }

  // Catalogue mentions every derived skill.
  const catalogPath = join(root, "catalog.md");
  if (existsSync(catalogPath)) {
    const catalog = readFileSync(catalogPath, "utf8");
    const allIds = new Set([...authoredIdSet(derived), ...derived.installed.map((e) => e.id)]);
    for (const id of [...allIds].sort()) {
      if (!catalog.includes(`\`${id}\``)) err(`catalog.md does not mention skill "${id}"`);
    }
  }

  // Authored-only catalogue through the pinned CLI, from a temp tree with
  // no lock: tracked installed skills are excluded by construction.
  const authoredIds = authoredIdSet(derived);
  const temp = makeScratchDir(root, "manage-skills-verify-");
  try {
    for (const relRoot of AUTHORED_ROOTS) {
      const from = join(root, relRoot);
      if (existsSync(from)) cpSync(from, join(temp, relRoot), { recursive: true, filter: (src) => !src.includes("node_modules") && !src.includes("/.git/") });
    }
    for (const entry of derived.authored.filter((a) => a.shared)) {
      cpSync(join(root, entry.path), join(temp, ".agents/skills", entry.id), { recursive: true });
    }
    try {
      const offered = new Set(listSourceSkills(temp, { cwd: temp, version: loaded.policy.cli.version }).map((s) => s.name));
      for (const id of [...authoredIds].sort()) if (!offered.has(id)) err(`authored skill "${id}" is not offered by the CLI catalogue`);
      for (const id of [...offered].sort()) if (!authoredIds.has(id)) err(`CLI catalogue offers unexpected skill "${id}"`);
    } catch (error) {
      if (authoredIds.size > 0) err(`authored catalogue check failed: ${error.message}`);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }

  if (online && derived.installed.length > 0) {
    const evaluations = await evaluateInstalled(
      derived.installed.map((e) => ({ id: e.originalName, source: e.source })),
      loaded.policy,
    );
    for (const evaluation of evaluations.values()) {
      if (evaluation.verdict === "reject") err(`audit: ${formatEvaluation(evaluation).split("\n").join(" | ")}`);
    }
  }

  const patchCount = [...registeredFiles].length;
  if (json) {
    process.stdout.write(`${JSON.stringify({
      ok: errors.length === 0,
      errors,
      authored: [...authoredIds].sort(),
      installed: derived.installed.map((e) => e.id).sort(),
      patches: [...registeredFiles].sort(),
    }, null, 2)}\n`);
  } else if (errors.length > 0) {
    process.stdout.write("verify: FAIL\n");
    for (const message of errors) process.stdout.write(`  - ${message}\n`);
  } else {
    process.stdout.write(`verify: ok (${authoredIds.size} authored, ${derived.installed.length} installed, ${patchCount} patches)\n`);
  }
  if (errors.length > 0) process.exitCode = 1;
}
