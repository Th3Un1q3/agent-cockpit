#!/usr/bin/env node
// The AGENTS.md managed block.
//
// The block describes the container the agent is running in: the world model,
// the `just` contract, the temporary directory, and how skills are offered. It
// is static on purpose — it states the environment's promises, not a snapshot
// of what happens to be installed. `just doctor` rewrites it in place; anything
// outside the markers belongs to the repository and is never touched.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MANAGED_BEGIN = "<!-- agent-cockpit:begin -->";
export const MANAGED_END = "<!-- agent-cockpit:end -->";

const BODY = `
## You are an agent in a dev container

This repository is developed inside a dev container. The container is the
environment: there is no bootstrap step to perform before working, and a missing
tool is a \`just doctor\` away.

## Use \`just\` for everything

Run tasks through \`just\`, and read \`just --list\` before inventing a command. If a
repeatable action has no recipe, add one instead of running shell by hand.

| recipe | purpose |
| --- | --- |
| \`just doctor\` | verify and repair this container |
| \`just test\` | run the repository test suite |
| \`just mcp-check\` | verify MCP definitions match the generated config |
| \`just mcp-sync\` | regenerate the OpenCode MCP config |
| \`just skills\` | list the skills this environment offers |
| \`just worktree-prune\` | remove worktrees whose work has landed |

## Temporary files

Write every temporary file — drafts, logs, downloads, handoffs, throwaway
scripts — under \`.tmp/\`. It is gitignored, it sits next to the work it
describes, and it survives the session. Do not use \`/tmp\` for work you may need
to read again.

## Skills

Skills are installed per repository, never baked into the image. \`just skills\`
lists what this environment offers; \`just skills add <name>\` installs one.

## Browser

Browse is installed for OpenCode. Its relay listens on \`127.0.0.1:19988\`
inside the container and is forwarded to \`localhost:19988\` on the host. Add the
Chrome extension, then run \`browse pair\` in the container and enter the code in
Extensions → browse → Options → advanced with relay address \`localhost:19988\`.
Pairings persist across container rebuilds in the per-project
\`~/.local/share/browse\` volume.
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
