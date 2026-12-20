#!/usr/bin/env node
// Initialize or verify Conventional Commit guardrails in a repository:
// commit-policy.jsonc, scripts/commit-check.mjs, .githooks/commit-msg, a
// commit-check just recipe when a justfile exists, and repo-local core.hooksPath.

import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPolicy } from "./commit-check.mjs";

const skillDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// These assets mirror the root template files; tests/conventional-commit.test.mjs enforces parity.
const ASSETS = {
  policy: join(skillDir, "policy.default.jsonc"),
  checker: join(skillDir, "scripts", "commit-check.mjs"),
  jsonc: join(skillDir, "scripts", "jsonc.mjs"),
  hookJust: join(skillDir, "hooks", "commit-msg"),
  hookDirect: join(skillDir, "hooks", "commit-msg-direct"),
};
const USAGE = "usage: init.mjs [--check] [--root <path>]\n";
const JUST_RECIPE = '# Validate commit messages against commit-policy.jsonc.\ncommit-check *args:\n    @node "{{justfile_directory()}}/scripts/commit-check.mjs" "$@"\n';

class InitError extends Error {
  constructor(message, exitCode = 2) {
    super(message);
    this.exitCode = exitCode;
  }
}

function git(root, args) {
  return spawnSync("git", ["-C", root, ...args], { encoding: "utf8", timeout: 20_000 });
}

function resolveRoot(rootArg) {
  if (rootArg) return resolve(rootArg);
  const result = git(process.cwd(), ["rev-parse", "--show-toplevel"]);
  if (result.status !== 0 || !result.stdout.trim()) {
    throw new InitError("not inside a Git repository; run from a repo or pass --root <path>");
  }
  return result.stdout.trim();
}

function parseArguments(argv) {
  let rootArg;
  let check = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      process.stdout.write(USAGE);
      process.exit(0);
    } else if (arg === "--check") {
      check = true;
    } else if (arg === "--root") {
      rootArg = argv[++index];
      if (!rootArg) throw new InitError("--root requires a path");
    } else if (arg.startsWith("--root=")) {
      rootArg = arg.slice("--root=".length);
    } else {
      throw new InitError(`unknown flag: ${arg}`);
    }
  }
  return { rootArg, check };
}

function ensurePolicy(root, check) {
  const target = join(root, "commit-policy.jsonc");
  if (!existsSync(target)) {
    if (check) return { id: "commit-policy.jsonc", status: "action", detail: "missing; run init without --check" };
    copyFileSync(ASSETS.policy, target);
    try {
      loadPolicy(root);
    } catch (error) {
      return { id: "commit-policy.jsonc", status: "action", detail: error.message };
    }
    return { id: "commit-policy.jsonc", status: "fixed", detail: "created from shipped default" };
  }
  try {
    loadPolicy(root);
    return { id: "commit-policy.jsonc", status: "ok", detail: "valid" };
  } catch (error) {
    return { id: "commit-policy.jsonc", status: "action", detail: error.message };
  }
}

function ensureScript(root, relative, asset, check) {
  const target = join(root, relative);
  if (!existsSync(target)) {
    if (check) return { id: relative, status: "action", detail: "missing; run init without --check" };
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(asset, target);
    chmodSync(target, 0o755);
    return { id: relative, status: "fixed", detail: "created" };
  }
  try {
    const current = readFileSync(target, "utf8");
    const syntax = spawnSync(process.execPath, ["--check", target], { encoding: "utf8", timeout: 20_000 });
    if (syntax.status !== 0) {
      return { id: relative, status: "action", detail: "existing script has a syntax error; fix it manually" };
    }
    if (current !== readFileSync(asset, "utf8")) {
      return { id: relative, status: "action", detail: "existing script differs from the shipped version; merge it manually (never overwritten)" };
    }
    return { id: relative, status: "ok", detail: "present" };
  } catch (error) {
    return { id: relative, status: "action", detail: `unreadable: ${error.message}` };
  }
}

function ensureHook(root, useJust, check) {
  const target = join(root, ".githooks", "commit-msg");
  const expected = readFileSync(useJust ? ASSETS.hookJust : ASSETS.hookDirect, "utf8");
  const id = ".githooks/commit-msg";
  if (!existsSync(target)) {
    if (check) return { id, status: "action", detail: "missing; run init without --check" };
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, expected);
    chmodSync(target, 0o755);
    return { id, status: "fixed", detail: useJust ? "created (just delegation)" : "created (direct checker delegation)" };
  }
  let current;
  try {
    current = readFileSync(target, "utf8");
  } catch (error) {
    return { id, status: "action", detail: `unreadable: ${error.message}` };
  }
  if (current !== expected) {
    return { id, status: "action", detail: "existing hook differs; merge it manually (never overwritten)" };
  }
  try {
    if ((statSync(target).mode & 0o111) === 0) {
      if (check) return { id, status: "action", detail: "not executable; run chmod +x .githooks/commit-msg" };
      chmodSync(target, 0o755);
      return { id, status: "fixed", detail: "made executable" };
    }
  } catch {
    return { id, status: "action", detail: "unreadable; restore it manually" };
  }
  return { id, status: "ok", detail: "present" };
}

function ensureRecipe(root, check) {
  const justfile = join(root, "justfile");
  if (!existsSync(justfile)) return null;
  let text;
  try {
    text = readFileSync(justfile, "utf8");
  } catch (error) {
    return { id: "justfile commit-check recipe", status: "action", detail: `unreadable: ${error.message}` };
  }
  if (/^commit-check(?:\s[^\n]*)?:/m.test(text) && /^set positional-arguments\b/m.test(text)) {
    return { id: "justfile commit-check recipe", status: "ok", detail: "present" };
  }
  if (check) {
    return { id: "justfile commit-check recipe", status: "action", detail: "missing; run init without --check" };
  }
  let next = text;
  if (!/^set positional-arguments\b/m.test(next)) {
    if (next !== "" && !next.endsWith("\n")) next += "\n";
    next += "set positional-arguments\n";
  }
  if (next !== "" && !next.endsWith("\n")) next += "\n";
  if (next !== "" && !next.endsWith("\n\n")) next += "\n";
  if (!/^commit-check(?:\s[^\n]*)?:/m.test(next)) next += JUST_RECIPE;
  writeFileSync(justfile, next);
  return { id: "justfile commit-check recipe", status: "fixed", detail: "appended" };
}

function ensureHooksPath(root, check) {
  const id = "core.hooksPath";
  const repo = git(root, ["rev-parse", "--git-dir"]);
  if (repo.status !== 0) return { id, status: "action", detail: "not a Git repository; cannot configure hooks" };
  const configured = git(root, ["config", "--local", "--get", "core.hooksPath"]);
  const current = configured.status === 0 ? configured.stdout.trim() : "";
  const expected = ".githooks";
  const resolvedCurrent = current ? (isAbsolute(current) ? resolve(current) : resolve(root, current)) : "";
  if (current && resolvedCurrent === resolve(root, expected)) {
    return { id, status: "ok", detail: `core.hooksPath=${current}` };
  }
  if (current) {
    return { id, status: "action", detail: `core.hooksPath is "${current}"; expected "${expected}"; resolve the conflict manually` };
  }
  const effective = git(root, ["config", "--get", "core.hooksPath"]);
  const inherited = effective.status === 0 ? effective.stdout.trim() : "";
  if (inherited) {
    return { id, status: "action", detail: `core.hooksPath is "${inherited}" from global/system config; expected "${expected}"; resolve the conflict manually` };
  }
  const hooksDirResult = git(root, ["rev-parse", "--git-path", "hooks"]);
  if (hooksDirResult.status === 0) {
    const raw = hooksDirResult.stdout.trim();
    const hooksDir = isAbsolute(raw) ? raw : resolve(root, raw);
    if (existsSync(join(hooksDir, "commit-msg"))) {
      return { id, status: "action", detail: ".git/hooks/commit-msg already exists; merge it into .githooks/commit-msg before wiring" };
    }
  }
  if (check) return { id, status: "action", detail: `core.hooksPath is not set to ${expected}; run init without --check` };
  const written = git(root, ["config", "--local", "core.hooksPath", expected]);
  if (written.status !== 0) {
    const reason = (written.stderr || written.stdout || "").trim().split(/\r?\n/).filter(Boolean).pop() || "git config failed";
    return { id, status: "action", detail: `cannot set core.hooksPath: ${reason}` };
  }
  const after = git(root, ["config", "--local", "--get", "core.hooksPath"]);
  if (after.status === 0 && after.stdout.trim() === expected) {
    return { id, status: "fixed", detail: `core.hooksPath=${expected}` };
  }
  return { id, status: "action", detail: `wrote core.hooksPath but it does not read back as ${expected}` };
}

function main() {
  const { rootArg, check } = parseArguments(process.argv.slice(2));
  const root = resolveRoot(rootArg);
  const useJust = existsSync(join(root, "justfile"));
  const results = [
    ensurePolicy(root, check),
    ensureScript(root, "scripts/commit-check.mjs", ASSETS.checker, check),
    ensureScript(root, "scripts/jsonc.mjs", ASSETS.jsonc, check),
    ensureHook(root, useJust, check),
    ...(useJust ? [ensureRecipe(root, check)] : []),
    ensureHooksPath(root, check),
  ].filter(Boolean);
  for (const result of results) {
    process.stdout.write(`${result.status.padEnd(6)} ${result.id}  ${result.detail}\n`);
  }
  const actions = results.filter((result) => result.status === "action").length;
  if (actions > 0) process.exitCode = 1;
  if (check) process.stdout.write(`conventional-commit check: ${actions === 0 ? "ok" : `${actions} action${actions === 1 ? "" : "s"} needed`}\n`);
  else process.stdout.write(`conventional-commit init: ${actions === 0 ? "ok" : `${actions} action${actions === 1 ? "" : "s"} needed`}\n`);
}

try {
  main();
} catch (error) {
  process.stderr.write(`conventional-commit: ${error.message}\n`);
  process.exit(error instanceof InitError ? error.exitCode : 2);
}
