#!/usr/bin/env node
// Verify this container and repair every safe local defect.
//
// The contract is the running container: container and user-local tools, the
// MCP config, ownership under ~/.local, credential presence, and the managed
// AGENTS.md block. A check ends ok, fixed, or action. Exit 0 when nothing needs
// a human, 1 when an action remains, 2 when the doctor itself cannot run.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  checkAgentsBlock,
  checkDependencies,
  checkGitConfig,
  checkGitHooks,
  checkMcpConfig,
  checkOwnership,
  effectiveEnvironment,
  ensureEnvFile,
  findCommand,
  installDependencies,
  readDotEnv,
  SKILLS_CLI_VERSION,
} from "./provision.mjs";
import { isObject, loadDefinitions, referencedVariables, resolveHeaders } from "./mcp-lib.mjs";
import { readManagedBlock } from "./agents-block.mjs";

const DOCTOR_VERSION = "1.0.0";
const UPSTREAM_REPO = "Th3Un1q3/agent-cockpit";
const MAINTAINER_TREES = ["scripts/", ".devcontainer/", "tests/"];
const MAINTAINER_FILES = ["mcp/servers.json", "justfile", "AGENTS.md"];

// The overrides exist for the offline test stub; normally the endpoint is a
// server definition, never a second source of truth in this script.
const LIVE_PROBE_OVERRIDES = { context7: "CONTEXT7_MCP_URL" };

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

  // Environment, software and configs -------------------------------------
  const envFile = ensureEnvFile(root, { repair: !checkOnly });
  add("configs", "config.env", envFile.status, envFile.detail);
  const dotenv = readDotEnv(join(root, ".env"));
  const env = effectiveEnvironment(baseEnv, dotenv.values);

  const dependencies = checkOnly ? checkDependencies({ env }) : installDependencies({ env });
  for (const dependency of dependencies) {
    add("tools", dependency.id, dependency.status, dependency.detail);
  }

  const ownership = checkOwnership({ home, env, repair: !checkOnly });
  add("configs", "config.ownership", ownership.status, ownership.detail);
  const mcp = checkMcpConfig(root, env, { repair: !checkOnly });
  add("configs", "config.mcp", mcp.status, mcp.detail);
  const git = checkGitConfig({ root, home, env, repair: !checkOnly });
  if (git) add("configs", "config.git", git.status, git.detail);
  const hooks = checkGitHooks({ root, env, repair: !checkOnly });
  if (hooks) add("configs", "config.git-hooks", hooks.status, hooks.detail);

  // Credentials -----------------------------------------------------------
  checkContext7({ add, env });
  checkGitHub({ add, env });
  const agents = checkAgentsBlock(root, { repair: !checkOnly });
  add("agent", "agent.agents", agents.status, agents.detail);
  checkSkills({ add, root });

  if (online) {
    await checkMcpOnline({ add, env, root });
    checkGitHubOnline({ add, env });
    await checkUpstreamDrift({ add, root, env });
  }

  render(results, { quiet });
  const counts = results.reduce(
    (total, result) => ({ ...total, [result.status]: (total[result.status] ?? 0) + 1 }),
    {},
  );
  const noticeText = counts.notice ? `, ${counts.notice} ${counts.notice === 1 ? "notice" : "notices"}` : "";
  debug(`done ${counts.ok ?? 0} ok, ${counts.fixed ?? 0} fixed, ${counts.action ?? 0} action${noticeText}`);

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
  add(
    "skills",
    "skills",
    "action",
    `missing: ${missing.join(", ")}; run: npx -y skills@${SKILLS_CLI_VERSION} update`,
  );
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

// Upstream drift ----------------------------------------------------------
// Copied template files are frozen at birth. When online, compare the
// maintainer-owned files against the latest release tag's payload and emit a
// read-only, non-failing notice naming differences. Consumer-owned paths are
// deliberately absent from the ownership map and never reported.

async function checkUpstreamDrift({ add, root, env }) {
  const id = "upstream.drift";
  let upstream;
  try {
    upstream = await fetchUpstreamPayload(env);
  } catch {
    add("upstream", id, "ok", "skipped (offline or unavailable)");
    return;
  }

  const changed = [];
  const missing = [];
  const extra = [];
  for (const directory of MAINTAINER_TREES) {
    compareDirectory(root, directory, upstream.files, changed, missing, extra);
  }
  compareFile(root, "mcp/servers.json", upstream.files, changed, missing);
  compareAgentsBlock(root, upstream.files, changed, missing);
  compareJustfileRecipes(root, upstream.files, changed, missing);

  if (changed.length === 0 && missing.length === 0 && extra.length === 0) {
    add("upstream", id, "ok", `matches latest release ${upstream.tag}`);
    return;
  }
  const parts = [];
  if (changed.length > 0) parts.push(`changed: ${changed.join(", ")}`);
  if (missing.length > 0) parts.push(`missing: ${missing.join(", ")}`);
  if (extra.length > 0) parts.push(`extra: ${extra.join(", ")}`);
  add(
    "upstream",
    id,
    "notice",
    `latest release ${upstream.tag} differs (${parts.join("; ")}); merge changes manually — templates apply overwrites files`,
  );
}

function isMaintainerOwned(path) {
  return (
    MAINTAINER_TREES.some((directory) => path.startsWith(directory)) ||
    MAINTAINER_FILES.includes(path)
  );
}

async function fetchUpstreamPayload(env) {
  const apiBase = ((env.DOCTOR_UPSTREAM_API_URL ?? "").trim() || "https://api.github.com").replace(
    /\/+$/u,
    "",
  );
  const rawBase = (
    (env.DOCTOR_UPSTREAM_RAW_URL ?? "").trim() || "https://raw.githubusercontent.com"
  ).replace(/\/+$/u, "");

  const release = await (
    await fetchUpstream(`${apiBase}/repos/${UPSTREAM_REPO}/releases/latest`)
  ).json();
  const tag = typeof release?.tag_name === "string" ? release.tag_name.trim() : "";
  if (!tag) throw new Error("upstream release has no tag");

  const tree = await (
    await fetchUpstream(
      `${apiBase}/repos/${UPSTREAM_REPO}/git/trees/${encodeURIComponent(tag)}?recursive=1`,
    )
  ).json();
  if (!Array.isArray(tree?.tree)) throw new Error("upstream tree is unreadable");
  const paths = tree.tree
    .filter((entry) => entry?.type === "blob" && typeof entry.path === "string")
    .map((entry) => entry.path)
    .filter((path) => path.startsWith("src/agentic/"))
    .map((path) => path.slice("src/agentic/".length))
    .filter((path) => isMaintainerOwned(path));
  if (paths.length === 0) throw new Error("upstream payload is empty");

  const entries = await Promise.all(
    paths.map(async (path) => {
      const encoded = path.split("/").map(encodeURIComponent).join("/");
      const response = await fetchUpstream(
        `${rawBase}/${UPSTREAM_REPO}/${encodeURIComponent(tag)}/src/agentic/${encoded}`,
      );
      return [path, Buffer.from(await response.arrayBuffer())];
    }),
  );
  return { tag, files: new Map(entries) };
}

async function fetchUpstream(url) {
  const response = await fetch(url, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "agent-cockpit-doctor" },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}

function compareDirectory(root, directory, upstreamFiles, changed, missing, extra) {
  const remotePaths = [...upstreamFiles.keys()]
    .filter((path) => path.startsWith(directory))
    .sort();
  const localPaths = listTreeFiles(root, directory);
  const localSet = new Set(localPaths);
  const remoteSet = new Set(remotePaths);
  for (const path of remotePaths) {
    if (!localSet.has(path)) {
      missing.push(path);
      continue;
    }
    try {
      if (!readFileSync(join(root, path)).equals(upstreamFiles.get(path))) changed.push(path);
    } catch {
      changed.push(path);
    }
  }
  for (const path of localPaths) {
    if (!remoteSet.has(path)) extra.push(path);
  }
}

function listTreeFiles(root, directory) {
  const base = join(root, directory);
  const files = [];
  const visit = (current, prefix) => {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) visit(fullPath, relative);
      else files.push(`${directory}${relative}`);
    }
  };
  try {
    if (!statSync(base).isDirectory()) return [];
  } catch {
    return [];
  }
  visit(base, "");
  return files.sort();
}

function compareFile(root, relativePath, upstreamFiles, changed, missing) {
  const remote = upstreamFiles.get(relativePath);
  if (!remote) return;
  const localPath = join(root, relativePath);
  if (!existsSync(localPath)) {
    missing.push(relativePath);
    return;
  }
  try {
    if (!readFileSync(localPath).equals(remote)) changed.push(relativePath);
  } catch {
    changed.push(relativePath);
  }
}

function compareAgentsBlock(root, upstreamFiles, changed, missing) {
  const remoteText = upstreamFiles.get("AGENTS.md")?.toString("utf8");
  if (remoteText === undefined) return;
  const remoteBlock = readManagedBlock(remoteText);
  if (remoteBlock === null) return;
  const localPath = join(root, "AGENTS.md");
  if (!existsSync(localPath)) {
    missing.push("AGENTS.md");
    return;
  }
  try {
    const localBlock = readManagedBlock(readFileSync(localPath, "utf8"));
    if (localBlock === null || localBlock.trim() !== remoteBlock.trim()) {
      changed.push("AGENTS.md (managed block)");
    }
  } catch {
    changed.push("AGENTS.md (managed block)");
  }
}

// Compare only the harness recipes from the upstream justfile. Recipes a
// consumer adds or edits under other names are consumer-owned.
function compareJustfileRecipes(root, upstreamFiles, changed, missing) {
  const remoteText = upstreamFiles.get("justfile")?.toString("utf8");
  if (remoteText === undefined) return;
  const remoteRecipes = parseJustfileRecipes(remoteText);
  if (remoteRecipes.size === 0) return;
  const localPath = join(root, "justfile");
  if (!existsSync(localPath)) {
    missing.push("justfile");
    return;
  }
  let localRecipes;
  try {
    localRecipes = parseJustfileRecipes(readFileSync(localPath, "utf8"));
  } catch {
    changed.push("justfile");
    return;
  }
  const drifted = [];
  for (const [name, block] of remoteRecipes) {
    if (!localRecipes.has(name)) drifted.push(`missing recipe ${name}`);
    else if (localRecipes.get(name).trim() !== block.trim()) drifted.push(`recipe ${name}`);
  }
  if (drifted.length > 0) changed.push(`justfile (${drifted.join(", ")})`);
}

function parseJustfileRecipes(text) {
  const recipes = new Map();
  let current = null;
  const flush = () => {
    if (!current) return;
    recipes.set(current.name, current.lines.join("\n").trimEnd());
    current = null;
  };
  for (const line of text.replace(/\r\n/gu, "\n").split("\n")) {
    const header = /^([A-Za-z_][A-Za-z0-9_-]*)\b[^:]*:(?!=)/u.exec(line);
    if (header) {
      flush();
      current = { name: header[1], lines: [line] };
      continue;
    }
    if (!current) continue;
    if (line.startsWith(" ") || line.startsWith("\t")) {
      current.lines.push(line);
      continue;
    }
    flush();
  }
  flush();
  return recipes;
}

function render(results, { quiet }) {
  const lines = [];
  const groups = ["tools", "configs", "mcp", "credentials", "agent", "upstream", "skills"];
  const counts = { ok: 0, fixed: 0, action: 0, notice: 0 };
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
  const noticeLabel = counts.notice === 1 ? "notice" : "notices";
  const noticeText = counts.notice > 0 ? `, ${counts.notice} ${noticeLabel}` : "";
  lines.push(`${counts.ok} ok, ${counts.fixed} fixed, ${counts.action} ${actionLabel}${noticeText}`);

  const firstAction = results.find((result) => result.status === "action");
  if (!quiet && firstAction) lines.push(`Next: ${firstAction.detail}`);

  process.stdout.write(`${lines.join("\n")}\n`);
}

function formatResult(result) {
  return `  ${result.status.padEnd(6)} ${result.id.padEnd(20)} ${result.detail}`;
}
