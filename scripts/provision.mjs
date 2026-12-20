#!/usr/bin/env node
// Prepare this repository's environment and first-run agentic setup.
//
// This module is the one explicit list of software the container expects and
// owns the install commands for everything that is not baked into an image
// feature. It also owns the shared check/repair helpers for .env, home-directory
// ownership, the git-config include, the managed AGENTS.md block, and the MCP
// config so doctor and setup never disagree.
//
// Default mode installs and repairs; --check is read-only and exits 0 (ok),
// 1 (action needed), or 2 (the check itself failed).

import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkMcp } from "./mcp-check-lib.mjs";
import {
  isObject,
  loadDefinitions,
  referencedVariables,
  REPAIRABLE_MCP_KINDS,
} from "./mcp-lib.mjs";
import { readManagedBlock, renderManagedBlock, replaceManagedBlock } from "./agents-block.mjs";

const scriptDirectory = fileURLToPath(new URL(".", import.meta.url));

// The runtime skills CLI pin lives here with the other provisioning
// declarations; scripts/skills.mjs imports it and tools/dist.test.mjs keeps it
// aligned with manage-skills' policy default.
export const SKILLS_CLI_VERSION = "1.10.1";

const OWNED_DIRECTORIES = [
  ".local",
  ".local/bin",
  ".local/state",
  ".local/share/opencode",
  ".local/share/browse",
];

const DEPENDENCIES = [
  { id: "tool.node", kind: "container", command: "node" },
  { id: "tool.just", kind: "container", command: "just" },
  { id: "tool.git", kind: "container", command: "git" },
  { id: "tool.gh", kind: "container", command: "gh" },
  {
    id: "tool.poppler",
    kind: "system",
    command: "pdftotext",
    installer: () =>
      "sudo apt-get update && sudo apt-get install -y --no-install-recommends poppler-utils && sudo rm -rf /var/lib/apt/lists/*",
  },
  {
    id: "tool.opencode",
    kind: "user-local",
    command: "opencode",
    installer: (env) => {
      const version = (env.OPENCODE_VERSION ?? "").trim();
      return version
        ? `curl -fsSL https://opencode.ai/v2/install | bash -s -- --version ${version}`
        : "curl -fsSL https://opencode.ai/v2/install | bash";
    },
  },
  {
    id: "tool.browse",
    kind: "user-local",
    command: "browse",
    installer: () =>
      "curl -fsSL https://opencode.ai/browse/install | bash -s -- --agent none --no-open --no-wait --no-modify-path",
  },
];

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`provision: ${error.message}\n`);
    process.exit(2);
  }
}

function main() {
  const { root, check } = parseArguments(process.argv.slice(2));
  const home = process.env.HOME || homedir();
  const results = runSetup({ root, home, env: process.env, check });
  renderSetup(results);
  process.exitCode = results.some((result) => result.status === "action") ? 1 : 0;
}

function parseArguments(args) {
  const [rootArgument, ...flags] = args;
  if (!rootArgument || rootArgument.startsWith("--")) {
    usage("usage: provision.mjs <repo-root> [--check]");
  }
  const options = { root: resolve(rootArgument), check: false };
  for (const flag of flags) {
    if (flag === "--check") options.check = true;
    else usage(`unknown option: ${flag}`);
  }
  try {
    if (!statSync(options.root).isDirectory()) usage(`not a directory: ${options.root}`);
    readdirSync(options.root);
  } catch (error) {
    usage(`cannot read repo: ${options.root}: ${error.message}`);
  }
  return options;
}

function usage(message) {
  process.stderr.write(`provision: ${message}\n`);
  process.exit(2);
}

export function runSetup({ root, home, env = process.env, check = false }) {
  const results = [];
  const push = (id, result) => {
    if (result) results.push({ id, ...result });
  };

  push("config.env", ensureEnvFile(root, { repair: !check }));
  const dotenv = readDotEnv(join(root, ".env"));
  const effective = effectiveEnvironment(env, dotenv.values);

  push("config.ownership", checkOwnership({ home, env: effective, repair: !check }));
  push("config.git", checkGitConfig({ root, home, env: effective, repair: !check }));
  push("config.git-hooks", checkGitHooks({ root, env: effective, repair: !check }));

  const dependencies = check
    ? checkDependencies({ env: effective })
    : installDependencies({ env: effective });
  for (const dependency of dependencies) {
    results.push({ id: dependency.id, status: dependency.status, detail: dependency.detail });
  }

  push("agent.agents", checkAgentsBlock(root, { repair: !check }));
  push("config.mcp", checkMcpConfig(root, effective, { repair: !check }));
  return results;
}

function renderSetup(results) {
  const lines = results.map(
    (result) => `  ${result.status.padEnd(6)} ${result.id.padEnd(20)} ${result.detail}`,
  );
  const counts = { ok: 0, fixed: 0, action: 0 };
  for (const result of results) counts[result.status] += 1;
  lines.push("");
  const actionLabel = counts.action === 1 ? "action" : "actions";
  lines.push(`${counts.ok} ok, ${counts.fixed} fixed, ${counts.action} ${actionLabel}`);
  process.stdout.write(`${lines.join("\n")}\n`);
}

// Environment file ---------------------------------------------------------

export function ensureEnvFile(root, { repair = false } = {}) {
  const envPath = join(root, ".env");
  const examplePath = join(root, ".env.example");
  if (existsSync(envPath)) {
    try {
      if (!statSync(envPath).isFile()) {
        return { status: "action", detail: ".env is not a regular file; remove it" };
      }
      readFileSync(envPath);
      return { status: "ok", detail: ".env present" };
    } catch (error) {
      return { status: "action", detail: `.env is unreadable: ${error.message}` };
    }
  }

  if (!repair) {
    return { status: "action", detail: "missing; run just setup or just doctor to create it" };
  }

  try {
    if (!existsSync(examplePath)) throw new Error(".env.example is missing");
    copyFileSync(examplePath, envPath);
    return { status: "fixed", detail: "created from .env.example" };
  } catch (error) {
    return { status: "action", detail: `cannot create .env: ${error.message}` };
  }
}

export function readDotEnv(path) {
  const values = new Map();
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return { values };
  }
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    let value = match[2];
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    // A copied .env.example holds NAME=${NAME}, which is a placeholder rather
    // than a value. Treat it as unset so the credential check stays honest.
    if (/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(value)) value = "";
    values.set(match[1], value);
  }
  return { values };
}

export function effectiveEnvironment(baseEnv, dotenv) {
  const env = { ...baseEnv };
  for (const [name, value] of dotenv) {
    if (env[name] === undefined) env[name] = value;
  }
  return env;
}

// Software list ------------------------------------------------------------

export function checkDependencies({ env }) {
  return DEPENDENCIES.map((dependency) => {
    const found = findCommand(dependency.command, env);
    if (found) return foundDependency(dependency, found, env);
    const containerMissing = containerDependencyMissing(dependency);
    if (containerMissing) return containerMissing;
    return {
      id: dependency.id,
      status: "action",
      detail: "missing; run just setup to install",
    };
  });
}

export function installDependencies({ env }) {
  return DEPENDENCIES.map((dependency) => {
    const found = findCommand(dependency.command, env);
    if (found) return foundDependency(dependency, found, env);
    const containerMissing = containerDependencyMissing(dependency);
    if (containerMissing) return containerMissing;
    const command = dependency.installer(env);
    const ran = runInstaller(command, env);
    const after = findCommand(dependency.command, env);
    if (ran.ok && after) {
      return { id: dependency.id, status: "fixed", detail: versionOf(after, env) };
    }
    const reason = ran.failure || (after ? "" : " installed binary was not found");
    return {
      id: dependency.id,
      status: "action",
      detail: `installer failed${reason}; run: ${command}`,
    };
  });
}

function foundDependency(dependency, found, env) {
  return { id: dependency.id, status: "ok", detail: versionOf(found, env) };
}

function containerDependencyMissing(dependency) {
  if (dependency.kind !== "container") return null;
  return {
    id: dependency.id,
    status: "action",
    detail: "missing; rebuild the devcontainer (container-owned tool)",
  };
}

function runInstaller(command, env) {
  const result = spawnSync("/bin/bash", ["-o", "pipefail", "-c", command], {
    env,
    encoding: "utf8",
    timeout: 300000,
  });
  if (result.status === 0) return { ok: true, failure: "" };
  const detail = firstLine(result.stderr) || firstLine(result.stdout) || result.error?.message || "";
  const status = typeof result.status === "number" ? `exit ${result.status}` : "aborted";
  return { ok: false, failure: ` (${status}${detail ? `: ${detail}` : ""})` };
}

export function findCommand(name, env) {
  const directories = [];
  if (env.HOME) {
    directories.push(join(env.HOME, ".local", "bin"), join(env.HOME, ".opencode", "bin"));
  }
  directories.push(...(env.PATH ?? "").split(delimiter));

  for (const directory of directories) {
    if (!directory) continue;
    const candidate = join(directory, name);
    try {
      const information = statSync(candidate);
      if (information.isFile() && (information.mode & 0o111) !== 0) return candidate;
    } catch {
      // Try the next directory.
    }
  }
  return null;
}

function versionOf(command, env) {
  const result = spawnSync(command, ["--version"], { env, encoding: "utf8", timeout: 5000 });
  if (result.status !== 0) return "installed";
  return firstLine(result.stdout) || "installed";
}

// Home ownership -----------------------------------------------------------

export function checkOwnership({ home, env, repair = false }) {
  const directories = OWNED_DIRECTORIES.map((relative) => join(home, relative));
  const before = inspectOwnership(home, directories);

  if (before.missing.length === 0 && before.wrong.length === 0) {
    return { status: "ok", detail: "owned by the current user" };
  }

  const missingText = displayList(before.missing, home);
  const wrongText = displayList(before.wrong, home);

  if (!repair) {
    return {
      status: "action",
      detail:
        before.wrong.length > 0
          ? `wrong ownership under ${wrongText}; run just setup or just doctor to fix`
          : `missing ${missingText}; run just setup or just doctor to create`,
    };
  }

  for (const directory of before.missing) {
    if (!ensureDirectory(directory, env)) {
      return { status: "action", detail: `cannot create ${displayPath(directory, home)}` };
    }
  }

  const roots = existingOwnershipRoots(home, directories);
  for (const directory of roots) {
    fixOwnership(directory, env);
  }

  const after = inspectOwnership(home, directories);
  if (after.missing.length === 0 && after.wrong.length === 0) {
    return { status: "fixed", detail: `fixed ownership under ${displayList(roots, home)}` };
  }

  const remaining =
    after.missing.length > 0
      ? `missing ${displayList(after.missing, home)}`
      : `wrong ownership under ${displayList(after.wrong, home)}`;
  return {
    status: "action",
    detail: `could not fix ownership: ${remaining}; run: sudo chown -R "$(id -u):$(id -g)" ~/.local`,
  };
}

function inspectOwnership(home, directories) {
  const missing = directories.filter((directory) => !existsSync(directory));
  const wrong = [];
  const uid = process.getuid?.() ?? 0;
  const gid = process.getgid?.() ?? 0;

  for (const root of existingOwnershipRoots(home, directories)) {
    walk(root, (path) => {
      try {
        const information = lstatSync(path);
        if (information.uid !== uid || information.gid !== gid) wrong.push(path);
      } catch {
        wrong.push(path);
      }
    });
  }
  return { missing, wrong: [...new Set(wrong)] };
}

function walk(directory, visit) {
  visit(directory);
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      visit(path);
      continue;
    }
    visit(path);
    if (entry.isDirectory()) walk(path, visit);
  }
}

function ensureDirectory(directory, env) {
  try {
    mkdirSync(directory, { recursive: true });
    return true;
  } catch {
    const command = process.getuid?.() === 0 ? "mkdir" : "sudo";
    const args = process.getuid?.() === 0 ? ["-p", directory] : ["-n", "mkdir", "-p", directory];
    return spawnSync(command, args, { env, encoding: "utf8", timeout: 10000 }).status === 0;
  }
}

function fixOwnership(directory, env) {
  const uid = process.getuid?.() ?? 0;
  const gid = process.getgid?.() ?? 0;
  const owned = `${uid}:${gid}`;
  const command = uid === 0 ? "chown" : "sudo";
  const args = uid === 0 ? ["-R", owned, directory] : ["-n", "chown", "-R", owned, directory];
  return spawnSync(command, args, { env, encoding: "utf8", timeout: 120000 }).status === 0;
}

function existingOwnershipRoots(home, directories) {
  const local = join(home, ".local");
  if (existsSync(local)) return [local];
  return directories.filter((directory) => existsSync(directory));
}

// Git config include -------------------------------------------------------

export function checkGitConfig({ root, home, env, repair = false }) {
  const source = resolve(root, ".devcontainer", "gitconfig");
  if (!existsSync(source)) {
    return { status: "action", detail: ".devcontainer/gitconfig is missing; restore it from the repo" };
  }

  const git = findCommand("git", env);
  if (!git) return null;

  const isWired = () =>
    gitConfigValues(git, "include.path", env).some(
      (value) => resolveGitPath(value, home) === source,
    );

  if (isWired()) {
    return { status: "ok", detail: "included from ~/.gitconfig" };
  }

  if (!repair) {
    return {
      status: "action",
      detail: "not included from ~/.gitconfig; run just setup or just doctor to wire it",
    };
  }

  const written = spawnSync(git, ["config", "--global", "--add", "include.path", source], {
    env,
    encoding: "utf8",
    timeout: 10000,
  });
  if (written.status !== 0) {
    const reason = firstLine(written.stderr) || "git config failed";
    return { status: "action", detail: `cannot write ~/.gitconfig: ${reason}` };
  }
  if (isWired()) {
    return { status: "fixed", detail: "included .devcontainer/gitconfig from ~/.gitconfig" };
  }
  return { status: "action", detail: "wrote ~/.gitconfig but the include does not resolve; inspect it" };
}

function gitConfigValues(git, key, env) {
  const result = spawnSync(git, ["config", "--global", "--get-all", key], {
    env,
    encoding: "utf8",
    timeout: 10000,
  });
  if (result.status !== 0) return [];
  return (result.stdout ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

function resolveGitPath(value, home) {
  if (value === "~") return home;
  if (value.startsWith("~/")) return resolve(home, value.slice(2));
  return isAbsolute(value) ? resolve(value) : resolve(home, value);
}

// Repo-local git hooks -----------------------------------------------------

export function checkGitHooks({ root, env, repair = false }) {
  const git = findCommand("git", env);
  if (!git) return null;
  const repo = spawnSync(git, ["-C", root, "rev-parse", "--git-dir"], {
    env,
    encoding: "utf8",
    timeout: 10000,
  });
  if (repo.status !== 0) {
    return { status: "ok", detail: "not a git repository; hooks skipped" };
  }
  const hookPath = join(root, ".githooks", "commit-msg");
  if (!existsSync(hookPath)) {
    return { status: "action", detail: ".githooks/commit-msg is missing; restore it from the repository" };
  }
  try {
    if ((statSync(hookPath).mode & 0o111) === 0) {
      return { status: "action", detail: ".githooks/commit-msg is not executable; run: chmod +x .githooks/commit-msg" };
    }
  } catch {
    return { status: "action", detail: ".githooks/commit-msg is unreadable; restore it from the repository" };
  }

  const readPath = () =>
    spawnSync(git, ["-C", root, "config", "--local", "--get", "core.hooksPath"], {
      env,
      encoding: "utf8",
      timeout: 10000,
    });
  const configured = readPath();
  const current = configured.status === 0 ? configured.stdout.trim() : "";
  const expected = ".githooks";
  const resolvedCurrent = current ? (isAbsolute(current) ? resolve(current) : resolve(root, current)) : "";
  const resolvedExpected = resolve(root, expected);
  if (current && resolvedCurrent === resolvedExpected) {
    return { status: "ok", detail: `core.hooksPath=${current}` };
  }
  if (current) {
    return {
      status: "action",
      detail: `core.hooksPath is "${current}"; expected "${expected}"; resolve the conflict manually`,
    };
  }
  const effective = spawnSync(git, ["-C", root, "config", "--get", "core.hooksPath"], {
    env,
    encoding: "utf8",
    timeout: 10000,
  });
  const inherited = effective.status === 0 ? effective.stdout.trim() : "";
  if (inherited) {
    return {
      status: "action",
      detail: `core.hooksPath is "${inherited}" from global/system config; expected "${expected}"; resolve the conflict manually`,
    };
  }

  const hooksDirResult = spawnSync(git, ["-C", root, "rev-parse", "--git-path", "hooks"], {
    env,
    encoding: "utf8",
    timeout: 10000,
  });
  if (hooksDirResult.status === 0) {
    const rawHooksDir = hooksDirResult.stdout.trim();
    const hooksDir = isAbsolute(rawHooksDir) ? rawHooksDir : resolve(root, rawHooksDir);
    if (existsSync(join(hooksDir, "commit-msg"))) {
      return {
        status: "action",
        detail: ".git/hooks/commit-msg already exists; merge it into .githooks/commit-msg before wiring core.hooksPath",
      };
    }
  }

  if (!repair) {
    return { status: "action", detail: `core.hooksPath is not set to ${expected}; run just setup or just doctor to wire it` };
  }
  const written = spawnSync(git, ["-C", root, "config", "--local", "core.hooksPath", expected], {
    env,
    encoding: "utf8",
    timeout: 10000,
  });
  if (written.status !== 0) {
    const reason = firstLine(written.stderr) || "git config failed";
    return { status: "action", detail: `cannot set core.hooksPath: ${reason}` };
  }
  const after = readPath();
  if (after.status === 0 && after.stdout.trim() === expected) {
    return { status: "fixed", detail: `core.hooksPath=${expected}` };
  }
  return { status: "action", detail: `wrote core.hooksPath but it does not read back as ${expected}` };
}

// Managed AGENTS.md block --------------------------------------------------

export function checkAgentsBlock(root, { repair = false } = {}) {
  const path = join(root, "AGENTS.md");
  if (!existsSync(path)) {
    return { status: "action", detail: "AGENTS.md is missing; restore it from the repository" };
  }

  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    return { status: "action", detail: `AGENTS.md is unreadable: ${error.message}` };
  }

  const expected = renderManagedBlock();
  const current = readManagedBlock(text);
  if (current !== null && current.trim() === expected.trim()) {
    return { status: "ok", detail: "managed block matches this container" };
  }

  if (!repair) {
    const reason = current === null ? "managed block markers are missing" : "managed block is stale";
    return { status: "action", detail: `${reason}; run just setup or just doctor to rewrite it` };
  }

  try {
    const repaired = replaceManagedBlock(text, expected);
    if (repaired !== text) writeFileSync(path, repaired);
  } catch (error) {
    return { status: "action", detail: `cannot rewrite AGENTS.md: ${error.message}` };
  }

  const after = readManagedBlock(readFileSync(path, "utf8"));
  if (after !== null && after.trim() === expected.trim()) {
    return {
      status: "fixed",
      detail: `rewrote the managed block (${current === null ? "markers inserted" : "stale content"})`,
    };
  }
  return { status: "action", detail: "wrote AGENTS.md but the managed block still differs; inspect it" };
}

// MCP config ---------------------------------------------------------------

export function checkMcpConfig(root, env, { repair = false } = {}) {
  // Config shape is checked independently of credential values: the credential
  // checks own missing values. Repair passes placeholders for missing documented
  // variables because mcp-sync only needs them to be non-empty and writes env
  // references, never the values themselves.
  let problems;
  try {
    ({ problems } = checkMcp({ root, env, requireCredentials: false }));
  } catch (error) {
    return { status: "action", detail: `cannot repair MCP configs: ${error.message}` };
  }

  if (problems.length === 0) {
    return { status: "ok", detail: "configs match mcp/servers.json" };
  }

  const blocker = problems.find((problem) => !REPAIRABLE_MCP_KINDS.has(problem.kind));
  if (blocker) {
    return { status: "action", detail: `cannot repair MCP configs: ${blocker.message}` };
  }

  if (!repair) {
    return {
      status: "action",
      detail: `${problems[0].message}; run just setup or just doctor to regenerate`,
    };
  }

  const opencodePath = join(root, "opencode.jsonc");
  const before = readIfExists(opencodePath);
  const sync = spawnSync(process.execPath, [join(scriptDirectory, "mcp-sync.mjs"), root], {
    env: mcpSyncEnvironment(root, env),
    encoding: "utf8",
    timeout: 120000,
  });
  if (sync.status !== 0) {
    const reason = firstLine(sync.stderr) || "mcp-sync failed";
    return { status: "action", detail: `mcp-sync failed: ${reason}` };
  }

  try {
    ({ problems } = checkMcp({ root, env, requireCredentials: false }));
  } catch (error) {
    return { status: "action", detail: `cannot verify MCP configs: ${error.message}` };
  }
  if (problems.length > 0) {
    return { status: "action", detail: `MCP configs still differ: ${problems[0].message}` };
  }

  const after = readIfExists(opencodePath);
  const note = before === after ? "" : "; opencode.jsonc changed, review and commit";
  return { status: "fixed", detail: `regenerated MCP configs${note}` };
}

function mcpSyncEnvironment(root, env) {
  const syncEnv = { ...env };
  let servers;
  try {
    servers = loadDefinitions(root);
  } catch {
    return syncEnv;
  }
  for (const definition of Object.values(servers)) {
    if (!isObject(definition)) continue;
    for (const field of ["headers", "environment"]) {
      if (!isObject(definition[field])) continue;
      for (const template of Object.values(definition[field])) {
        if (typeof template !== "string") continue;
        for (const variable of referencedVariables(template)) {
          if (!(syncEnv[variable] ?? "").trim()) syncEnv[variable] = "unset";
        }
      }
    }
  }
  return syncEnv;
}

function readIfExists(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

// Small shared helpers -----------------------------------------------------

function firstLine(text) {
  return (text ?? "").split(/\r?\n/).find((line) => line.trim() !== "")?.trim() ?? "";
}

function displayPath(path, home) {
  return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

function displayList(paths, home) {
  const unique = [...new Set(paths)].map((path) => displayPath(path, home));
  return unique.length > 0 ? unique.join(", ") : "current user";
}
