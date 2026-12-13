#!/usr/bin/env node
// List authored versus installed skills, derived from the lock file and the
// repository tree. Installed rows carry their patch count from the registry.

import { ManageError, usage } from "./lib/errors.mjs";
import { deriveOwnership } from "./lib/derive.mjs";
import { loadPatchRegistry } from "./lib/patches.mjs";
import { loadPolicy } from "./lib/policy.mjs";
import { resolveRoot, skillDirOf, takeRootFlag } from "./lib/repo.mjs";

try {
  main();
} catch (error) {
  process.stderr.write(`manage-skills list: ${error.message}\n`);
  process.exit(error instanceof ManageError ? error.exitCode : 1);
}

function main() {
  const { rootArg, rest } = takeRootFlag(process.argv.slice(2));
  let json = false;
  let markdown = false;
  for (const arg of rest) {
    if (arg === "--json") json = true;
    else if (arg === "--markdown") markdown = true;
    else if (arg === "--help" || arg === "-h") {
      process.stdout.write("usage: list.mjs [--markdown] [--json] [--root <path>]\n");
      return;
    } else usage(`unknown flag: ${arg}`);
  }
  if (json && markdown) usage("--json and --markdown cannot be combined");

  const root = resolveRoot(rootArg);
  const skillDir = skillDirOf(import.meta.url);
  const loaded = loadPolicy(root, skillDir);
  const registry = loadPatchRegistry(loaded);
  const derived = deriveOwnership(root);

  const authored = [...derived.authored].sort((a, b) => a.id.localeCompare(b.id) || a.path.localeCompare(b.path));
  const installed = [...derived.installed]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((entry) => ({ ...entry, patches: registry.data.patches[entry.id] ?? [] }));

  if (json) {
    process.stdout.write(`${JSON.stringify({
      authored: authored.map((a) => ({ id: a.id, path: a.path, shared: a.shared })),
      installed: installed.map((e) => ({ id: e.id, source: e.source, commit: e.commit, patches: e.patches.map((p) => p.file) })),
    }, null, 2)}\n`);
    return;
  }
  if (markdown) {
    const lines = ["## Authored skills", "", "| Skill | Path | Source |", "| --- | --- | --- |"];
    for (const a of authored) lines.push(`| \`${a.id}\` | \`${a.path}\` | ${a.shared ? "shared directory" : "authored root"} |`);
    lines.push("", "## Installed skills", "", "| Skill | Source | Commit | Patches |", "| --- | --- | --- | --- |");
    for (const e of installed) {
      lines.push(`| \`${e.id}\` | \`${e.source}\` | ${e.commit ? `\`${String(e.commit).slice(0, 12)}\`` : "-"} | ${e.patches.length} |`);
    }
    process.stdout.write(`${lines.join("\n")}\n`);
    return;
  }
  process.stdout.write(`Authored skills (${authored.length}):\n`);
  for (const a of authored) process.stdout.write(`  ${a.id}  ${a.path}${a.shared ? " (shared)" : ""}\n`);
  process.stdout.write(`Installed skills (${installed.length}):\n`);
  for (const e of installed) {
    process.stdout.write(`  ${e.id}  ${e.source}${e.commit ? `@${String(e.commit).slice(0, 12)}` : ""} patches=${e.patches.length}\n`);
  }
}
