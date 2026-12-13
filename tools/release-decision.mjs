#!/usr/bin/env node
// Decide whether the autonomous release workflow should release the current
// template version. Pure decision seam: the workflow gathers facts (the
// version before the push, existing tags and releases) and this script
// verdicts. It mutates nothing.
//
// Output is key=value lines on stdout: decision, reason, tag, skip_tag,
// proceed, dry_run. Exit 1 only for a refused release (the workflow should
// fail loudly); noop, release and resume all exit 0. `proceed` is true only
// for release/resume, so workflow conditions branch on one boolean.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index === -1 ? "" : (args[index + 1] ?? "");
};
const repo = flag("--repo") || ".";
// The workflow passes the raw GitHub event name; normalize its dialect
// (`workflow_dispatch` is `dispatch`) so callers cannot drift apart.
const triggerFlag = flag("--trigger") || "push";
const trigger = triggerFlag === "workflow_dispatch" ? "dispatch" : triggerFlag;
const beforeVersion = flag("--before-version");
const releases = flag("--releases").split(",").map((s) => s.trim()).filter(Boolean);
const dryRun = args.includes("--dry-run");

function verdict(decision, reason, tag = "", skipTag = false) {
  process.stdout.write(
    [
      `decision=${decision}`,
      `reason=${reason}`,
      `tag=${tag}`,
      `skip_tag=${skipTag}`,
      `proceed=${decision === "release" || decision === "resume"}`,
      `dry_run=${dryRun}`,
      "",
    ].join("\n"),
  );
  process.exit(decision === "refuse" ? 1 : 0);
}

let version;
try {
  version = JSON.parse(readFileSync(join(repo, "template/devcontainer-template.json"), "utf8")).version;
} catch {
  verdict("refuse", "cannot read template version");
}
if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) {
  verdict("refuse", `malformed template version: ${version ?? ""}`);
}
const tag = `v${version}`;

let existingTags;
try {
  existingTags = execFileSync("git", ["-C", repo, "tag", "-l", "v*"], { encoding: "utf8" })
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
} catch {
  verdict("refuse", "cannot list tags");
}

const hasTag = existingTags.includes(tag);
const hasRelease = releases.includes(tag);

if (trigger === "push") {
  if (!beforeVersion) verdict("refuse", "cannot determine version before the push", tag);
  if (beforeVersion === version) verdict("noop", "template version unchanged", tag);
} else if (trigger !== "dispatch") {
  verdict("refuse", `unknown trigger: ${trigger}`, tag);
}

if (hasTag && hasRelease) verdict("noop", "version already released", tag, true);
if (hasRelease) verdict("refuse", "release exists without a tag", tag);
if (hasTag) verdict("resume", "tag exists but no release; resuming publish and release", tag, true);
verdict("release", trigger === "dispatch" ? "manual dispatch" : "template version changed", tag, false);
