import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { createWorkspace } from "./harness.mjs";

test("release-decision verdicts", () => {
  const ws = createWorkspace({ scaffold: false });
  const makeRepo = (name, version) => {
    const dir = join(ws.root, name);
    ws.write(join(name, "template/devcontainer-template.json"), `{"version":"${version}"}\n`);
    assert.equal(ws.run("git", ["init", "-q", dir]).ok, true);
    assert.equal(ws.run("git", ["-C", dir, "config", "user.email", "test@example.com"]).ok, true);
    assert.equal(ws.run("git", ["-C", dir, "config", "user.name", "test"]).ok, true);
    assert.equal(ws.run("git", ["-C", dir, "add", "."]).ok, true);
    assert.equal(ws.run("git", ["-C", dir, "commit", "-qm", "fixture"]).ok, true);
    return dir;
  };
  const decide = (args) => ws.runScript("tools/release-decision.mjs", args);

  const repo = makeRepo("plain", "0.1.0");

  let result = decide(["--repo", repo, "--trigger", "push", "--before-version", "0.1.0"]);
  assert.equal(result.status, 0);
  assert.match(result.output, /decision=noop/);

  result = decide(["--repo", repo, "--trigger", "push", "--before-version", "0.0.9"]);
  assert.equal(result.status, 0);
  assert.match(result.output, /decision=release/);
  assert.match(result.output, /tag=v0\.1\.0/);
  assert.match(result.output, /skip_tag=false/);
  assert.match(result.output, /proceed=true/);

  result = decide(["--repo", repo, "--trigger", "dispatch"]);
  assert.match(result.output, /decision=release/);

  result = decide(["--repo", repo, "--trigger", "workflow_dispatch"]);
  assert.match(result.output, /decision=release/);

  result = decide(["--repo", repo, "--trigger", "dispatch", "--dry-run"]);
  assert.match(result.output, /dry_run=true/);
  assert.match(result.output, /decision=release/);

  result = decide(["--repo", repo, "--trigger", "push"]);
  assert.equal(result.status, 1);
  assert.match(result.output, /decision=refuse/);

  const bad = makeRepo("bad", "0.1");
  result = decide(["--repo", bad, "--trigger", "dispatch"]);
  assert.equal(result.status, 1);
  assert.match(result.output, /decision=refuse/);

  result = decide(["--repo", repo, "--trigger", "dispatch", "--releases", "v0.1.0"]);
  assert.equal(result.status, 1);
  assert.match(result.output, /decision=refuse/);

  assert.equal(ws.run("git", ["-C", repo, "tag", "v0.1.0"]).ok, true);
  result = decide(["--repo", repo, "--trigger", "dispatch"]);
  assert.match(result.output, /decision=resume/);
  assert.match(result.output, /skip_tag=true/);

  result = decide(["--repo", repo, "--trigger", "dispatch", "--releases", "v0.1.0"]);
  assert.equal(result.status, 0);
  assert.match(result.output, /decision=noop/);

  const missing = decide(["--repo", join(ws.root, "missing"), "--trigger", "dispatch"]);
  assert.equal(missing.status, 1);
  assert.match(missing.output, /cannot read template version/);

  ws.mkdir("not-a-repo/template");
  ws.write("not-a-repo/template/devcontainer-template.json", '{"version":"0.2.0"}\n');
  const notRepo = decide(["--repo", join(ws.root, "not-a-repo"), "--trigger", "dispatch"]);
  assert.equal(notRepo.status, 1);
  assert.match(notRepo.output, /cannot list tags/);

  const unknown = decide(["--repo", repo, "--trigger", "poll"]);
  assert.equal(unknown.status, 1);
  assert.match(unknown.output, /unknown trigger/);
});
