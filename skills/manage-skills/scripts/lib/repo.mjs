import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmdirSync, rmSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ManageError, usage } from "./errors.mjs";

export function skillDirOf(importMetaUrl) {
  return dirname(dirname(fileURLToPath(importMetaUrl)));
}

export function takeRootFlag(argv) {
  const rest = [];
  let rootArg;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--root") {
      if (!argv[i + 1]) usage("--root requires a path");
      rootArg = argv[++i];
    } else if (arg.startsWith("--root=")) {
      rootArg = arg.slice("--root=".length);
    } else {
      rest.push(arg);
    }
  }
  return { rootArg, rest };
}

export function resolveRoot(rootArg) {
  if (rootArg) return resolve(rootArg);
  const result = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" });
  if (result.status !== 0) {
    usage("not inside a Git repository; run from a repository or pass --root <path>");
  }
  return result.stdout.trim();
}

export function runGit(root, args, { check = true } = {}) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  if (check && result.status !== 0) {
    const detail = (result.stderr || result.stdout || "").trim().split(/\r?\n/).filter(Boolean).pop() || "git failed";
    throw new Error(detail);
  }
  return result;
}

// Managed-path arguments for `git status`, relative to the root. Empty output
// means those paths match HEAD exactly.
export function dirtyPaths(root, relPaths) {
  if (relPaths.length === 0) return [];
  const result = runGit(root, ["status", "--porcelain", "--", ...relPaths], { check: false });
  if (result.status !== 0) {
    throw new Error(`cannot read git status: ${(result.stderr || "").trim()}`);
  }
  return result.stdout.split(/\r?\n/).filter(Boolean);
}

// Paths named by one `git status --porcelain` line. Renames and copies name
// both the original and destination path; callers must check both.
export function porcelainLinePaths(line) {
  const text = line.slice(3);
  const arrow = text.indexOf(" -> ");
  return arrow === -1 ? [text] : [text.slice(0, arrow), text.slice(arrow + 4)];
}

export function isTrackedInHead(root, relPath) {
  const listed = runGit(root, ["ls-files", "--", relPath], { check: false });
  if (listed.status === 0 && listed.stdout.trim()) return true;
  const shown = runGit(root, ["cat-file", "-e", `HEAD:${relPath}`], { check: false });
  return shown.status === 0;
}

export function rollbackToHead(root, relPaths, removePaths = []) {
  for (const rel of removePaths) {
    rmSync(resolve(root, rel), { recursive: true, force: true });
  }
  const tracked = relPaths.filter((rel) => isTrackedInHead(root, rel));
  if (tracked.length > 0) {
    runGit(root, ["restore", "--source=HEAD", "--staged", "--worktree", "--", ...tracked], { check: false });
  }
}

export function assertCleanManaged(root, relPaths, context) {
  const dirty = dirtyPaths(root, relPaths);
  if (dirty.length > 0) {
    throw new ManageError(`${context}: managed paths are dirty; commit or stash them first:\n${dirty.join("\n")}`);
  }
}

function untrackedFiles(root, relPaths) {
  if (relPaths.length === 0) return [];
  const result = runGit(root, ["ls-files", "--others", "-z", "--", ...relPaths], { check: false });
  if (result.status !== 0) {
    throw new Error(`cannot read untracked files: ${(result.stderr || result.stdout || "").trim()}`);
  }
  return result.stdout.split("\0").filter(Boolean);
}

export function removeEmptyDir(dir) {
  try {
    rmdirSync(dir);
    return true;
  } catch {
    return false;
  }
}

function pruneEmptyParents(root, absPath) {
  const rootAbs = resolve(root);
  let dir = dirname(absPath);
  while (dir !== rootAbs && dir.startsWith(`${rootAbs}${sep}`)) {
    if (!removeEmptyDir(dir)) break;
    dir = dirname(dir);
  }
}

export function rollbackNewPaths(root, relPaths, removePaths = []) {
  const untracked = untrackedFiles(root, relPaths).map((rel) => resolve(root, rel));
  rollbackToHead(root, relPaths, removePaths.filter((rel) => !isTrackedInHead(root, rel)));
  for (const abs of untracked) {
    rmSync(abs, { force: true });
    pruneEmptyParents(root, abs);
  }
}

export function managedPathsFor(loaded) {
  return [".agents/skills", "skills-lock.json", loaded.policy.patchDir];
}

// Scratch space lives under the project's .tmp/ (gitignored by the template),
// never in the OS temp directory.
export function makeScratchDir(root, prefix) {
  const base = join(root, ".tmp");
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, prefix));
}
