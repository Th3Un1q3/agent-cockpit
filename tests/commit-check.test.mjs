import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWorkspace, repoRoot } from "./harness.mjs";
import { parseJsonc } from "../scripts/jsonc.mjs";

const ws = createWorkspace({ scaffold: false });
const defaultPolicy = parseJsonc(readFileSync(join(repoRoot, "commit-policy.jsonc"), "utf8"));

function writePolicy(root, policy = defaultPolicy, raw = null) {
  writeFileSync(
    join(root, "commit-policy.jsonc"),
    raw ?? `${JSON.stringify(policy, null, 2)}\n`,
  );
}

function git(root, args) {
  return ws.run("git", ["-C", root, ...args], { timeout: 20_000 });
}

function makeRepo(name, policy = defaultPolicy) {
  const root = ws.path(name);
  mkdirSync(root, { recursive: true });
  git(root, ["init", "-q"]);
  git(root, ["config", "user.email", "t@example.com"]);
  git(root, ["config", "user.name", "t"]);
  writePolicy(root, policy);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-qm", "chore: seed"]);
  return root;
}

function commit(root, subject, body) {
  const args = ["commit", "--allow-empty", "-q", "-m", subject];
  if (body) args.push("-m", body);
  const result = git(root, args);
  assert.equal(result.status, 0, result.output);
  return git(root, ["rev-parse", "HEAD"]).stdout.trim();
}

function runCheck(root, ...args) {
  return ws.runScript("scripts/commit-check.mjs", ["--root", root, ...args], { cwd: root });
}

function writeMessage(name, text) {
  const path = ws.path(name);
  writeFileSync(path, text);
  return path;
}

test("commit-check accepts a conforming message file and checks HEAD", () => {
  const root = makeRepo("cc-good-repo");
  const message = writeMessage("cc-good.txt", "feat(core)!: add guardrail\n\nBREAKING CHANGE: policy is enforced\n");
  let result = runCheck(root, "--message-file", message);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /commit-check: ok/);
  result = runCheck(root);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /commit-check: ok \(1 commit\)/);
});

test("commit-check rejects bad headers with hash, subject, expected format, and failure message", () => {
  const root = makeRepo("cc-bad-repo");
  const hash = commit(root, "Add thing without a type");
  const result = runCheck(root);
  assert.equal(result.status, 1);
  assert.match(result.output, new RegExp(hash.slice(0, 7)));
  assert.match(result.output, /Add thing without a type/);
  assert.match(result.output, /expected: <type>\(<scope>\)!\?: <description>/);
  assert.match(result.output, /Use the conventional-commit skill to shape commit content and message\./);
});

test("commit-check enforces configured types and scopes", () => {
  const policy = { ...defaultPolicy, types: ["feat", "fix"], scopes: ["core"], failureMessage: "Fix your message." };
  const root = makeRepo("cc-config-repo", policy);
  let result = runCheck(root, "--message-file", writeMessage("cc-custom-good.txt", "fix(core): repair it\n"));
  assert.equal(result.status, 0, result.output);
  result = runCheck(root, "--message-file", writeMessage("cc-custom-type.txt", "docs: update it\n"));
  assert.equal(result.status, 1);
  assert.match(result.output, /type "docs" is not allowed/);
  assert.match(result.output, /Fix your message\./);
  result = runCheck(root, "--message-file", writeMessage("cc-custom-scope.txt", "fix(ui): repair it\n"));
  assert.equal(result.status, 1);
  assert.match(result.output, /scope "ui" is not allowed/);
  result = runCheck(root, "--message-file", writeMessage("cc-custom-no-scope.txt", "fix: repair it\n"));
  assert.equal(result.status, 0, result.output);
});

test("commit-check accepts merge, revert, autosquash, and breaking footer forms", () => {
  const root = makeRepo("cc-exempt-repo");
  for (const [index, message] of [
    [1, 'Merge branch "feature"\n'],
    [2, 'Revert "feat: old thing"\n'],
    [3, "fixup! feat: old thing\n"],
    [4, "squash! feat: old thing\n"],
    [5, "revert: undo old thing\n"],
    [6, "feat: add feature\n\nBREAKING CHANGE: old API removed\n"],
    [7, "feat: add feature\n\nBREAKING-CHANGE: old API removed\n"],
  ]) {
    const result = runCheck(root, "--message-file", writeMessage(`cc-exempt-${index}.txt`, message));
    assert.equal(result.status, 0, `${message}: ${result.output}`);
  }
  const malformed = runCheck(root, "--message-file", writeMessage("cc-bad-breaking.txt", "feat: add feature\n\nBREAKING CHANGE missing colon\n"));
  assert.equal(malformed.status, 1);
  assert.match(malformed.output, /breaking-change footer/);

  const restricted = makeRepo("cc-exempt-revert-repo", { ...defaultPolicy, types: ["feat"] });
  const revert = runCheck(restricted, "--message-file", writeMessage("cc-exempt-revert.txt", "revert: undo old thing\n"));
  assert.equal(revert.status, 0, revert.output);
});

test("commit-check accepts JSONC comments and trailing commas in policy", () => {
  const root = makeRepo("cc-jsonc-repo");
  writePolicy(root, null, `{
    // comments and trailing commas are allowed
    "types": ["feat", "fix",],
    "scopes": ["core",],
    "failureMessage": "Fix it.",
  }\n`);
  const result = runCheck(root, "--message-file", writeMessage("cc-jsonc-msg.txt", "feat(core): works\n"));
  assert.equal(result.status, 0, result.output);
});

test("commit-check range checks skip seed history and merge commits", () => {
  const root = makeRepo("cc-range-repo");
  const branch = git(root, ["branch", "--show-current"]).stdout.trim();
  const base = git(root, ["rev-parse", "HEAD"]).stdout.trim();
  commit(root, "feat: add first");
  commit(root, "docs: explain first");
  let result = runCheck(root, `${base}..HEAD`);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /commit-check: ok \(2 commits\)/);

  git(root, ["checkout", "-qb", "side"]);
  commit(root, "fix: side fix");
  git(root, ["checkout", "-q", branch]);
  git(root, ["merge", "--no-ff", "-q", "-m", "Merge branch side", "side"]);
  const mergeHash = git(root, ["rev-parse", "HEAD"]).stdout.trim();
  git(root, ["commit", "--amend", "-q", "--allow-empty", "-m", "bad merge message"]);
  const amended = git(root, ["rev-parse", "HEAD"]).stdout.trim();
  assert.notEqual(mergeHash, amended);
  result = runCheck(root, `${base}..HEAD`);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /commit-check: ok \(3 commits\)/);

  commit(root, "bad unconforming commit");
  result = runCheck(root, `${base}..HEAD`);
  assert.equal(result.status, 1);
  assert.match(result.output, /bad unconforming commit/);
});

test("commit-check reports configuration and usage errors", () => {
  const root = makeRepo("cc-errors-repo");
  const missing = ws.path("cc-missing-policy-repo");
  mkdirSync(missing, { recursive: true });
  let result = runCheck(missing);
  assert.notEqual(result.status, 0);
  assert.match(result.output, /commit policy is missing/);

  writePolicy(root, null, "{ not json\n");
  result = runCheck(root);
  assert.notEqual(result.status, 0);
  assert.match(result.output, /commit-policy\.jsonc/);

  writePolicy(root, { ...defaultPolicy, nope: true });
  result = runCheck(root);
  assert.notEqual(result.status, 0);
  assert.match(result.output, /unknown policy key "nope"/);

  writePolicy(root, { ...defaultPolicy, types: [] });
  result = runCheck(root);
  assert.notEqual(result.status, 0);
  assert.match(result.output, /"types" must be a non-empty array/);

  writePolicy(root, defaultPolicy);
  result = runCheck(root, "--message-file", ws.path("does-not-exist.txt"));
  assert.notEqual(result.status, 0);
  assert.match(result.output, /cannot read message file/);

  result = runCheck(root, "--message-file", writeMessage("cc-conflict.txt", "feat: x\n"), "HEAD");
  assert.equal(result.status, 2);
  assert.match(result.output, /cannot be combined/);

  result = runCheck(root, "--bogus");
  assert.equal(result.status, 2);
  assert.match(result.output, /unknown flag/);

  result = ws.runScript("scripts/commit-check.mjs", ["--help"]);
  assert.equal(result.status, 0);
  assert.match(result.output, /usage: commit-check\.mjs/);

  const nonRepo = ws.path("cc-not-git-repo");
  mkdirSync(nonRepo, { recursive: true });
  writePolicy(nonRepo);
  result = runCheck(nonRepo);
  assert.notEqual(result.status, 0);
  assert.match(result.output, /git log failed/);
});

test("commit-check ignores merge commits when the merge message is non-conforming", () => {
  const root = makeRepo("cc-merge-repo");
  const branch = git(root, ["branch", "--show-current"]).stdout.trim();
  const base = git(root, ["rev-parse", "HEAD"]).stdout.trim();
  git(root, ["checkout", "-qb", "feature"]);
  commit(root, "feat: work");
  git(root, ["checkout", "-q", branch]);
  git(root, ["merge", "--no-ff", "-q", "-m", "not a conventional merge", "feature"]);
  const result = runCheck(root, `${base}..HEAD`);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /commit-check: ok \(1 commit\)/);
});
