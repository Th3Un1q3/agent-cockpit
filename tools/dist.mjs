#!/usr/bin/env node
// Assemble the publishable template payload in src/agentic.
//
// This repository root is the scaffold: the same files a consuming project
// receives are the ones edited here, so the cockpit runs in the configuration it
// publishes. `src/agentic` is a build artifact with an explicit packing list —
// never a second source of truth, and never hand-edited. It is committed so the
// repository is publishable as-is and the artifact is visible in review;
// `just dist-check` fails when it drifts from the root. Anything not listed
// below cannot ship: the skills library, the docs, this tooling.
//
// Two files are generated rather than copied, because a consuming project must
// not inherit this repository's notes or its ignore rules: AGENTS.md keeps the
// managed block and gets a neutral tail, and .gitignore ignores what a project
// generates rather than what a maintainer does.

import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";
import { MANAGED_BEGIN, MANAGED_END, renderManagedBlock } from "../scripts/agents-block.mjs";

const PACKED = [
  ".devcontainer",
  ".opencode",
  "mcp",
  "scripts",
  "tests",
  ".env.example",
  "justfile",
  "opencode.jsonc",
];
const TEMPLATE_METADATA = "template/devcontainer-template.json";
const OUTPUT = "src/agentic";
// Files copied with a PACKED directory but not shipped: tests that exercise
// the skills library, which the payload deliberately excludes.
const PAYLOAD_EXCLUDE = { tests: ["manage-skills.test.sh"] };

const PROJECT_NOTES = `## Project notes

Write project-specific guidance here: what this repository is for, how it is
laid out, and the conventions an agent must follow. Everything above the marker
pair is maintained by \`just doctor\`; everything below it is yours.
`;

const GITIGNORE = `.env
.tmp/
`;

const root = resolve(process.argv[2] ?? ".");
const check = process.argv.includes("--check");

if (check) {
  const scratchRoot = join(root, ".tmp", "dist-check");
  const scratch = join(scratchRoot, OUTPUT);
  rmSync(scratchRoot, { recursive: true, force: true });
  let problems;
  try {
    build(scratch);
    problems = compare(join(root, OUTPUT), scratch);
  } finally {
    rmSync(scratchRoot, { recursive: true, force: true });
    try {
      rmdirSync(join(root, ".tmp"));
    } catch {
      // Not empty, or already gone: leave it.
    }
  }
  if (problems.length > 0) {
    process.stderr.write("dist: the payload is out of date; run just dist\n");
    for (const problem of problems.slice(0, 20)) process.stderr.write(`  ${problem}\n`);
    process.exit(1);
  }
  process.stdout.write("dist: payload is current\n");
} else {
  const target = join(root, OUTPUT);
  if (existsSync(target)) rmSync(target, { recursive: true, force: true });
  build(target);
  process.stdout.write(`dist: wrote ${OUTPUT}\n`);
}

function build(destination) {
  mkdirSync(destination, { recursive: true });
  for (const entry of PACKED) {
    const source = join(root, entry);
    if (!existsSync(source)) {
      process.stderr.write(`dist: missing ${entry} at the repository root\n`);
      process.exit(1);
    }
    cpSync(source, join(destination, entry), { recursive: true });
    for (const excluded of PAYLOAD_EXCLUDE[entry] ?? []) {
      rmSync(join(destination, entry, excluded), { force: true });
    }
  }

  const metadata = join(root, TEMPLATE_METADATA);
  if (!existsSync(metadata)) {
    process.stderr.write(`dist: missing ${TEMPLATE_METADATA}\n`);
    process.exit(1);
  }
  writeFileSync(join(destination, "devcontainer-template.json"), readFileSync(metadata));

  // The root justfile is the consumer justfile plus one optional import of the
  // maintainer recipes. The payload gets the consumer version, so a project
  // never sees `dist` and never reads a path that does not exist there.
  const justfilePath = join(destination, "justfile");
  const consumerJustfile = readFileSync(justfilePath, "utf8")
    .split("\n")
    .filter((line) => !line.startsWith('import? "tools/dev.just"'))
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trimEnd();
  writeFileSync(justfilePath, `${consumerJustfile}\n`);

  writeFileSync(join(destination, "AGENTS.md"), managedAgents());
  writeFileSync(join(destination, ".gitignore"), GITIGNORE);
}

function managedAgents() {
  return `# AGENTS.md\n\n${MANAGED_BEGIN}${renderManagedBlock()}${MANAGED_END}\n\n${PROJECT_NOTES}`;
}

// Compares two trees by relative path and content. Returns human-readable
// differences; an empty list means the payload is current.
function compare(left, right) {
  const problems = [];
  walk(left, right, problems);
  return problems;
}

function walk(left, right, problems) {
  const leftFiles = list(left).map((path) => relative(left, path));
  const rightFiles = list(right).map((path) => relative(right, path));
  for (const path of leftFiles) {
    if (!rightFiles.includes(path)) problems.push(`payload has an unlisted file: ${path}`);
  }
  for (const path of rightFiles) {
    if (!leftFiles.includes(path)) problems.push(`payload is missing: ${path}`);
  }
  for (const path of leftFiles.filter((candidate) => rightFiles.includes(candidate))) {
    const a = readFileSync(join(left, path), "utf8");
    const b = readFileSync(join(right, path), "utf8");
    if (a !== b) problems.push(`differs ${path}`);
  }
}

function list(directory) {
  const files = [];
  const visit = (current) => {
    for (const entry of readdirSync(current)) {
      const path = join(current, entry);
      if (statSync(path).isDirectory()) visit(path);
      else files.push(path);
    }
  };
  if (existsSync(directory)) visit(directory);
  return files.sort();
}
