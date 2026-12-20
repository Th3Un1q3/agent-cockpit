import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWorkspace, repoRoot } from "./harness.mjs";

const ws = createWorkspace({ scaffold: false });
const initScript = "skills/conventional-commit/scripts/init.mjs";

function read(relative) {
  return readFileSync(join(repoRoot, relative), "utf8");
}

function makeGitRepo(name, { justfile = false } = {}) {
  const root = ws.path(name);
  mkdirSync(root, { recursive: true });
  assert.equal(ws.run("git", ["init", "-q"], { cwd: root }).status, 0);
  ws.run("git", ["config", "user.email", "t@example.com"], { cwd: root });
  ws.run("git", ["config", "user.name", "t"], { cwd: root });
  if (justfile) writeFileSync(join(root, "justfile"), "# demo\ndefault:\n    @true\n");
  return root;
}

function runInit(root, ...args) {
  return ws.runScript(initScript, ["--root", root, ...args], { cwd: ws.root });
}

function gitConfig(root, key) {
  const result = ws.run("git", ["config", "--local", "--get", key], { cwd: root });
  return result.status === 0 ? result.stdout.trim() : "";
}

test("conventional-commit skill mirrors the root template assets", () => {
  assert.equal(read("skills/conventional-commit/policy.default.jsonc"), read("commit-policy.jsonc"));
  assert.equal(read("skills/conventional-commit/scripts/commit-check.mjs"), read("scripts/commit-check.mjs"));
  assert.equal(read("skills/conventional-commit/scripts/jsonc.mjs"), read("scripts/jsonc.mjs"));
  assert.equal(read("skills/conventional-commit/hooks/commit-msg"), read(".githooks/commit-msg"));
});

test("conventional-commit init configures a standalone repo without a justfile", () => {
  const root = makeGitRepo("cc-skill-direct");
  const checkBefore = runInit(root, "--check");
  assert.equal(checkBefore.status, 1);
  assert.match(checkBefore.output, /missing/);
  assert.equal(existsSync(join(root, "commit-policy.jsonc")), false);

  const result = runInit(root);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /conventional-commit init: ok/);
  assert.equal(existsSync(join(root, "commit-policy.jsonc")), true);
  assert.equal(existsSync(join(root, "scripts/commit-check.mjs")), true);
  assert.equal(existsSync(join(root, "scripts/jsonc.mjs")), true);
  assert.equal(existsSync(join(root, ".githooks/commit-msg")), true);
  assert.equal(gitConfig(root, "core.hooksPath"), ".githooks");
  assert.ok((statSync(join(root, ".githooks/commit-msg")).mode & 0o111) !== 0);
  assert.equal(
    readFileSync(join(root, ".githooks/commit-msg"), "utf8"),
    read("skills/conventional-commit/hooks/commit-msg-direct"),
  );

  const checkAfter = runInit(root, "--check");
  assert.equal(checkAfter.status, 0, checkAfter.output);
  assert.match(checkAfter.output, /conventional-commit check: ok/);

  const good = ws.path("cc-skill-good-msg.txt");
  writeFileSync(good, "feat(core): add guardrail\n");
  let hook = ws.run(".githooks/commit-msg", [good], { cwd: root });
  assert.equal(hook.status, 0, hook.output);
  const bad = ws.path("cc-skill-bad-msg.txt");
  writeFileSync(bad, "bad message\n");
  hook = ws.run(".githooks/commit-msg", [bad], { cwd: root });
  assert.notEqual(hook.status, 0);
  assert.match(hook.output, /bad message/);
  assert.match(hook.output, /Use the conventional-commit skill/);
});

test("conventional-commit init adds the just recipe and delegates the hook to it", () => {
  const root = makeGitRepo("cc-skill-just", { justfile: true });
  const result = runInit(root);
  assert.equal(result.status, 0, result.output);
  const justfile = readFileSync(join(root, "justfile"), "utf8");
  assert.match(justfile, /^set positional-arguments$/m);
  assert.match(justfile, /^commit-check \*args:/m);
  assert.match(justfile, /scripts\/commit-check\.mjs" "\$@"/);
  assert.equal(
    readFileSync(join(root, ".githooks/commit-msg"), "utf8"),
    read("skills/conventional-commit/hooks/commit-msg"),
  );
  const good = ws.path("cc skill just good message.txt");
  writeFileSync(good, "fix: repair thing\n");
  const hook = ws.run(".githooks/commit-msg", [good], { cwd: root });
  assert.equal(hook.status, 0, hook.output);
  const rerun = runInit(root);
  assert.equal(rerun.status, 0, rerun.output);
});

test("conventional-commit init never overwrites existing files or conflicting hooks", () => {
  const root = makeGitRepo("cc-skill-conflict");
  writeFileSync(
    join(root, "commit-policy.jsonc"),
    '{\n  // custom policy\n  "types": ["chore"],\n  "scopes": ["deps"],\n  "failureMessage": "Custom failure."\n}\n',
  );
  mkdirSync(join(root, ".githooks"), { recursive: true });
  writeFileSync(join(root, ".githooks/commit-msg"), "#!/bin/sh\necho custom\n");
  ws.run("git", ["config", "--local", "core.hooksPath", ".other"], { cwd: root });
  const result = runInit(root);
  assert.equal(result.status, 1);
  assert.match(result.output, /existing hook differs/);
  assert.match(result.output, /core\.hooksPath is "\.other"/);
  assert.equal(readFileSync(join(root, ".githooks/commit-msg"), "utf8"), "#!/bin/sh\necho custom\n");
  assert.equal(readFileSync(join(root, "commit-policy.jsonc"), "utf8").includes("Custom failure."), true);
  assert.equal(gitConfig(root, "core.hooksPath"), ".other");

  const badPolicyRoot = makeGitRepo("cc-skill-bad-policy");
  writeFileSync(join(badPolicyRoot, "commit-policy.jsonc"), '{ "types": [] }\n');
  const badPolicy = runInit(badPolicyRoot);
  assert.equal(badPolicy.status, 1);
  assert.match(badPolicy.output, /"types" must be a non-empty array/);

  const legacyRoot = makeGitRepo("cc-skill-legacy");
  const hooksDir = join(legacyRoot, ".git", "hooks");
  mkdirSync(hooksDir, { recursive: true });
  writeFileSync(join(hooksDir, "commit-msg"), "#!/bin/sh\n");
  const legacy = runInit(legacyRoot);
  assert.equal(legacy.status, 1);
  assert.match(legacy.output, /\.git\/hooks\/commit-msg already exists/);
  assert.equal(gitConfig(legacyRoot, "core.hooksPath"), "");

  const globalRoot = makeGitRepo("cc-skill-global-hooks");
  ws.run("git", ["config", "--global", "core.hooksPath", ".global-hooks"], { cwd: globalRoot });
  try {
    const inherited = runInit(globalRoot);
    assert.equal(inherited.status, 1);
    assert.match(inherited.output, /global\/system config/);
    assert.equal(gitConfig(globalRoot, "core.hooksPath"), "");
  } finally {
    ws.run("git", ["config", "--global", "--unset", "core.hooksPath"], { cwd: globalRoot });
  }
});

test("conventional-commit init validates existing checker and hook modes", () => {
  const root = makeGitRepo("cc-skill-validate");
  mkdirSync(join(root, "scripts"), { recursive: true });
  writeFileSync(join(root, "scripts/commit-check.mjs"), "export const broken = (\n");
  const result = runInit(root);
  assert.equal(result.status, 1);
  assert.match(result.output, /syntax error/);

  const staleRoot = makeGitRepo("cc-skill-stale-checker");
  mkdirSync(join(staleRoot, "scripts"), { recursive: true });
  writeFileSync(join(staleRoot, "scripts/commit-check.mjs"), "export const stale = true;\n");
  const stale = runInit(staleRoot);
  assert.equal(stale.status, 1);
  assert.match(stale.output, /differs from the shipped version/);

  const noExecRoot = makeGitRepo("cc-skill-noexec");
  const first = runInit(noExecRoot);
  assert.equal(first.status, 0, first.output);
  ws.run("chmod", ["-x", ".githooks/commit-msg"], { cwd: noExecRoot });
  const check = runInit(noExecRoot, "--check");
  assert.equal(check.status, 1);
  assert.match(check.output, /not executable/);
  const fix = runInit(noExecRoot);
  assert.equal(fix.status, 0, fix.output);
  assert.ok((statSync(join(noExecRoot, ".githooks/commit-msg")).mode & 0o111) !== 0);

  assert.equal(ws.runScript(initScript, ["--help"], { cwd: ws.root }).status, 0);
  assert.equal(ws.runScript(initScript, ["--bogus"], { cwd: ws.root }).status, 2);
});
