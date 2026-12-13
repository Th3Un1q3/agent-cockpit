#!/usr/bin/env node
// Install third-party skills from a GitHub source under project policy:
// pin and allowlist checks, install-time collision detection, and a
// wrapper-side audit gate all run before the CLI writes anything.

import { ManageError, usage } from "./lib/errors.mjs";
import { evaluateSlugs, fetchAuditData, formatEvaluation } from "./lib/audit.mjs";
import { BUILTIN_IDS, deriveOwnership } from "./lib/derive.mjs";
import { loadPatchRegistry, replayPatches } from "./lib/patches.mjs";
import { loadPolicy, sourceAllowed } from "./lib/policy.mjs";
import { assertCleanManaged, resolveRoot, rollbackNewPaths, skillDirOf, takeRootFlag } from "./lib/repo.mjs";
import { listSourceSkills, parseGitHubSource, parseJsonStdout, runSkills } from "./lib/skills-cli.mjs";

main().catch((error) => {
  process.stderr.write(`manage-skills install: ${error.message}\n`);
  process.exit(error instanceof ManageError ? error.exitCode : 1);
});

async function main() {
  const { rootArg, rest } = takeRootFlag(process.argv.slice(2));
  const requested = [];
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--skill") {
      let consumed = false;
      while (i + 1 < rest.length && !rest[i + 1].startsWith("-")) { requested.push(rest[++i]); consumed = true; }
      if (!consumed) usage("--skill requires at least one skill name");
    } else if (arg === "--help" || arg === "-h") {
      process.stdout.write("usage: install.mjs <owner/repo[@ref]> [--skill <name>...] [--root <path>]\n");
      return;
    } else if (arg.startsWith("-")) usage(`unknown flag: ${arg}`);
    else positional.push(arg);
  }
  if (positional.length !== 1) usage("usage: install.mjs <owner/repo[@ref]> [--skill <name>...] [--root <path>]");

  const root = resolveRoot(rootArg);
  const skillDir = skillDirOf(import.meta.url);
  const loaded = loadPolicy(root, skillDir);
  const policy = loaded.policy;
  const managedPaths = [".agents/skills", "skills-lock.json", policy.patchDir];
  assertCleanManaged(root, managedPaths, "install");

  const sourceArg = positional[0];
  const parsed = parseGitHubSource(sourceArg);
  if (!parsed) usage(`only GitHub owner/repo sources are supported in v1: ${sourceArg}`);
  if (policy.sources.requirePin && !parsed.ref) {
    throw new ManageError(`source ${sourceArg} is not pinned; pass an explicit @<tag-or-commit> (sources.requirePin)`);
  }
  if (!sourceAllowed(policy.sources.allow, parsed.ownerRepo)) {
    throw new ManageError(`source ${parsed.ownerRepo} is not in sources.allow`);
  }

  const available = listSourceSkills(sourceArg, { cwd: root, version: policy.cli.version }).map((s) => s.name);
  const candidates = requested.length > 0 ? requested : available;
  const missing = candidates.filter((name) => !available.includes(name));
  if (missing.length > 0) {
    throw new ManageError(`skill(s) not found in ${parsed.ownerRepo}: ${missing.join(", ")} (available: ${available.join(", ")})`);
  }

  const derived = deriveOwnership(root);
  const collisions = [];
  for (const id of candidates) {
    if (BUILTIN_IDS.includes(id)) collisions.push(`${id}: built-in OpenCode skill ID`);
    else if (derived.authoredById.has(id)) collisions.push(`${id}: authored skill already exists at ${derived.authoredById.get(id).map((a) => a.path).join(", ")}`);
    else if (derived.installedById.has(id) && derived.installedById.get(id).source.toLowerCase() !== parsed.ownerRepo.toLowerCase()) {
      collisions.push(`${id}: already installed from ${derived.installedById.get(id).source}`);
    }
  }
  if (collisions.length > 0) {
    throw new ManageError(`install collision(s):\n${collisions.map((c) => `  ${c}`).join("\n")}`);
  }

  const data = await fetchAuditData(parsed.ownerRepo, candidates);
  const evaluations = evaluateSlugs(data, parsed.ownerRepo, candidates, policy);
  const rejected = evaluations.filter((e) => e.verdict === "reject");
  if (rejected.length > 0) {
    throw new ManageError(`audit policy rejects install:\n${rejected.map(formatEvaluation).map((block) => block.split("\n").map((l) => `  ${l}`).join("\n")).join("\n")}`);
  }

  const createdPaths = [...candidates.map((id) => `.agents/skills/${id}`), "skills-lock.json"];
  try {
    const result = runSkills(
      ["add", sourceArg, ...candidates.flatMap((id) => ["-s", id]), "-a", "opencode", "--copy", "-y", "--json"],
      { cwd: root, version: policy.cli.version },
    );
    const results = parseJsonStdout(result.stdout);
    const failed = (Array.isArray(results) ? results : []).filter((r) => r.status !== "installed");
    const installedNames = new Set((Array.isArray(results) ? results : []).map((r) => r.name));
    const notInstalled = candidates.filter((id) => !installedNames.has(id));
    if (failed.length > 0 || notInstalled.length > 0) {
      throw new ManageError(`skills CLI did not install every requested skill (missing: ${notInstalled.join(", ") || "none"})`);
    }
    const registry = loadPatchRegistry(loaded);
    for (const id of candidates) {
      if ((registry.data.patches[id] ?? []).length > 0) replayPatches(root, id, loaded, registry, "forward");
    }
  } catch (error) {
    rollbackNewPaths(root, managedPaths, createdPaths);
    throw error;
  }

  for (const id of candidates) process.stdout.write(`installed ${id} from ${parsed.ownerRepo}@${parsed.ref}\n`);
}
