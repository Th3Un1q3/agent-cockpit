import { spawnSync } from "node:child_process";
import { ManageError } from "./errors.mjs";

// Inside an agent session the CLI detects the agent and installs/removes
// everything non-interactively, so agent variables are always scrubbed and
// every invocation pins its agents and skills explicitly.
const AGENT_VARIABLES = [
  "OPENCODE", "AI_AGENT", "CLAUDECODE", "CLAUDE_CODE", "CURSOR_AGENT",
  "CODEX_SANDBOX", "GEMINI_CLI", "ANTIGRAVITY",
];

const FOOTER = /^(Tip:|Use --?skill|Use the --|Found \d|Source:|Local path|Available Skills|Agent detected|General|Mattpocock Skills|Skills$)/;

export function scrubbedEnv() {
  const env = { ...process.env };
  for (const variable of AGENT_VARIABLES) delete env[variable];
  return env;
}

export function runSkills(args, { cwd, version }) {
  const result = spawnSync("npx", ["-y", `skills@${version}`, ...args], {
    cwd,
    env: scrubbedEnv(),
    encoding: "utf8",
    timeout: 300_000,
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) throw new ManageError(`cannot run the skills CLI: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = firstLine(result.stderr) || firstLine(result.stdout) || "unknown error";
    throw new ManageError(`skills CLI failed (${args[0] || "command"}): ${detail}`);
  }
  return result;
}

export function parseJsonStdout(text) {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("[");
    if (start >= 0) return JSON.parse(trimmed.slice(start));
    throw new ManageError("skills CLI did not return machine-readable JSON");
  }
}

function clean(text) {
  return (text ?? "").replace(/\u001b\[[0-9;?]*[A-Za-z]/gu, "");
}

function firstLine(text) {
  return clean(text).split(/\r?\n/).find((line) => line.trim() !== "")?.trim() ?? "";
}

// Parse the boxed `add <source> -l` catalogue: skill names sit at four spaces
// past the last border, descriptions at six (wrapped continuations likewise).
export function parseCatalogOutput(text) {
  const skills = [];
  let current = null;
  for (const raw of clean(text).split(/\r?\n/)) {
    const border = raw.lastIndexOf("│");
    if (border === -1) continue;
    const cell = raw.slice(border + 1);
    const indent = cell.length - cell.trimStart().length;
    const value = cell.trim();
    if (value === "") continue;
    if (!/│/.test(raw) && !raw.includes("│")) continue;
    if (indent <= 4) {
      if (FOOTER.test(value)) { current = null; continue; }
      current = { name: value, description: "" };
      skills.push(current);
    } else if (current) {
      current.description = current.description ? `${current.description} ${value}` : value;
    }
  }
  return skills;
}

export function listSourceSkills(source, { cwd, version }) {
  const result = runSkills(["add", source, "-l"], { cwd, version });
  const skills = parseCatalogOutput(result.stdout);
  if (skills.length === 0) throw new ManageError(`no skills listed for source "${source}"`);
  return skills;
}

// Parse `find <query>` output: one `<owner/repo>@<slug> <n> installs` line per
// candidate, each optionally followed by its skills.sh URL line. Headings
// ("Install with …", "Partial matches …") and the no-results line carry no
// candidate and are ignored. The `@<slug>` here is the skill slug in the
// source, not a ref — callers must not feed it to install as a pin.
export function parseFindOutput(text) {
  const candidates = [];
  let current = null;
  for (const raw of clean(text).split(/\r?\n/)) {
    const line = raw.trim();
    const match = line.match(/^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)@([A-Za-z0-9_.-]+)(?:\s+(\S+)\s+installs)?$/);
    if (match) {
      current = { source: match[1], skill: match[2], installs: match[3] ?? null, url: null };
      candidates.push(current);
      continue;
    }
    const url = line.match(/^└?\s*(https:\/\/skills\.sh\/(\S+))$/);
    if (url && current && url[2] === `${current.source}/${current.skill}`) {
      current.url = url[1];
    }
  }
  return candidates;
}

export function findSkills(query, { cwd, version, owner }) {
  const args = ["find", query];
  if (owner) args.push("--owner", owner);
  const result = runSkills(args, { cwd, version });
  return parseFindOutput(result.stdout);
}

// Normalize the GitHub source forms the wrapper supports to owner/repo plus
// an optional ref. Returns null for anything that is not a GitHub source.
export function parseGitHubSource(input) {
  if (typeof input !== "string" || input.trim() === "") return null;
  let text = input.trim();
  let ref = null;

  const ssh = text.match(/^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?$/);
  if (ssh) return validOwnerRepo(ssh[1], ssh[2], null, input);

  if (/^https?:\/\//i.test(text)) {
    let url;
    try { url = new URL(text); } catch { return null; }
    if (url.hostname !== "github.com") return null;
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;
    const [owner, repoRaw] = parts;
    const repo = repoRaw.replace(/\.git$/, "");
    if (parts[2] === "tree" && parts[3]) ref = decodeURIComponent(parts.slice(3).join("/"));
    else if (parts.length > 2) return null;
    return validOwnerRepo(owner, repo, ref, input);
  }

  if (text.startsWith("git@") || text.includes("://") || text.startsWith("/") || text.startsWith(".")) return null;
  const at = text.indexOf("@");
  if (at > 0) { ref = text.slice(at + 1) || null; text = text.slice(0, at); }
  const parts = text.split("/").filter(Boolean);
  if (parts.length !== 2) return null;
  return validOwnerRepo(parts[0], parts[1].replace(/\.git$/, ""), ref, input);
}

function validOwnerRepo(owner, repo, ref, input) {
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo) || owner === "." || repo === ".") return null;
  return { ownerRepo: `${owner}/${repo}`, owner, repo, ref, input };
}
