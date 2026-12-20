// Shared test harness: temporary consumer-shaped workspaces, executable stubs,
// environment setup, and command execution. Tests declare only what differs.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readManagedBlock, renderManagedBlock } from "../scripts/agents-block.mjs";

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function assertManagedBlock(text) {
  assert.equal(readManagedBlock(text)?.trim(), renderManagedBlock().trim());
}

const cleanupPaths = new Set();
let cleanupRegistered = false;

const SCAFFOLD = [
  ".devcontainer",
  ".githooks",
  ".opencode",
  "mcp",
  "scripts",
  ".env.example",
  "commit-policy.jsonc",
  "justfile",
  "opencode.jsonc",
  "AGENTS.md",
];

const REAL_TOOLS = [
  "bash",
  "cat",
  "chmod",
  "cp",
  "dirname",
  "env",
  "false",
  "find",
  "git",
  "grep",
  "head",
  "id",
  "just",
  "ln",
  "ls",
  "mkdir",
  "mv",
  "node",
  "pwd",
  "readlink",
  "rm",
  "sed",
  "sh",
  "sleep",
  "sort",
  "tail",
  "touch",
  "tr",
  "true",
  "uname",
  "wc",
  "xargs",
];

const PRESERVED_ENV = [
  "LANG",
  "LC_ALL",
  "TZ",
  "NODE_V8_COVERAGE",
  "NODE_TEST_CONTEXT",
  "NODE_OPTIONS",
  "NODE_COMPILE_CACHE",
];

function findRealCommand(name) {
  if (name === "node") return process.execPath;
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    if (!directory) continue;
    const candidate = join(directory, name);
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Try the next directory.
    }
  }
  return null;
}

export function createWorkspace({ scaffold = true } = {}) {
  const base = mkdtempSync(join(tmpdir(), "agent-cockpit-test-"));
  const root = join(base, "workspace");
  const home = join(base, "home");
  const bin = join(base, "bin");
  mkdirSync(root, { recursive: true });
  mkdirSync(home, { recursive: true });
  mkdirSync(bin, { recursive: true });

  cleanupPaths.add(base);
  if (!cleanupRegistered) {
    cleanupRegistered = true;
    process.once("exit", () => {
      for (const path of cleanupPaths) rmSync(path, { recursive: true, force: true });
    });
  }
  const cleanup = () => {
    cleanupPaths.delete(base);
    rmSync(base, { recursive: true, force: true });
  };

  if (scaffold) {
    for (const entry of SCAFFOLD) {
      cpSync(join(repoRoot, entry), join(root, entry), { recursive: true });
    }
  }

  for (const name of REAL_TOOLS) {
    const target = findRealCommand(name);
    if (!target) continue;
    try {
      symlinkSync(target, join(bin, name));
    } catch {
      // Already present or unavailable; tests can still stub it.
    }
  }

  const path = (relative) => join(root, relative);

  const workspace = {
    base,
    root,
    home,
    bin,
    cleanup,
    path,
    binPath: (name) => join(bin, name),

    env(overrides = {}) {
      const env = {};
      for (const name of PRESERVED_ENV) {
        if (process.env[name] !== undefined) env[name] = process.env[name];
      }
      env.HOME = home;
      env.PATH = bin;
      for (const [name, value] of Object.entries(overrides)) {
        if (value === undefined) delete env[name];
        else env[name] = value;
      }
      return env;
    },

    read(relative) {
      return readFileSync(path(relative), "utf8");
    },

    write(relative, content, { mode } = {}) {
      const target = path(relative);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
      if (mode !== undefined) chmodSync(target, mode);
      return target;
    },

    append(relative, content) {
      return workspace.write(relative, workspace.read(relative) + content);
    },

    remove(relative) {
      rmSync(path(relative), { recursive: true, force: true });
    },

    exists(relative) {
      return existsSync(path(relative));
    },

    mkdir(relative) {
      mkdirSync(path(relative), { recursive: true });
      return path(relative);
    },

    copyFromRepo(relative, destination = relative) {
      cpSync(join(repoRoot, relative), path(destination), { recursive: true });
    },

    stub(name, content) {
      const target = join(bin, name);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
      chmodSync(target, 0o755);
      return target;
    },

    run(command, args = [], { cwd = root, env = {}, input, timeout = 120000 } = {}) {
      const result = spawnSync(command, args, {
        cwd: resolve(root, cwd),
        env: workspace.env(env),
        encoding: "utf8",
        timeout,
        input,
      });
      const stdout = result.stdout ?? "";
      const stderr = result.stderr ?? "";
      return {
        command,
        args,
        status: result.status,
        signal: result.signal,
        stdout,
        stderr,
        output: `${stdout}${stderr}`,
        ok: result.status === 0,
      };
    },

    runScript(relative, args = [], options = {}) {
      return workspace.run(process.execPath, [join(repoRoot, relative), ...args], options);
    },

    runWorkspaceScript(relative, args = [], options = {}) {
      return workspace.run(process.execPath, [path(relative), ...args], options);
    },

    runAsync(command, args = [], { cwd = root, env = {}, timeout = 120000 } = {}) {
      return new Promise((resolveResult) => {
        const child = spawn(command, args, {
          cwd: resolve(root, cwd),
          env: workspace.env(env),
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        let settled = false;
        let timer = null;
        const finish = (status, signal) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          resolveResult({
            command,
            args,
            status,
            signal,
            stdout,
            stderr,
            output: `${stdout}${stderr}`,
            ok: status === 0,
          });
        };
        if (timeout) {
          timer = setTimeout(() => {
            stderr += `\n[timed out after ${timeout}ms]`;
            child.kill("SIGKILL");
          }, timeout);
        }
        child.stdout.setEncoding("utf8");
        child.stderr.setEncoding("utf8");
        child.stdout.on("data", (chunk) => (stdout += chunk));
        child.stderr.on("data", (chunk) => (stderr += chunk));
        child.on("error", (error) => {
          stderr += String(error);
          finish(null, null);
        });
        child.on("close", (code, signal) => finish(code, signal));
      });
    },
  };

  return workspace;
}
