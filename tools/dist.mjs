#!/usr/bin/env node
// Assemble the publishable template payload in src/agentic.
//
// This repository root is the scaffold: the same files a consuming project
// receives are the ones edited here, so the cockpit runs in the configuration it
// publishes. `src/agentic` is a build artifact with an explicit inventory —
// never a second source of truth, and never hand-edited. It is committed so the
// repository is publishable as-is and the artifact is visible in review;
// `just dist-check` fails when it drifts from the root. Every root harness file
// is either shipped here or explicitly excluded with its reason, so adding a
// file cannot quietly leave it out of the payload.
//
// Three files are generated rather than copied, because a consuming project
// must not inherit this repository's notes or its ignore rules: AGENTS.md keeps
// the managed block and gets a neutral tail, .gitignore ignores what a project
// generates rather than what a maintainer does, and justfile drops the optional
// maintainer import. The template metadata is renamed to its payload location.

import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { MANAGED_BEGIN, MANAGED_END, renderManagedBlock } from "../scripts/agents-block.mjs";

const OUTPUT = "src/agentic";

// Every source file that ships, keyed by its repository-root path. The payload
// path defaults to the same relative path; `to` renames it and `render`
// transforms its contents while preserving the source file's mode.
const SHIPPED = new Map([
  [".devcontainer/devcontainer.json", {}],
  [".devcontainer/devcontainer-lock.json", {}],
  [".devcontainer/gitconfig", {}],
  [".githooks/commit-msg", {}],
  ["commit-policy.jsonc", {}],
  [".opencode/commands/check.md", {}],
  [".opencode/commands/doctor.md", {}],
  [".opencode/commands/grill-yes.md", {}],
  [".opencode/commands/skills.md", {}],
  ["mcp/servers.json", {}],
  ["scripts/agents-block.mjs", {}],
  ["scripts/commit-check.mjs", {}],
  ["scripts/doctor.mjs", {}],
  ["scripts/jsonc.mjs", {}],
  ["scripts/grill-yes.sh", {}],
  ["scripts/mcp-check-lib.mjs", {}],
  ["scripts/mcp-check.mjs", {}],
  ["scripts/mcp-lib.mjs", {}],
  ["scripts/mcp-sync.mjs", {}],
  ["scripts/provision.mjs", {}],
  ["scripts/skills.mjs", {}],
  ["scripts/worktree-prune.mjs", {}],
  ["tests/agents-block.test.mjs", {}],
  ["tests/commit-check.test.mjs", {}],
  ["tests/doctor.test.mjs", {}],
  ["tests/doctor-drift.test.mjs", {}],
  ["tests/harness.mjs", {}],
  ["tests/jsonc-cat.mjs", {}],
  ["tests/mcp-check.test.mjs", {}],
  ["tests/mcp-credential.test.mjs", {}],
  ["tests/mcp-local.test.mjs", {}],
  ["tests/mcp-sync.test.mjs", {}],
  ["tests/setup.test.mjs", {}],
  ["tests/skills.test.mjs", {}],
  ["tests/worktree-prune.test.mjs", {}],
  [".env.example", {}],
  ["AGENTS.md", { render: () => managedAgents() }],
  [".gitignore", { render: () => GITIGNORE }],
  ["justfile", { render: consumerJustfile }],
  ["opencode.jsonc", {}],
  ["template/devcontainer-template.json", { to: "devcontainer-template.json" }],
]);

// Everything else at the repository root is explicitly excluded with a reason.
// A new file that is neither shipped nor listed here fails `dist-check`.
const EXCLUDED = new Map([
  [".agents", "installed third-party skills (dogfood only; never shipped)"],
  [".env", "local environment secrets (gitignored)"],
  [".git", "version control metadata"],
  [".github", "maintainer tooling (CI workflows and actions)"],
  [".skills", "local patch registry for installed third-party skills"],
  [".tmp", "local scratch (gitignored)"],
  ["LICENSE", "repository metadata (template licenseURL points at it)"],
  ["README.md", "documentation"],
  ["catalog.md", "documentation (skill catalogue)"],
  ["docs", "documentation"],
  ["GLOSSARY.md", "documentation (this repository's writing glossary)"],
  ["skills", "skills library (never shipped)"],
  ["skills-lock.json", "provenance for this repository's installed third-party skills"],
  ["skills-policy.jsonc", "policy for this repository's installed third-party skills"],
  ["src", "generated payload output"],
  ["tests/conformance.test.mjs", "conformance fixtures exercise the skills library, which is not shipped"],
  ["tests/conventional-commit.test.mjs", "tests the skills library, which is not shipped"],
  ["tests/dist.test.mjs", "tests maintainer payload tooling, which is not shipped"],
  ["tests/fixtures", "conformance fixtures exercise the skills library, which is not shipped"],
  ["tests/issue-status.test.mjs", "tests maintainer issue tooling, which is not shipped"],
  ["tests/manage-skills.test.mjs", "tests the skills library, which is not shipped"],
  ["tests/release-decision.test.mjs", "tests maintainer release tooling, which is not shipped"],
  ["tests/writing-renderer.test.mjs", "tests the skills library, which is not shipped"],
  ["tools", "maintainer tooling (payload build, schemas, dev recipes)"],
]);

const PROJECT_NOTES = `## Project notes

Write project-specific guidance here: what this repository is for, how it is
laid out, and the conventions an agent must follow. Everything above the marker
pair is maintained by \`just doctor\`; everything below it is yours.
`;

const GITIGNORE = `.env
.tmp/
`;

function consumerJustfile(text) {
  return `${text
    .split("\n")
    .filter((line) => !line.startsWith('import? "tools/dev.just"'))
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trimEnd()}\n`;
}

function managedAgents() {
  return `# AGENTS.md\n\n${MANAGED_BEGIN}${renderManagedBlock()}${MANAGED_END}\n\n${PROJECT_NOTES}`;
}

function buildPayload(root) {
  const entries = new Map();
  const problems = [];
  for (const [source, spec] of SHIPPED) {
    const sourcePath = join(root, source);
    let stats;
    try {
      stats = statSync(sourcePath);
    } catch {
      problems.push(`listed source is missing: ${source}`);
      continue;
    }
    if (!stats.isFile()) {
      problems.push(`listed source is not a file: ${source}`);
      continue;
    }
    const destination = spec.to ?? source;
    const mode = stats.mode & 0o777;
    const sourceBytes = readFileSync(sourcePath);
    const content = spec.render
      ? Buffer.from(spec.render(sourceBytes.toString("utf8")))
      : sourceBytes;
    entries.set(destination, { content, mode });
  }
  return { entries, problems };
}

function inventoryProblems(root) {
  const problems = [];
  const isExcluded = (path) => {
    if (EXCLUDED.has(path)) return true;
    for (const entry of EXCLUDED.keys()) {
      if (path.startsWith(`${entry}/`)) return true;
    }
    return false;
  };
  const visit = (directory, prefix) => {
    for (const entry of readdirSync(directory).sort()) {
      const path = prefix ? `${prefix}/${entry}` : entry;
      if (isExcluded(path)) continue;
      const fullPath = join(directory, entry);
      const stats = lstatSync(fullPath);
      if (stats.isDirectory()) visit(fullPath, path);
      else if (!SHIPPED.has(path)) problems.push(`unaccounted file: ${path}`);
    }
  };
  if (existsSync(root)) visit(root, "");
  return problems;
}

// Builds the payload from the root inventory into `destination`.
export function build(root, destination) {
  const problems = inventoryProblems(root);
  const payload = buildPayload(root);
  problems.push(...payload.problems);
  if (problems.length > 0) throw new Error(problems.join("\n"));

  rmSync(destination, { recursive: true, force: true });
  mkdirSync(destination, { recursive: true });
  for (const [path, { content, mode }] of payload.entries) {
    const target = join(destination, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, { mode });
    chmodSync(target, mode);
  }
}

// Compares an existing payload against the root inventory and content. Returns
// human-readable differences; an empty list means the payload is current.
export function compare(root, payload) {
  const problems = inventoryProblems(root);
  const expected = buildPayload(root);
  problems.push(...expected.problems);

  const actual = new Map();
  if (existsSync(payload)) {
    const visit = (directory, prefix) => {
      for (const entry of readdirSync(directory).sort()) {
        const path = prefix ? `${prefix}/${entry}` : entry;
        const fullPath = join(directory, entry);
        const stats = lstatSync(fullPath);
        if (stats.isDirectory()) visit(fullPath, path);
        else actual.set(path, { path: fullPath, mode: stats.mode & 0o777 });
      }
    };
    visit(payload, "");
  }

  const destinations = new Set();
  for (const [source, spec] of SHIPPED) destinations.add(spec.to ?? source);

  for (const path of actual.keys()) {
    if (!expected.entries.has(path) && !destinations.has(path)) {
      problems.push(`payload has an unlisted file: ${path}`);
    }
  }
  for (const [path, wanted] of expected.entries) {
    const found = actual.get(path);
    if (!found) {
      problems.push(`payload is missing: ${path}`);
      continue;
    }
    if (found.mode !== wanted.mode) {
      problems.push(
        `mode differs ${path} (expected ${formatMode(wanted.mode)}, got ${formatMode(found.mode)})`,
      );
    }
    if (!readFileSync(found.path).equals(wanted.content)) {
      problems.push(`differs ${path}`);
    }
  }
  return problems;
}

function formatMode(mode) {
  return mode.toString(8).padStart(3, "0");
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  const root = resolve(process.argv[2] ?? ".");
  const check = process.argv.includes("--check");
  if (check) {
    const problems = compare(root, join(root, OUTPUT));
    if (problems.length > 0) {
      process.stderr.write("dist: the payload is out of date; run just dist\n");
      for (const problem of problems.slice(0, 20)) process.stderr.write(`  ${problem}\n`);
      process.exit(1);
    }
    process.stdout.write("dist: payload is current\n");
  } else {
    try {
      build(root, join(root, OUTPUT));
    } catch (error) {
      process.stderr.write("dist: cannot build the payload\n");
      for (const problem of error.message.split("\n")) process.stderr.write(`  ${problem}\n`);
      process.exit(1);
    }
    process.stdout.write(`dist: wrote ${OUTPUT}\n`);
  }
}
