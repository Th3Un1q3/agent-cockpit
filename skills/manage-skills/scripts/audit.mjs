#!/usr/bin/env node
// Print the audit verdict for a source's skills and the policy decision,
// without installing anything. Exits non-zero when policy rejects any skill.

import { ManageError, usage } from "./lib/errors.mjs";
import { evaluateSlugs, formatEvaluation, fetchAuditData } from "./lib/audit.mjs";
import { loadPolicy } from "./lib/policy.mjs";
import { resolveRoot, skillDirOf, takeRootFlag } from "./lib/repo.mjs";
import { listSourceSkills, parseGitHubSource } from "./lib/skills-cli.mjs";

main().catch((error) => {
  process.stderr.write(`manage-skills audit: ${error.message}\n`);
  process.exit(error instanceof ManageError ? error.exitCode : 1);
});

async function main() {
  const { rootArg, rest } = takeRootFlag(process.argv.slice(2));
  let json = false;
  const skills = [];
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--json") json = true;
    else if (arg === "--skill") {
      let consumed = false;
      while (i + 1 < rest.length && !rest[i + 1].startsWith("-")) { skills.push(rest[++i]); consumed = true; }
      if (!consumed) usage("--skill requires at least one skill name");
    } else if (arg === "--help" || arg === "-h") {
      process.stdout.write("usage: audit.mjs <source> [--skill <name>...] [--json] [--root <path>]\n");
      return;
    } else if (arg.startsWith("-")) usage(`unknown flag: ${arg}`);
    else positional.push(arg);
  }
  if (positional.length !== 1) usage("usage: audit.mjs <source> [--skill <name>...] [--json] [--root <path>]");

  const root = resolveRoot(rootArg);
  const skillDir = skillDirOf(import.meta.url);
  const loaded = loadPolicy(root, skillDir);
  const source = positional[0];
  const parsed = parseGitHubSource(source);
  if (!parsed) usage(`only GitHub sources can be audited in v1: ${source}`);

  const slugs = skills.length > 0 ? skills : listSourceSkills(source, { cwd: root, version: loaded.policy.cli.version }).map((s) => s.name);
  const data = await fetchAuditData(parsed.ownerRepo, slugs);
  const results = evaluateSlugs(data, parsed.ownerRepo, slugs, loaded.policy);

  if (json) {
    process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
  } else {
    for (const result of results) process.stdout.write(`${formatEvaluation(result)}\n`);
  }
  if (results.some((result) => result.verdict === "reject")) process.exitCode = 1;
}
