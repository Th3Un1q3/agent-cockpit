#!/usr/bin/env node
// Find skills by name or capability through the pinned skills CLI (`find`).
// Discovery only: search installs nothing, audits nothing, and pins nothing.
// A result names a source and a skill slug (`<owner/repo>@<skill>`); audit
// and install still run through their own wrappers, under policy.

import { ManageError, usage } from "./lib/errors.mjs";
import { loadPolicy } from "./lib/policy.mjs";
import { resolveRoot, skillDirOf, takeRootFlag } from "./lib/repo.mjs";
import { findSkills } from "./lib/skills-cli.mjs";

main().catch((error) => {
  process.stderr.write(`manage-skills find: ${error.message}\n`);
  process.exit(error instanceof ManageError ? error.exitCode : 1);
});

async function main() {
  const { rootArg, rest } = takeRootFlag(process.argv.slice(2));
  let json = false;
  let owner = null;
  const queryParts = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--json") json = true;
    else if (arg === "--owner") {
      if (!rest[i + 1] || rest[i + 1].startsWith("-")) usage("--owner requires a GitHub owner");
      owner = rest[++i];
    } else if (arg === "--help" || arg === "-h") {
      process.stdout.write("usage: find.mjs <query...> [--owner <owner>] [--json] [--root <path>]\n");
      return;
    } else if (arg.startsWith("-")) usage(`unknown flag: ${arg}`);
    else queryParts.push(arg);
  }
  if (queryParts.length === 0) usage("usage: find.mjs <query...> [--owner <owner>] [--json] [--root <path>]");
  if (owner !== null && !/^[A-Za-z0-9_.-]+$/.test(owner)) usage(`--owner must be a GitHub owner, not: ${owner}`);

  const query = queryParts.join(" ");
  const root = resolveRoot(rootArg);
  const skillDir = skillDirOf(import.meta.url);
  const loaded = loadPolicy(root, skillDir);

  const results = findSkills(query, { cwd: root, version: loaded.policy.cli.version, owner });
  if (results.length === 0) throw new ManageError(`no skills found for "${query}"${owner ? ` (owner ${owner})` : ""}`);

  if (json) {
    process.stdout.write(`${JSON.stringify({ query, owner, results }, null, 2)}\n`);
    return;
  }
  for (const result of results) {
    const installs = result.installs ? ` ${result.installs} installs` : "";
    process.stdout.write(`${result.source}@${result.skill}${installs}\n`);
    if (result.url) process.stdout.write(`  ${result.url}\n`);
  }
}
