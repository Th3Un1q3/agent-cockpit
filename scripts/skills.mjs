#!/usr/bin/env node
// Offer the skills this environment publishes.
//
// The skills live in the agent-cockpit repository, not in the image and not in
// this repository. `npx skills add <source> -l` enumerates them without
// installing anything; `-s <name>` installs exactly one. The CLI must never be
// called without `-s` here: inside an agent shell it detects the agent and
// installs every skill in the source non-interactively. The agent variables are
// scrubbed for the same reason.
//
// Output is written for a human reading the Dev Containers log, because a
// container lifecycle cannot prompt.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { SKILLS_CLI_VERSION } from "./provision.mjs";

// Pinned defaults: the skills source ref follows the template release era
// (bump in the same commit as template/devcontainer-template.json's version;
// tests/dist.test.mjs enforces the match) and the CLI version is owned by the
// provisioning module (mirroring manage-skills' policy default). Env overrides
// below still win for maintainers.
const DEFAULT_SOURCE = "Th3Un1q3/agent-cockpit@v0.1.1";
const AGENT_VARIABLES = [
  "OPENCODE",
  "AI_AGENT",
  "CLAUDECODE",
  "CLAUDE_CODE",
  "CURSOR_AGENT",
  "CODEX_SANDBOX",
  "GEMINI_CLI",
  "ANTIGRAVITY",
];
const TIMEOUT_MS = 180_000;
// The start-time notice runs inside `postStartCommand`, so it gets a short
// leash: a slow network must not hold the container attach open.
const NOTICE_TIMEOUT_MS = 30_000;
// The CLI renders a boxed table: names sit at four spaces past the last border,
// descriptions at six and wrap onto further lines at the same indent. The footer
// ("Tip: ...", "Use --skill ...") also sits at four, so it is filtered by its
// leading word. Anything else unrecognised is ignored rather than guessed at.
const FOOTER = /^(Tip:|Use --?skill|Use the --|Found \d|Source:|Local path|Available Skills|Agent detected|General|Mattpocock Skills|Skills$)/;

const [root, action = "list", name] = process.argv.slice(2);
if (!root) fail("usage: skills.mjs <repo-root> [list|add <name>|notice]");

const source = (process.env.AGENT_COCKPIT_SKILLS_SOURCE ?? "").trim() || DEFAULT_SOURCE;
const cliVersion = (process.env.SKILLS_CLI_VERSION ?? "").trim() || SKILLS_CLI_VERSION;
const marker = join(homedir(), ".local", "state", "agent-cockpit", "skills-notice");

if (action === "list") {
  const skills = enumerate();
  if (skills === null) process.exit(1);
  printCatalog(skills);
} else if (action === "add") {
  if (!name) fail("usage: skills.mjs <repo-root> add <name>");
  install(name);
} else if (action === "notice") {
  if (existsSync(marker)) {
    process.stdout.write(
      `Skills: run \`just skills\` to see what ${source} offers, \`just skills add <name>\` to install one.\n`,
    );
  } else {
    const skills = enumerate(NOTICE_TIMEOUT_MS);
    try {
      mkdirSync(join(homedir(), ".local", "state", "agent-cockpit"), { recursive: true });
      writeFileSync(marker, `${new Date().toISOString()} ${source}\n`);
    } catch {
      // The marker only suppresses repetition; failing to write it is harmless.
    }
    if (skills === null) {
      process.stdout.write(
        `Skills: could not reach ${source}. Run \`just skills\` when the network is available.\n`,
      );
    } else {
      printCatalog(skills);
    }
  }
} else {
  fail(`unknown action: ${action}`);
}

function enumerate(timeout = TIMEOUT_MS) {
  const result = runSkills(["add", source, "-l"], timeout);
  if (result.status !== 0) {
    process.stderr.write(`skills: cannot list ${source}: ${firstLine(result.stderr) || "unknown error"}\n`);
    return null;
  }
  return parseCatalog(clean(result.stdout));
}

function parseCatalog(text) {
  const skills = [];
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const border = raw.lastIndexOf("│");
    if (border === -1) continue;
    const cell = raw.slice(border + 1);
    const indent = cell.length - cell.trimStart().length;
    const value = clean(cell).trim();
    if (value === "") continue;
    if (indent <= 4) {
      if (FOOTER.test(value)) {
        current = null;
        continue;
      }
      current = { name: value, description: "" };
      skills.push(current);
    } else if (current) {
      current.description = current.description ? `${current.description} ${value}` : value;
    }
  }
  return skills;
}

function printCatalog(skills) {
  if (skills.length === 0) {
    process.stdout.write(`Skills: ${source} lists no skills.\n`);
    return;
  }
  const width = Math.max(...skills.map((skill) => skill.name.length));
  const lines = skills.map(
    (skill, index) =>
      `  ${String(index + 1).padStart(2)}  ${skill.name.padEnd(width)}  ${skill.description}`.trimEnd(),
  );
  process.stdout.write(
    [
      `${source} offers ${skills.length} skill${skills.length === 1 ? "" : "s"}:`,
      "",
      ...lines,
      "",
      "Install one with: just skills add <name>",
      "",
    ].join("\n"),
  );
}

function install(name) {
  const result = runSkills(["add", source, "-s", name, "--yes"]);
  const ok = result.status === 0 && existsSync(join(root, ".agents", "skills", name, "SKILL.md"));
  if (!ok) {
    process.stderr.write(
      `skills: cannot install "${name}": ${firstLine(result.stderr) || firstLine(result.stdout) || "not in the source"}\n`,
    );
    process.stderr.write(`skills: run \`just skills\` to see the offered names.\n`);
    process.exit(1);
  }
  process.stdout.write(`Installed ${name} into .agents/skills; commit skills-lock.json with it.\n`);
}

function runSkills(args, timeout = TIMEOUT_MS) {
  const env = { ...process.env };
  for (const variable of AGENT_VARIABLES) delete env[variable];
  return spawnSync("npx", ["-y", `skills@${cliVersion}`, ...args], {
    cwd: root,
    env,
    encoding: "utf8",
    timeout,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function clean(text) {
  return (text ?? "").replace(/\u001b\[[0-9;?]*[A-Za-z]/gu, "");
}

function firstLine(text) {
  return clean(text).split(/\r?\n/).find((line) => line.trim() !== "")?.trim() ?? "";
}

function fail(message) {
  process.stderr.write(`skills: ${message}\n`);
  process.exit(2);
}
