#!/usr/bin/env node
// Remove worktrees whose work has already landed on the trunk.
//
// A linked worktree is stale when its branch is an ancestor of the trunk, its
// tree is clean, no merge, rebase, cherry-pick or bisect is in progress, and its
// last commit is older than --idle-days. Anything ambiguous is kept and named,
// so a human can decide. The main worktree is never a candidate.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const IN_PROGRESS = [
  "rebase-merge",
  "rebase-apply",
  "MERGE_HEAD",
  "CHERRY_PICK_HEAD",
  "REVERT_HEAD",
  "BISECT_LOG",
];

try {
  main();
} catch (error) {
  process.stderr.write(`worktree-prune: ${error.message}\n`);
  process.exit(2);
}

function main() {
  const { root, trunk, idleDays, dryRun } = parseArguments(process.argv.slice(2));

  const commit = run(["rev-parse", "--verify", "--quiet", `${trunk}^{commit}`], root);
  if (commit.status !== 0) throw new Error(`trunk ${trunk} does not exist in ${root}`);

  // Drop administrative entries for directories that are already gone.
  run(["worktree", "prune"], root);

  const { mainWorktree, linked } = listWorktrees(root);
  const cutoff = Date.now() - idleDays * 24 * 60 * 60 * 1000;
  const removed = [];
  const kept = [];

  for (const worktree of linked) {
    const reason = keepReason(worktree, { root, trunk, cutoff });
    if (reason) {
      kept.push({ worktree, reason });
      continue;
    }
    if (dryRun) {
      removed.push({ worktree, dryRun: true });
      continue;
    }
    const removal = run(["worktree", "remove", worktree.path], root);
    if (removal.status !== 0) {
      kept.push({ worktree, reason: `cannot remove: ${firstLine(removal.stderr)}` });
      continue;
    }
    // Safe delete: the branch is an ancestor of the trunk, so nothing is lost.
    const deletion = run(["branch", "-d", worktree.branch], root);
    if (deletion.status !== 0) {
      kept.push({
        worktree,
        reason: `worktree removed, branch kept: ${firstLine(deletion.stderr)}`,
      });
      continue;
    }
    removed.push({ worktree });
  }

  report({ mainWorktree, removed, kept, dryRun });
}

function parseArguments(args) {
  const options = { root: null, trunk: "main", idleDays: 7, dryRun: false };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--dry-run") options.dryRun = true;
    else if (argument === "--trunk") options.trunk = args[(index += 1)] ?? usage("--trunk needs a name");
    else if (argument === "--idle-days") {
      const value = Number(args[(index += 1)]);
      if (!Number.isInteger(value) || value < 0) usage("--idle-days needs a whole number");
      options.idleDays = value;
    } else if (argument.startsWith("--")) usage(`unknown option: ${argument}`);
    else if (options.root) usage(`unexpected argument: ${argument}`);
    else options.root = resolve(argument);
  }
  if (!options.root) usage("usage: worktree-prune.mjs <repo-root> [--dry-run] [--trunk main] [--idle-days 7]");
  return options;
}

function usage(message) {
  process.stderr.write(`worktree-prune: ${message}\n`);
  process.exit(2);
}

// Returns a reason to keep the worktree, or null when it is stale.
function keepReason(worktree, { root, trunk, cutoff }) {
  if (worktree.locked) return "locked";
  if (!worktree.branch) return "detached HEAD";
  if (!existsSync(worktree.path)) return "directory is missing; run git worktree prune";
  if (worktree.branch === trunk) return "trunk branch";

  const status = run(["status", "--porcelain"], worktree.path);
  if (status.status !== 0) return `unreadable: ${firstLine(status.stderr)}`;
  if (status.stdout.trim() !== "") return "uncommitted changes";

  const gitDir = run(["rev-parse", "--absolute-git-dir"], worktree.path);
  if (gitDir.status !== 0) return `unreadable: ${firstLine(gitDir.stderr)}`;
  const inProgress = IN_PROGRESS.find((name) => existsSync(join(gitDir.stdout.trim(), name)));
  if (inProgress) return `${inProgress} in progress`;

  const merged = run(["merge-base", "--is-ancestor", worktree.head, trunk], root);
  if (merged.status !== 0) return `not merged into ${trunk}`;

  const committed = run(["log", "-1", "--format=%ct", worktree.head], root);
  const timestamp = Number(committed.stdout.trim()) * 1000;
  if (!Number.isFinite(timestamp)) return "unknown commit time";
  if (timestamp > cutoff) return "recent commit";

  return null;
}

function listWorktrees(root) {
  const listing = run(["worktree", "list", "--porcelain"], root);
  if (listing.status !== 0) throw new Error(firstLine(listing.stderr) || "cannot list worktrees");

  const entries = [];
  for (const block of listing.stdout.split("\n\n")) {
    const entry = { path: null, head: null, branch: null, bare: false, locked: false };
    for (const line of block.split("\n")) {
      if (line.startsWith("worktree ")) entry.path = line.slice("worktree ".length);
      else if (line.startsWith("HEAD ")) entry.head = line.slice("HEAD ".length);
      else if (line.startsWith("branch ")) {
        entry.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "");
      } else if (line === "bare") entry.bare = true;
      else if (line === "locked" || line.startsWith("locked ")) entry.locked = true;
    }
    if (entry.path) entries.push(entry);
  }

  const [mainWorktree, ...linked] = entries;
  if (!mainWorktree) throw new Error("git reported no worktrees");
  return { mainWorktree, linked: linked.filter((entry) => !entry.bare) };
}

function run(args, cwd) {
  return spawnSync("git", args, { cwd, encoding: "utf8", timeout: 30000 });
}

function firstLine(text) {
  return (text ?? "").split("\n").find((line) => line.trim() !== "") ?? "";
}

function report({ mainWorktree, removed, kept, dryRun }) {
  const lines = [];
  for (const { worktree } of removed) {
    const action = dryRun ? "would remove" : "removed";
    lines.push(`  ${action} ${label(worktree)} (${worktree.path})`);
  }
  for (const { worktree, reason } of kept) {
    lines.push(`  kept ${label(worktree)}: ${reason}`);
  }
  const verb = dryRun ? "would remove" : "removed";
  lines.push(`${removed.length} ${verb}, ${kept.length} kept; main worktree ${mainWorktree.path}`);
  process.stdout.write(`${lines.join("\n")}\n`);
}

function label(worktree) {
  return worktree.branch ?? worktree.path;
}
