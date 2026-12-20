import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createWorkspace } from "./harness.mjs";

test("worktree-prune lifecycle", () => {
  const ws = createWorkspace({ scaffold: false });
  const origin = join(ws.root, "origin");
  const old = "2000-01-01T00:00:00Z";

  const git = (cwd, args, env = {}) => ws.run("git", args, { cwd, env });
  assert.equal(git(ws.root, ["init", "-q", "-b", "main", origin]).ok, true);
  assert.equal(git(origin, ["config", "user.email", "test@example.com"]).ok, true);
  assert.equal(git(origin, ["config", "user.name", "Test"]).ok, true);
  ws.write("origin/file.txt", "one\n");
  assert.equal(git(origin, ["add", "-A"]).ok, true);
  assert.equal(git(origin, ["commit", "-qm", "initial"]).ok, true);

  const landed = join(ws.root, "landed");
  const dirty = join(ws.root, "dirty");
  const wip = join(ws.root, "wip");
  const fresh = join(ws.root, "fresh");
  const locked = join(ws.root, "locked");

  assert.equal(git(origin, ["worktree", "add", "-q", "-b", "feat/landed", landed]).ok, true);
  ws.write("landed/landed.txt", "landed\n");
  assert.equal(git(landed, ["add", "-A"]).ok, true);
  assert.equal(git(landed, ["commit", "-qm", "landed"], { GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old }).ok, true);
  assert.equal(git(origin, ["merge", "-q", "--ff-only", "feat/landed"]).ok, true);

  assert.equal(git(origin, ["worktree", "add", "-q", "-b", "feat/dirty", dirty]).ok, true);
  ws.write("dirty/dirty.txt", "dirty\n");
  assert.equal(git(dirty, ["add", "-A"]).ok, true);
  assert.equal(git(dirty, ["commit", "-qm", "dirty"], { GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old }).ok, true);
  assert.equal(git(origin, ["merge", "-q", "--ff-only", "feat/dirty"]).ok, true);
  ws.append("dirty/file.txt", "uncommitted\n");

  assert.equal(git(origin, ["worktree", "add", "-q", "-b", "feat/wip", wip]).ok, true);
  ws.write("wip/wip.txt", "wip\n");
  assert.equal(git(wip, ["add", "-A"]).ok, true);
  assert.equal(git(wip, ["commit", "-qm", "wip"], { GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old }).ok, true);

  assert.equal(git(origin, ["worktree", "add", "-q", "-b", "feat/fresh", fresh]).ok, true);
  ws.write("fresh/fresh.txt", "fresh\n");
  assert.equal(git(fresh, ["add", "-A"]).ok, true);
  assert.equal(git(fresh, ["commit", "-qm", "fresh"]).ok, true);
  assert.equal(git(origin, ["merge", "-q", "--ff-only", "feat/fresh"]).ok, true);

  const dirPresent = (name) => existsSync(join(ws.root, name));
  const refPresent = (name) =>
    git(origin, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`]).ok;
  const refAbsent = (name) => !refPresent(name);
  const prune = (...args) =>
    ws.runScript("scripts/worktree-prune.mjs", [origin, ...args]);

  const dry = prune("--dry-run");
  assert.equal(dry.status, 0);
  assert.match(dry.output, /would remove feat\/landed/);
  assert.equal(dirPresent("landed"), true);
  assert.equal(refPresent("feat/landed"), true);
  assert.match(dry.output, /kept feat\/dirty: uncommitted changes/);
  assert.match(dry.output, /kept feat\/wip: not merged into main/);
  assert.match(dry.output, /kept feat\/fresh: recent commit/);
  assert.match(dry.output, /main worktree/);

  const pruned = prune();
  assert.equal(pruned.status, 0);
  assert.equal(dirPresent("landed"), false);
  assert.equal(refAbsent("feat/landed"), true);
  assert.match(pruned.output, /removed feat\/landed/);
  assert.equal(dirPresent("origin"), true);
  assert.equal(dirPresent("dirty"), true);
  assert.equal(dirPresent("wip"), true);
  assert.equal(dirPresent("fresh"), true);
  assert.match(pruned.output, /1 removed, 3 kept/);

  const idle = prune("--idle-days", "0");
  assert.equal(idle.status, 0);
  assert.equal(dirPresent("fresh"), false);
  assert.equal(dirPresent("dirty"), true);
  assert.equal(dirPresent("wip"), true);
  assert.match(idle.output, /1 removed, 2 kept/);

  assert.equal(git(origin, ["worktree", "add", "-q", "-b", "feat/locked", locked]).ok, true);
  assert.equal(git(origin, ["worktree", "lock", locked]).ok, true);
  const lockedRun = prune("--idle-days", "0");
  assert.equal(lockedRun.status, 0);
  assert.match(lockedRun.output, /kept feat\/locked: locked/);
  assert.equal(dirPresent("locked"), true);

  // Argument validation and a missing trunk exit with usage errors.
  const rawPrune = (...args) => ws.runScript("scripts/worktree-prune.mjs", args);
  assert.equal(rawPrune().status, 2);
  assert.match(rawPrune().output, /usage: worktree-prune/);
  assert.equal(rawPrune(origin, "--trunk").status, 2);
  assert.match(rawPrune(origin, "--trunk").output, /--trunk needs a name/);
  assert.equal(rawPrune(origin, "--idle-days", "nope").status, 2);
  assert.match(rawPrune(origin, "--idle-days", "nope").output, /--idle-days needs a whole number/);
  assert.equal(rawPrune(origin, "--idle-days", "-1").status, 2);
  assert.equal(rawPrune(origin, "--bogus").status, 2);
  assert.match(rawPrune(origin, "--bogus").output, /unknown option: --bogus/);
  assert.equal(rawPrune(origin, "extra").status, 2);
  assert.match(rawPrune(origin, "extra").output, /unexpected argument: extra/);
  assert.equal(rawPrune(origin, "--trunk", "missing-trunk").status, 2);
  assert.match(rawPrune(origin, "--trunk", "missing-trunk").output, /does not exist/);
});
