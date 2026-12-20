#!/usr/bin/env node
// The AGENTS.md managed block.
//
// The block is static on purpose: it carries the dev-container world model and
// the rules an agent needs up front, not a snapshot of what happens to be
// installed. `just setup` and `just doctor` rewrite it in place; anything
// outside the markers belongs to the repository and is never touched.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MANAGED_BEGIN = "<!-- agent-cockpit:begin -->";
export const MANAGED_END = "<!-- agent-cockpit:end -->";

const BODY = `
## Dev container

This repository runs inside the dev container defined by \`.devcontainer/devcontainer.json\`. The container is your environment: commands run in it, its toolchain and services are already provisioned, and the repository root is your workspace. \`just doctor\` checks and repairs local tools and configuration; if it reports a container-owned tool missing, ask the user to rebuild the dev container.

## Tasks

Run project tasks with \`just\`. Check \`just --list\` for existing recipes, and add one for any repeatable action.

## Temporary files

Write temporary files under \`.tmp/\`.

## Skills

Install skills into this repository with \`just skills add <name>\`; \`just skills\` lists them.

## Browser

The Browse MCP server drives the user's Chrome browser. To pair the Chrome extension, run \`browse pair\` and have the user enter the code under Extensions → browse → Options → advanced with relay \`localhost:19988\`.
`;

export function renderManagedBlock() {
  return BODY;
}

// Returns the text between the markers, or null when either marker is missing.
export function readManagedBlock(text) {
  const begin = text.indexOf(MANAGED_BEGIN);
  const end = text.indexOf(MANAGED_END);
  if (begin === -1 || end === -1 || end < begin) return null;
  return text.slice(begin + MANAGED_BEGIN.length, end);
}

export function hasMarkers(text) {
  return readManagedBlock(text) !== null;
}

// Replaces the block between the markers. Without markers the block is inserted
// after the first heading, so the file keeps a human-authored title on top.
export function replaceManagedBlock(text, block = renderManagedBlock()) {
  const begin = text.indexOf(MANAGED_BEGIN);
  const end = text.indexOf(MANAGED_END);
  if (begin !== -1 && end > begin) {
    return text.slice(0, begin + MANAGED_BEGIN.length) + block + text.slice(end);
  }

  const marked = `${MANAGED_BEGIN}${block}${MANAGED_END}\n`;
  const lines = text.split("\n");
  const heading = lines.findIndex((line) => /^#{1,6}\s/.test(line));
  if (heading === -1) return `${marked}\n${text}`;
  const head = lines.slice(0, heading + 1).join("\n");
  const rest = lines.slice(heading + 1).join("\n").replace(/^\n+/, "");
  return rest === "" ? `${head}\n\n${marked}` : `${head}\n\n${marked}\n${rest}`;
}

export function applyToFile(path) {
  const text = existsSync(path) ? readFileSync(path, "utf8") : "# AGENTS.md\n";
  const next = replaceManagedBlock(text);
  if (next !== text) writeFileSync(path, next);
  return next !== text;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [root, flag = "--print"] = process.argv.slice(2);
  if (!root) {
    process.stderr.write("usage: agents-block.mjs <repo-root> [--check|--write|--print]\n");
    process.exit(2);
  }
  const path = join(root, "AGENTS.md");
  if (flag === "--print") {
    process.stdout.write(renderManagedBlock());
  } else if (flag === "--write") {
    const changed = applyToFile(path);
    process.stdout.write(`agents-block: ${changed ? "rewritten" : "unchanged"}\n`);
  } else if (flag === "--check") {
    const current = existsSync(path) ? readManagedBlock(readFileSync(path, "utf8")) : null;
    if (current === null) {
      process.stderr.write("agents-block: AGENTS.md has no managed block\n");
      process.exit(1);
    }
    if (current.trim() !== renderManagedBlock().trim()) {
      process.stderr.write("agents-block: managed block is stale; run just doctor\n");
      process.exit(1);
    }
    process.stdout.write("agents-block: ok\n");
  } else {
    process.stderr.write(`agents-block: unknown option ${flag}\n`);
    process.exit(2);
  }
}
