#!/usr/bin/env node
// Scaffold project-level manage-skills configuration: the root policy file
// (copied from the shipped default) and an empty patch registry. Existing
// files are validated and left untouched; init never overwrites.

import { copyFileSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { ManageError } from "./lib/errors.mjs";
import { listPatchFiles, loadPatchRegistry, savePatchRegistry, emptyRegistry } from "./lib/patches.mjs";
import { loadPolicy } from "./lib/policy.mjs";
import { resolveRoot, skillDirOf, takeRootFlag } from "./lib/repo.mjs";

try {
  main();
} catch (error) {
  process.stderr.write(`manage-skills init: ${error.message}\n`);
  process.exit(error instanceof ManageError ? error.exitCode : 1);
}

function main() {
  const { rootArg, rest } = takeRootFlag(process.argv.slice(2));
  if (rest.some((arg) => arg === "--help" || arg === "-h")) {
    process.stdout.write("usage: init.mjs [--root <path>]  Scaffold skills-policy.jsonc and the patch registry.\n");
    return;
  }
  if (rest.length > 0) throw new ManageError(`unexpected arguments: ${rest.join(" ")}`, 2);
  const root = resolveRoot(rootArg);
  const skillDir = skillDirOf(import.meta.url);
  const lines = [];

  // Validate whatever already exists before writing anything.
  const loaded = loadPolicy(root, skillDir);
  const registry = loadPatchRegistry(loaded);
  if (!registry.exists && listPatchFiles(loaded).length > 0) {
    throw new ManageError(
      "patch files exist but the patch registry is missing; create the first patch with patch.mjs create instead",
      2,
    );
  }

  if (existsSync(loaded.rootPolicyPath)) {
    lines.push(`skipped ${relative(root, loaded.rootPolicyPath)} (already present)`);
  } else {
    copyFileSync(join(skillDir, "policy.default.jsonc"), loaded.rootPolicyPath);
    lines.push(`created ${relative(root, loaded.rootPolicyPath)}`);
  }

  if (registry.exists) {
    lines.push(`skipped ${relative(root, loaded.patchRegistryPath)} (already present)`);
  } else {
    savePatchRegistry(loaded, emptyRegistry());
    lines.push(`created ${relative(root, loaded.patchRegistryPath)}`);
  }

  for (const line of lines) process.stdout.write(`${line}\n`);
  process.stdout.write("manage-skills init: initialized\n");
}
