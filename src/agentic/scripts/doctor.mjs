#!/usr/bin/env node
// Verify this container and repair every safe local defect.
//
// The contract is the running container: container and user-local tools, the
// MCP config, ownership under ~/.local, credential presence, and the managed
// AGENTS.md block. A check ends ok, fixed, or action. Exit 0 when nothing needs
// a human, 1 when an action remains, 2 when the doctor itself cannot run.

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
import { fileURLToPath } from "node:url";
import { checkMcp } from "./mcp-check-lib.mjs";
import {
  isObject,
  loadDefinitions,
  referencedVariables,
  REPAIRABLE_MCP_KINDS,
  resolveHeaders,
} from "./mcp-lib.mjs";
import { readManagedBlock, renderManagedBlock, replaceManagedBlock } from "./agents-block.mjs";

const scriptDirectory = fileURLToPath(new URL(".", import.meta.url));
const DOCTOR_VERSION = "1.0.0";

// The overrides exist for the offline test stub; normally the endpoint is a
// server definition, never a second source of truth in this script.
const LIVE_PROBE_OVERRIDES = { context7: "CONTEXT7_MCP_URL" };

const TOOLS = [
  { id: "node", kind: "container" },
  { id: "just", kind: "container" },
  { id: "git", kind: "container" },
  { id: "gh", kind: "container" },
  { id: "opencode", kind: "user-local" },
  { id: "browse", kind: "user-local" },
];

const OWNED_DIRECTORIES = [
  ".local",
  ".local/bin",
  ".local/state",
  ".local/share/opencode",
  ".local/share/browse",
];

try {
  await main();
} catch (error) {
  process.stderr.write(`doctor: ${error.message}\n`);
  process.exit(2);
}

async function main() {
  const { root, quiet, check: checkOnly, online, debug: diagnostics } = parseArguments(
    process.argv.slice(2),
  );
  const home = process.env.HOME || homedir();
  const baseEnv = { ...process.env, HOME: home };

  // Debug lines carry only check identifiers and states. Details can mention a
  // credential or an error from a tool, so they are never written in this mode.
  const debug = (message) => {
    if (diagnostics) process.stderr.write(`doctor: debug: ${message}\n`);
  };
  debug(`version ${DOCTOR_VERSION}`);
  debug(`root ${root}`);
  debug(`modes check=${checkOnly} quiet=${quiet} online=${online}`);

  const results = [];
  const add = (group, id, status, detail) => {
    results.push({ group, id, status, detail });
    debug(`check ${group}.${id} ${status}`);
  };

  // Tools -----------------------------------------------------------------
  for (const tool of TOOLS) {
    const found = findCommand(tool.id, baseEnv);
    if (found) {
      add("tools", `tool.${tool.id}`, "ok", versionOf(found, baseEnv));
      continue;
    }
    if (tool.kind === "container") {
      add(
        "tools",
        `tool.${tool.id}`,
        "action",
        "missing; rebuild the devcontainer (container-owned tool)",
      );
      continue;
    }
    if (checkOnly) {
      add("tools", `tool.${tool.id}`, "action", "missing; run just doctor to install");
      continue;
    }
    const installed = runInstaller(tool.id, baseEnv);
    const afterInstall = findCommand(tool.id, baseEnv);
    if (installed && afterInstall) {
      add("tools", `tool.${tool.id}`, "fixed", versionOf(afterInstall, baseEnv));
    } else {
      add(
        "tools",
        `tool.${tool.id}`,
        "action",
        `installer failed; run: ${installerCommand(tool.id, baseEnv)}`,
      );
    }
  }

  // Configs ---------------------------------------------------------------
  const envPath = join(root, ".env");
  const examplePath = join(root, ".env.example");
  checkEnvFile({ add, envPath, examplePath, checkOnly });
  const dotenv = readDotEnv(envPath);
  const env = effectiveEnvironment(baseEnv, dotenv.values);

  checkOwnership({ add, home, env, checkOnly });
  checkMcpConfigs({ add, root, home, env, checkOnly });
  checkGitConfig({ add, root, home, env, checkOnly });

  // Credentials -----------------------------------------------------------
  checkContext7({ add, env });
  checkGitHub({ add, env });
  checkAgentsBlock({ add, root, checkOnly });
  checkSkills({ add, root });

  if (online) {
    await checkMcpOnline({ add, env, root });
    checkGitHubOnline({ add, env });
  }

  render(results, { quiet });
  const counts = results.reduce(
    (total, result) => ({ ...total, [result.status]: (total[result.status] ?? 0) + 1 }),
    {},
  );
  debug(`done ${counts.ok ?? 0} ok, ${counts.fixed ?? 0} fixed, ${counts.action ?? 0} action`);

  process.exitCode = results.some((result) => result.status === "action") ? 1 : 0;
}

function parseArguments(args) {
  if (args.includes("--version")) {
    process.stdout.write(`doctor ${DOCTOR_VERSION}\n`);
    process.exit(0);
  }
  const [rootArgument, ...flags] = args;
  if (!rootArgument || rootArgument.startsWith("--")) {
    usage("usage: doctor.mjs <repo-root> [--check] [--quiet] [--online] [--debug] [--version]");
  }
  const options = {
    root: resolve(rootArgument),
    check: false,
    quiet: false,
    online: false,
    debug: false,
  };
  for (const flag of flags) {
    if (flag === "--check") options.check = true;
    else if (flag === "--quiet") options.quiet = true;
    else if (flag === "--online") options.online = true;
    else if (flag === "--debug") options.debug = true;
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
  process.stderr.write(`doctor: ${message}\n`);
  process.exit(2);
}

function checkEnvFile({ add, envPath, examplePath, checkOnly }) {
  if (existsSync(envPath)) {
    try {
      if (!statSync(envPath).isFile()) {
        add("configs", "config.env", "action", ".env is not a regular file; remove it");
        return;
      }
      readFileSync(envPath);
      add("configs", "config.env", "ok", ".env present");
    } catch (error) {
      add("configs", "config.env", "action", `.env is unreadable: ${error.message}`);
    }
    return;
  }

  if (checkOnly) {
    add("configs", "config.env", "action", "missing; run just doctor to create it");
    return;
  }

  try {
    if (!existsSync(examplePath)) throw new Error(".env.example is missing");
    copyFileSync(examplePath, envPath);
    add("configs", "config.env", "fixed", "created from .env.example");
  } catch (error) {
    add("configs", "config.env", "action", `cannot create .env: ${error.message}`);
  }
}

function checkOwnership({ add, home, env, checkOnly }) {
  const directories = OWNED_DIRECTORIES.map((relative) => join(home, relative));
  const before = inspectOwnership(home, directories);

  if (before.missing.length === 0 && before.wrong.length === 0) {
    add("configs", "config.ownership", "ok", "owned by the current user");
    return;
  }

  const missingText = displayList(before.missing, home);
  const wrongText = displayList(before.wrong, home);

  if (checkOnly) {
    add(
      "configs",
      "config.ownership",
      "action",
      before.wrong.length > 0
        ? `wrong ownership under ${wrongText}; run just doctor to fix`
        : `missing ${missingText}; run just doctor to create`,
    );
    return;
  }

  for (const directory of before.missing) {
    if (!ensureDirectory(directory, env)) {
      add("configs", "config.ownership", "action", `cannot create ${displayPath(directory, home)}`);
      return;
    }
  }

  const roots = existingOwnershipRoots(home, directories);
  for (const directory of roots) {
    fixOwnership(directory, env);
  }

  const after = inspectOwnership(home, directories);
  if (after.missing.length === 0 && after.wrong.length === 0) {
    add("configs", "config.ownership", "fixed", `fixed ownership under ${displayList(roots, home)}`);
    return;
  }

  const remaining =
    after.missing.length > 0
      ? `missing ${displayList(after.missing, home)}`
      : `wrong ownership under ${displayList(after.wrong, home)}`;
  add(
    "configs",
    "config.ownership",
    "action",
    `could not fix ownership: ${remaining}; run: sudo chown -R "$(id -u):$(id -g)" ~/.local`,
  );
}

function checkMcpConfigs({ add, root, home, env, checkOnly }) {
  // Config shape is checked independently of credential values: the credential
  // checks own missing values. Repair passes placeholders for missing documented
  // variables because mcp-sync only needs them to be non-empty and writes env
  // references, never the values themselves.
  let problems;
  try {
    ({ problems } = checkMcp({ root, env, requireCredentials: false }));
  } catch (error) {
    add("configs", "config.mcp", "action", `cannot repair MCP configs: ${error.message}`);
    return;
  }

  if (problems.length === 0) {
    add("configs", "config.mcp", "ok", "configs match mcp/servers.json");
    return;
  }

  const blocker = problems.find((problem) => !REPAIRABLE_MCP_KINDS.has(problem.kind));
  if (blocker) {
    add("configs", "config.mcp", "action", `cannot repair MCP configs: ${blocker.message}`);
    return;
  }

  if (checkOnly) {
    add("configs", "config.mcp", "action", `${problems[0].message}; run just doctor to regenerate`);
    return;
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
    add("configs", "config.mcp", "action", `mcp-sync failed: ${reason}`);
    return;
  }

  try {
    ({ problems } = checkMcp({ root, env, requireCredentials: false }));
  } catch (error) {
    add("configs", "config.mcp", "action", `cannot verify MCP configs: ${error.message}`);
    return;
  }
  if (problems.length > 0) {
    add("configs", "config.mcp", "action", `MCP configs still differ: ${problems[0].message}`);
    return;
  }

  const after = readIfExists(opencodePath);
  const note = before === after ? "" : "; opencode.jsonc changed, review and commit";
  add("configs", "config.mcp", "fixed", `regenerated MCP configs${note}`);
}

// mcp-sync requires every referenced variable to be truthy even though it only
// writes {env:NAME} references. Give it placeholders for missing documented
// variables so doctor can repair config shape while the credential checks
// report the missing values separately.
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

function checkGitConfig({ add, root, home, env, checkOnly }) {
  const id = "config.git";
  const source = resolve(root, ".devcontainer", "gitconfig");
  if (!existsSync(source)) {
    add("configs", id, "action", ".devcontainer/gitconfig is missing; restore it from the repo");
    return;
  }

  const git = findCommand("git", env);
  if (!git) return;

  const isWired = () =>
    gitConfigValues(git, "include.path", env).some(
      (value) => resolveGitPath(value, home) === source,
    );

  if (isWired()) {
    add("configs", id, "ok", "included from ~/.gitconfig");
    return;
  }

  if (checkOnly) {
    add("configs", id, "action", "not included from ~/.gitconfig; run just doctor to wire it");
    return;
  }

  const written = spawnSync(git, ["config", "--global", "--add", "include.path", source], {
    env,
    encoding: "utf8",
    timeout: 10000,
  });
  if (written.status !== 0) {
    const reason = firstLine(written.stderr) || "git config failed";
    add("configs", id, "action", `cannot write ~/.gitconfig: ${reason}`);
    return;
  }
  if (isWired()) {
    add("configs", id, "fixed", "included .devcontainer/gitconfig from ~/.gitconfig");
    return;
  }
  add("configs", id, "action", "wrote ~/.gitconfig but the include does not resolve; inspect it");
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

function checkContext7({ add, env }) {
  const value = (env.CONTEXT7_API_KEY ?? "").trim();
  if (value) {
    add("credentials", "credential.context7", "ok", "CONTEXT7_API_KEY present");
    return;
  }
  add(
    "credentials",
    "credential.context7",
    "action",
    "create a key at https://context7.com/dashboard, then add CONTEXT7_API_KEY=<your-key> to .env",
  );
}

function checkGitHub({ add, env }) {
  const gh = findCommand("gh", env);
  if (!gh) return;
  const result = spawnSync(gh, ["auth", "status"], { env, encoding: "utf8", timeout: 10000 });
  if (result.status === 0) {
    add("credentials", "credential.github", "ok", "signed in");
    return;
  }
  add("credentials", "credential.github", "action", "not signed in; run: gh auth login");
}

function checkAgentsBlock({ add, root, checkOnly }) {
  const id = "agent.agents";
  const path = join(root, "AGENTS.md");
  if (!existsSync(path)) {
    add("agent", id, "action", "AGENTS.md is missing; restore it from the repository");
    return;
  }

  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    add("agent", id, "action", `AGENTS.md is unreadable: ${error.message}`);
    return;
  }

  const expected = renderManagedBlock();
  const current = readManagedBlock(text);
  if (current !== null && current.trim() === expected.trim()) {
    add("agent", id, "ok", "managed block matches this container");
    return;
  }

  if (checkOnly) {
    const reason = current === null ? "managed block markers are missing" : "managed block is stale";
    add("agent", id, "action", `${reason}; run just doctor to rewrite it`);
    return;
  }

  try {
    const repaired = replaceManagedBlock(text, expected);
    if (repaired !== text) writeFileSync(path, repaired);
  } catch (error) {
    add("agent", id, "action", `cannot rewrite AGENTS.md: ${error.message}`);
    return;
  }

  const after = readManagedBlock(readFileSync(path, "utf8"));
  if (after !== null && after.trim() === expected.trim()) {
    add("agent", id, "fixed", `rewrote the managed block (${current === null ? "markers inserted" : "stale content"})`);
    return;
  }
  add("agent", id, "action", "wrote AGENTS.md but the managed block still differs; inspect it");
}

function checkSkills({ add, root }) {
  const lockPath = join(root, "skills-lock.json");
  if (!existsSync(lockPath)) {
    const installed = existsSync(join(root, ".agents", "skills"));
    add(
      "skills",
      "skills",
      installed ? "action" : "ok",
      installed
        ? ".agents/skills exists without skills-lock.json; install with just skills add <name>"
        : "no skills installed; run just skills to see what is offered",
    );
    return;
  }
  let lock;
  try {
    lock = JSON.parse(readFileSync(lockPath, "utf8"));
  } catch (error) {
    add("skills", "skills", "action", `skills-lock.json is unreadable: ${error.message}`);
    return;
  }
  const names = Object.keys(lock?.skills ?? {});
  if (names.length === 0) {
    add("skills", "skills", "ok", "no skills declared");
    return;
  }
  const missing = names.filter((name) => !existsSync(join(root, ".agents", "skills", name, "SKILL.md")));
  if (missing.length === 0) {
    add("skills", "skills", "ok", `${names.length}/${names.length} installed`);
    return;
  }
  add("skills", "skills", "action", `missing: ${missing.join(", ")}; run: npx skills update`);
}

async function checkMcpOnline({ add, env, root }) {
  let servers;
  try {
    servers = loadDefinitions(root);
  } catch (error) {
    add(
      "mcp",
      "mcp.servers.live",
      "action",
      `cannot read server definitions: ${error.message}; fix mcp/servers.json`,
    );
    return;
  }

  const targets = Object.entries(servers)
    .filter(([, definition]) => isObject(definition))
    .filter(([, definition]) => definition.transport === "http")
    .filter(([, definition]) => definition.enabled !== false)
    .filter(([, definition]) => definition.auth !== "oauth")
    .sort(([left], [right]) => left.localeCompare(right));

  for (const [id, definition] of targets) {
    await checkServerOnline({ add, env, id, definition });
  }
}

async function checkServerOnline({ add, env, id, definition }) {
  const checkId = `mcp.${id}.live`;
  const headers = isObject(definition.headers) ? definition.headers : {};
  const unresolved = [
    ...new Set(
      Object.values(headers)
        .filter((template) => typeof template === "string")
        .flatMap((template) => referencedVariables(template)),
    ),
  ].filter((variable) => !(env[variable] ?? "").trim());
  // The credential check owns a missing value; probing without it would only
  // duplicate the same manual step.
  if (unresolved.length > 0) return;

  const url = probeUrl(id, definition, env);
  if (!url) {
    add("mcp", checkId, "action", `cannot determine the endpoint; set url for "${id}" in mcp/servers.json`);
    return;
  }

  const resolvedHeaders = resolveHeaders(headers, env);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...resolvedHeaders,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "agent-cockpit-doctor", version: DOCTOR_VERSION },
        },
      }),
      signal: controller.signal,
    });
  } catch (error) {
    add("mcp", checkId, "action", `live probe failed: ${error.message}`);
    return;
  } finally {
    clearTimeout(timeout);
  }

  if (response.status === 401 || response.status === 403) {
    add("mcp", checkId, "action", `live probe failed: HTTP ${response.status}; check the credential`);
    return;
  }
  if (!response.ok) {
    add("mcp", checkId, "action", `live probe failed: HTTP ${response.status}`);
    return;
  }

  let body;
  try {
    body = parseInitializeResult(await response.text());
  } catch {
    add("mcp", checkId, "action", "live probe failed: response is not JSON-RPC");
    return;
  }
  if (body.error) {
    const code = isObject(body.error) ? (body.error.code ?? "unknown") : "unknown";
    add("mcp", checkId, "action", `initialize returned error ${code}`);
    return;
  }
  if (
    body.jsonrpc !== "2.0" ||
    !isObject(body.result) ||
    typeof body.result.protocolVersion !== "string" ||
    !isObject(body.result.serverInfo)
  ) {
    add("mcp", checkId, "action", "live probe failed: invalid initialize result");
    return;
  }
  add("mcp", checkId, "ok", "live probe passed");
}

function parseInitializeResult(text) {
  const trimmed = text.trim();
  // Streamable HTTP may answer as SSE, with `event: message` before the data
  // line, so the payload is not always the first line.
  const dataLine = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.startsWith("data:"));
  const data = dataLine ? dataLine.slice(5).trim() : trimmed;
  const body = JSON.parse(data ?? "");
  if (!isObject(body)) throw new Error("not a JSON-RPC object");
  return body;
}

function probeUrl(id, definition, env) {
  if (typeof definition.url !== "string" || definition.url === "") return null;
  const override = LIVE_PROBE_OVERRIDES[id];
  return (override ? (env[override] ?? "").trim() : "") || definition.url;
}

function checkGitHubOnline({ add, env }) {
  const gh = findCommand("gh", env);
  if (!gh) return;
  const result = spawnSync(gh, ["api", "user"], { env, encoding: "utf8", timeout: 10000 });
  if (result.status === 0) {
    add("credentials", "credential.github.live", "ok", "live probe passed");
    return;
  }
  add("credentials", "credential.github.live", "action", "live probe failed; run: gh auth login");
}

function findCommand(name, env) {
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

// OpenCode installs user-locally from its own script. OPENCODE_VERSION pins the
// install; unset tracks the latest release, which is the default policy.
// Browse installs into ~/.local/bin; the project config owns its MCP entry, so
// setup leaves agent configs alone. The container has no browser or terminal,
// so setup never opens or waits for pairing.
function installerCommand(id, env) {
  if (id === "browse") {
    return "curl -fsSL https://opencode.ai/browse/install | bash -s -- --agent none --no-open --no-wait --no-modify-path";
  }
  if (id !== "opencode") return null;
  const version = (env.OPENCODE_VERSION ?? "").trim();
  return version
    ? `curl -fsSL https://opencode.ai/v2/install | bash -s -- --version ${version}`
    : "curl -fsSL https://opencode.ai/v2/install | bash";
}

function runInstaller(tool, env) {
  const command = installerCommand(tool, env);
  if (!command) return false;
  const result = spawnSync("/bin/bash", ["-c", command], {
    env,
    encoding: "utf8",
    timeout: 120000,
  });
  return result.status === 0;
}

function inspectOwnership(home, directories) {
  const missing = directories.filter((directory) => !existsSync(directory));
  const wrong = [];
  const uid = process.getuid?.() ?? 0;
  const gid = process.getgid?.() ?? 0;

  const local = join(home, ".local");
  const roots = existsSync(local) ? [local] : directories.filter((directory) => existsSync(directory));
  for (const root of roots) {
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

function readDotEnv(path) {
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

function effectiveEnvironment(baseEnv, dotenv) {
  const env = { ...baseEnv };
  for (const [name, value] of dotenv) {
    if (env[name] === undefined) env[name] = value;
  }
  return env;
}

function readIfExists(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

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

function render(results, { quiet }) {
  const lines = [];
  const groups = ["tools", "configs", "mcp", "credentials", "agent", "skills"];
  const counts = { ok: 0, fixed: 0, action: 0 };
  for (const result of results) counts[result.status] += 1;

  if (quiet) {
    for (const result of results) {
      if (result.status !== "ok") lines.push(formatResult(result));
    }
  } else {
    for (const group of groups) {
      const groupResults = results.filter((result) => result.group === group);
      if (groupResults.length === 0) continue;
      if (lines.length > 0) lines.push("");
      lines.push(group);
      for (const result of groupResults) lines.push(formatResult(result));
    }
  }

  if (lines.length > 0) lines.push("");
  const actionLabel = counts.action === 1 ? "action" : "actions";
  lines.push(`${counts.ok} ok, ${counts.fixed} fixed, ${counts.action} ${actionLabel}`);

  const firstAction = results.find((result) => result.status === "action");
  if (!quiet && firstAction) lines.push(`Next: ${firstAction.detail}`);

  process.stdout.write(`${lines.join("\n")}\n`);
}

function formatResult(result) {
  return `  ${result.status.padEnd(6)} ${result.id.padEnd(20)} ${result.detail}`;
}
