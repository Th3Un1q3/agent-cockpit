import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { createWorkspace, repoRoot } from "./harness.mjs";

const ws = createWorkspace({ scaffold: false });
const skillScripts = join(repoRoot, "skills/manage-skills/scripts");
const upstream = ws.path("upstream");
mkdirSync(upstream, { recursive: true });

// --- Fake `skills` CLI (stands in for npx skills@<version>) -----------------
const FAKE_NPX = String.raw`#!/usr/bin/env node
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

const UP = process.env.FAKE_UPSTREAM;
let args = process.argv.slice(2);
if (args[0] === "-y") args = args.slice(1);
if (/^skills@/.test(args[0] || "")) args = args.slice(1);
const cmd = args[0];
const rest = args.slice(1);
const has = (f) => rest.includes(f);
const flagValues = (f) => rest.flatMap((a, i) => (a === f && rest[i + 1] ? [rest[i + 1]] : []));
const positional = rest.filter((a, i) => !a.startsWith("-") && rest[i - 1] !== "-s" && rest[i - 1] !== "-a" && rest[i - 1] !== "--owner");

function hashDir(dir) {
  const files = [];
  const walk = (d, rel) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const r = rel ? rel + "/" + e.name : e.name;
      if (e.isDirectory()) walk(join(d, e.name), r);
      else files.push(r);
    }
  };
  walk(dir, "");
  files.sort();
  const h = createHash("sha256");
  for (const f of files) { h.update(f); h.update("\0"); h.update(readFileSync(join(dir, f))); h.update("\0"); }
  return h.digest("hex");
}
function slugSource(src) {
  let s = src.replace(/^git@github\.com:/, "").replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "").replace(/\/$/, "");
  let ref = null;
  const at = s.indexOf("@");
  if (at > 0) { ref = s.slice(at + 1); s = s.slice(0, at); }
  return { ownerRepo: s, ref };
}
function upstreamDir(ownerRepo, ref) {
  const key = ownerRepo.replace("/", "--");
  const base = join(UP, key);
  let r = ref;
  if (!r) r = readFileSync(join(base, "HEAD"), "utf8").trim();
  return { dir: join(base, r), ref: r };
}
function scanSkills(rootDir, containers) {
  const found = [];
  const seen = new Set();
  const visit = (dir, depth, maxDepth) => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith(".") || e.name === "node_modules") continue;
      const child = join(dir, e.name);
      if (existsSync(join(child, "SKILL.md"))) {
        const real = child;
        if (!seen.has(real)) { seen.add(real); found.push(child); }
      } else if (depth < maxDepth) visit(child, depth + 1, maxDepth);
    }
  };
  for (const c of containers) visit(join(rootDir, c), 1, c === "." ? 1 : 3);
  return found;
}
function skillName(dir) {
  const text = readFileSync(join(dir, "SKILL.md"), "utf8");
  return (text.match(/^name:\s*(.+)$/m) || [])[1]?.trim().replace(/^"|"$/g, "") || basename(dir);
}
function readLock(cwd) {
  const p = join(cwd, "skills-lock.json");
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : { version: 2, skills: {} };
}
function writeLock(cwd, lock) { writeFileSync(join(cwd, "skills-lock.json"), JSON.stringify(lock, null, 2) + "\n"); }
function copySkill(srcDir, id, cwd) {
  const dest = join(cwd, ".agents", "skills", id);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(srcDir, dest, { recursive: true });
}

if (cmd === "add" && has("-l")) {
  const source = positional[0];
  let skills = [];
  if (existsSync(source) && statSync(source).isDirectory()) {
    const lock = readLock(source);
    const locked = new Set(Object.keys(lock.skills || {}));
    const all = scanSkills(source, [".", "skills", ".agents/skills", ".opencode/skills", ".claude/skills"]);
    skills = all.filter((d) => {
      const rel = relative(source, d);
      const inAgent = rel.startsWith(".agents/skills") || rel.startsWith(".opencode/skills") || rel.startsWith(".claude/skills");
      return !(inAgent && locked.has(basename(d)));
    }).map((d) => ({ name: skillName(d) }));
  } else {
    const { ownerRepo, ref } = slugSource(source);
    const { dir } = upstreamDir(ownerRepo, ref);
    skills = scanSkills(dir, ["skills"]).map((d) => ({ name: skillName(d) }));
  }
  console.log("Found " + skills.length + " skill" + (skills.length === 1 ? "" : "s"));
  for (const s of skills) console.log("│    " + s.name);
  process.exit(0);
}
if (cmd === "add") {
  const source = positional[0];
  const { ownerRepo, ref } = slugSource(source);
  const up = upstreamDir(ownerRepo, ref);
  const dirs = scanSkills(up.dir, ["skills"]);
  let selected = dirs;
  const wanted = flagValues("-s");
  if (wanted.length && !wanted.includes("*")) selected = dirs.filter((d) => wanted.includes(skillName(d)));
  const cwd = process.cwd();
  const lock = readLock(cwd);
  const results = [];
  for (const d of selected) {
    const name = skillName(d);
    copySkill(d, name, cwd);
    const skillPath = relative(up.dir, join(d, "SKILL.md")).split("\\").join("/");
    lock.skills[name] = { source: ownerRepo, sourceType: "github", skillPath, commit: up.ref, computedHash: hashDir(d), installMode: "copy" };
    results.push({ name, status: "installed", source: ownerRepo, ref: up.ref, hash: lock.skills[name].computedHash, path: join(cwd, ".agents/skills", name), scope: "project", agents: ["OpenCode"], mode: "copy" });
  }
  writeLock(cwd, lock);
  if (has("--json")) console.log(JSON.stringify(results, null, 2));
  else for (const r of results) console.log("✓ " + r.name + " (copied)");
  process.exit(selected.length && wanted.length > 0 && results.length !== wanted.filter((w) => w !== "*").length ? 1 : 0);
}
if (cmd === "find") {
  const catalogue = [
    { source: "acme/skills", skill: "clean-skill", installs: "10" },
    { source: "acme/skills", skill: "risky-skill", installs: "3" },
    { source: "other/skills", skill: "clean-skill", installs: "5" },
    { source: "other/skills", skill: "typescript-review", installs: "7" },
  ];
  const owner = flagValues("--owner")[0] || null;
  const query = positional.join(" ");
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matched = catalogue.filter((c) =>
    (!owner || c.source.startsWith(owner + "/")) &&
    terms.some((t) => c.skill.includes(t) || c.source.includes(t)));
  if (matched.length === 0) {
    console.log('No skills found for "' + query + '"');
    process.exit(0);
  }
  console.log("");
  console.log("Install with npx skills add <owner/repo@skill>");
  console.log("");
  for (const c of matched) {
    console.log(c.source + "@" + c.skill + " " + c.installs + " installs");
    console.log("└ https://skills.sh/" + c.source + "/" + c.skill);
    console.log("");
  }
  process.exit(0);
}
if (cmd === "install") {
  const cwd = process.cwd();
  const lock = readLock(cwd);
  for (const [name, entry] of Object.entries(lock.skills)) {
    const up = upstreamDir(entry.source, entry.commit);
    copySkill(join(up.dir, dirname(entry.skillPath)), name, cwd);
  }
  console.log("installed from lock");
  process.exit(0);
}
if (cmd === "update") {
  const cwd = process.cwd();
  const lock = readLock(cwd);
  let names = positional;
  for (const name of Object.keys(lock.skills)) {
    if (names.length && !names.includes(name)) continue;
    const entry = lock.skills[name];
    const up = upstreamDir(entry.source, null);
    const dirs = scanSkills(up.dir, ["skills"]);
    const dir = dirs.find((d) => skillName(d) === name);
    if (!dir) continue;
    const h = hashDir(dir);
    if (h !== entry.computedHash) {
      copySkill(dir, name, cwd);
      entry.computedHash = h;
      entry.commit = up.ref;
      entry.skillPath = relative(up.dir, join(dir, "SKILL.md")).split("\\").join("/");
    }
  }
  writeLock(cwd, lock);
  console.log("updated");
  process.exit(0);
}
if (cmd === "remove") {
  const cwd = process.cwd();
  const lock = readLock(cwd);
  const names = has("--all") ? Object.keys(lock.skills) : positional;
  for (const name of names) {
    rmSync(join(cwd, ".agents/skills", name), { recursive: true, force: true });
    delete lock.skills[name];
  }
  writeLock(cwd, lock);
  console.log("Successfully removed " + names.length + " skill(s)");
  process.exit(0);
}
console.error("fake skills: unsupported command " + cmd);
process.exit(1);
`;
ws.stub("npx", FAKE_NPX);

// --- Fixture audit server ----------------------------------------------------
let auditFixture = {};
const auditServer = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const source = url.searchParams.get("source") || "";
  const wanted = (url.searchParams.get("skills") || "").split(",").filter(Boolean);
  const out = {};
  for (const slug of wanted) if (auditFixture[source]?.[slug]) out[slug] = auditFixture[source][slug];
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(out));
});
const auditBase = await new Promise((resolve, reject) => {
  auditServer.once("error", reject);
  auditServer.listen(0, "127.0.0.1", () => {
    resolve(`http://127.0.0.1:${auditServer.address().port}/tele/audit`);
  });
});
after(async () => {
  await new Promise((resolve) => {
    auditServer.close(() => resolve());
    auditServer.closeAllConnections?.();
  });
});

// --- Helpers -----------------------------------------------------------------
function git(root, args) {
  return ws.run("git", args, { cwd: root, timeout: 20_000 });
}

function makeRepo(name) {
  const root = ws.path(name);
  mkdirSync(root, { recursive: true });
  git(root, ["init", "-q"]);
  git(root, ["config", "user.email", "t@example.com"]);
  git(root, ["config", "user.name", "t"]);
  writeFileSync(join(root, "README.md"), "seed\n");
  git(root, ["add", "-A"]);
  git(root, ["commit", "-qm", "seed"]);
  return root;
}

function commitAll(root) {
  git(root, ["add", "-A"]);
  git(root, ["commit", "-qm", "snapshot"]);
}

async function manage(root, script, ...args) {
  return ws.runAsync(process.execPath, [join(skillScripts, script), "--root", root, ...args], {
    cwd: root,
    env: {
      PATH: ws.bin,
      FAKE_UPSTREAM: upstream,
      MANAGE_SKILLS_AUDIT_BASE_URL: auditBase,
    },
    timeout: 30_000,
  });
}

// Install without manage-skills, simulating skills that predate the wrapper.
function cliInstall(root, source, ...skills) {
  const result = ws.run("npx", [
    "-y", "skills@1.10.1", "add", source,
    ...skills.flatMap((skill) => ["-s", skill]),
    "-a", "opencode", "--copy", "-y", "--json",
  ], {
    cwd: root,
    env: { PATH: ws.bin, FAKE_UPSTREAM: upstream },
    timeout: 30_000,
  });
  assert.equal(result.status, 0, result.output);
  return result;
}

function makeUpstream(owner, repo, ref, ...skills) {
  const key = `${owner}--${repo}`;
  const base = join(upstream, key);
  mkdirSync(join(base, ref, "skills"), { recursive: true });
  writeFileSync(join(base, "HEAD"), ref);
  for (const name of skills) {
    const dir = join(base, ref, "skills", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), `---
name: ${name}
description: upstream ${name} skill
---

# ${name}

line one
line two
line three
line four
line five
line six
`);
  }
}

function writeText(file, content) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function editText(file, from, to) {
  const text = readFileSync(file, "utf8");
  if (!text.includes(from)) throw new Error(`missing text ${JSON.stringify(from)} in ${file}`);
  writeFileSync(file, text.replace(from, to));
}

function editLock(root, mutate) {
  const file = join(root, "skills-lock.json");
  const lock = JSON.parse(readFileSync(file, "utf8"));
  mutate(lock);
  writeFileSync(file, `${JSON.stringify(lock, null, 2)}\n`);
}

function isFile(file) {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function assertContains(actual, expected) {
  assert.ok(actual.includes(expected), `expected text to contain ${JSON.stringify(expected)}, got:\n${actual}`);
}

// === init / policy ===========================================================
let initRoot;
let initOut;
let badRoot;
let badOut;

test("init exits 0", async () => {
  initRoot = makeRepo("init-repo");
  initOut = await manage(initRoot, "init.mjs");
  assertContains(initOut.output, "initialized");
});

test("init writes root policy", () => {
  assert.ok(existsSync(join(initRoot, "skills-policy.jsonc")));
});

test("init policy carries patchDir", () => {
  assertContains(readFileSync(join(initRoot, "skills-policy.jsonc"), "utf8"), '"patchDir"');
});

test("init policy carries audit threshold", () => {
  assertContains(readFileSync(join(initRoot, "skills-policy.jsonc"), "utf8"), "maxSeverity");
});

test("init creates empty patch registry", () => {
  assert.ok(isFile(join(initRoot, ".skills/patches/registry.json")));
});

test("init registry starts empty", () => {
  assertContains(readFileSync(join(initRoot, ".skills/patches/registry.json"), "utf8"), '"patches": {}');
});

test("second init reports skipped", async () => {
  appendFileSync(join(initRoot, "skills-policy.jsonc"), "\n// keeper comment\n");
  initOut = await manage(initRoot, "init.mjs");
  assertContains(initOut.output, "skipped");
});

test("second init does not overwrite", () => {
  assertContains(readFileSync(join(initRoot, "skills-policy.jsonc"), "utf8"), "keeper comment");
});

test("unknown policy key fails init", async () => {
  badRoot = makeRepo("bad-policy");
  writeFileSync(join(badRoot, "skills-policy.jsonc"), '{ "nope": true }\n');
  badOut = await manage(badRoot, "init.mjs");
  assert.equal(badOut.status, 2);
});

test("unknown policy key is named", () => {
  assertContains(badOut.output, "nope");
});

// === audit ===================================================================
let auditRoot;
let auditOut;

test("clean skill audit passes", async () => {
  auditFixture = {
    "acme/skills": {
      "clean-skill": {
        ath: { risk: "safe", analyzedAt: "2026-12-12T00:00:00Z" },
        socket: { risk: "safe", alerts: 0, score: 90, analyzedAt: "2026-12-12T00:00:00Z" },
        snyk: { risk: "low", analyzedAt: "2026-12-12T00:00:00Z" },
      },
      "risky-skill": {
        ath: { risk: "safe", analyzedAt: "2026-12-12T00:00:00Z" },
        socket: { risk: "safe", alerts: 0, analyzedAt: "2026-12-12T00:00:00Z" },
        snyk: { risk: "medium", analyzedAt: "2026-12-12T00:00:00Z" },
      },
      "warn-skill": {
        ath: { risk: "safe", status: "warn", analyzedAt: "2026-12-12T00:00:00Z" },
        socket: { risk: "safe", alerts: 0, analyzedAt: "2026-12-12T00:00:00Z" },
        snyk: { risk: "low", analyzedAt: "2026-12-12T00:00:00Z" },
      },
      "alerty-skill": {
        ath: { risk: "safe", analyzedAt: "2026-12-12T00:00:00Z" },
        socket: { risk: "low", alerts: 3, analyzedAt: "2026-12-12T00:00:00Z" },
        snyk: { risk: "low", analyzedAt: "2026-12-12T00:00:00Z" },
      },
      "odd-skill": {
        ath: { risk: "unknown", status: "warn", analyzedAt: "2026-12-12T00:00:00Z" },
        socket: { risk: "safe", alerts: 0, analyzedAt: "2026-12-12T00:00:00Z" },
        snyk: { risk: "low", analyzedAt: "2026-12-12T00:00:00Z" },
      },
    },
  };
  makeUpstream("acme", "skills", "v1", "clean-skill", "risky-skill", "warn-skill", "alerty-skill");
  auditRoot = makeRepo("audit-repo");
  auditOut = await manage(auditRoot, "audit.mjs", "acme/skills", "--skill", "clean-skill");
  assert.equal(auditOut.status, 0);
});

test("clean skill audit names the skill", () => {
  assertContains(auditOut.output, "clean-skill");
});

test("medium risk audit rejects", async () => {
  auditOut = await manage(auditRoot, "audit.mjs", "acme/skills", "--skill", "risky-skill");
  assert.equal(auditOut.status, 1);
});

test("medium risk is reported", () => {
  assertContains(auditOut.output, "medium");
});

test("warn status rejects despite safe risk", async () => {
  const result = await manage(auditRoot, "audit.mjs", "acme/skills", "--skill", "warn-skill");
  assert.equal(result.status, 1);
});

test("socket alerts reject", async () => {
  auditOut = await manage(auditRoot, "audit.mjs", "acme/skills", "--skill", "alerty-skill");
  assert.equal(auditOut.status, 1);
});

test("alert count is reported", () => {
  assertContains(auditOut.output, "3 alerts");
});

test("unknown verdict rejects by default", async () => {
  auditOut = await manage(auditRoot, "audit.mjs", "acme/skills", "--skill", "missing-skill");
  assert.equal(auditOut.status, 1);
});

test("unknown verdict is reported", () => {
  assertContains(auditOut.output, "unknown");
});

test("audit without --skill lists the source first", async () => {
  auditOut = await manage(auditRoot, "audit.mjs", "acme/skills");
  assertContains(auditOut.output, "clean-skill");
});

test("audit without --skill still reports risky", () => {
  assertContains(auditOut.output, "risky-skill");
});

test("audit --json is machine readable", async () => {
  const result = await manage(auditRoot, "audit.mjs", "acme/skills", "--skill", "clean-skill", "--json");
  assertContains(result.output, '"slug": "clean-skill"');
});

test("onUnknown allow passes unknown verdicts", async () => {
  writeFileSync(join(auditRoot, "skills-policy.jsonc"), '{ "audit": { "onUnknown": "allow", "exclude": ["acme/skills@risky-skill"] } }\n');
  const result = await manage(auditRoot, "audit.mjs", "acme/skills", "--skill", "missing-skill");
  assert.equal(result.status, 0);
});

test("audit exclusion passes a flagged skill", async () => {
  auditOut = await manage(auditRoot, "audit.mjs", "acme/skills", "--skill", "risky-skill");
  assert.equal(auditOut.status, 0);
});

test("exclusion is reported", () => {
  assertContains(auditOut.output, "excluded");
});

test("unknown risk with warn status still rejects", async () => {
  auditOut = await manage(auditRoot, "audit.mjs", "acme/skills", "--skill", "odd-skill");
  assert.equal(auditOut.status, 1);
});

test("unknown-risk warn is reported", () => {
  assertContains(auditOut.output, "warn");
});

// === find ====================================================================
let findRoot;
let findOut;

test("find passes", async () => {
  findRoot = makeRepo("find-repo");
  findOut = await manage(findRoot, "find.mjs", "clean");
  assert.equal(findOut.status, 0);
});

test("find names the source and slug", () => {
  assertContains(findOut.output, "acme/skills@clean-skill");
});

test("find reports installs and URL", () => {
  assertContains(findOut.output, "https://skills.sh/acme/skills/clean-skill");
});

test("find installs nothing", () => {
  assert.ok(!existsSync(join(findRoot, "skills-lock.json")));
});

test("find joins a multi-word query", async () => {
  findOut = await manage(findRoot, "find.mjs", "clean", "skill");
  assertContains(findOut.output, "clean-skill");
});

test("find --owner restricts results", async () => {
  findOut = await manage(findRoot, "find.mjs", "clean", "--owner", "other");
  assertContains(findOut.output, "other/skills@clean-skill");
});

test("find --owner excludes other owners", () => {
  assert.ok(!findOut.output.includes("acme/skills"));
});

test("find --json echoes the query", async () => {
  findOut = await manage(findRoot, "find.mjs", "clean", "--json");
  assertContains(findOut.output, '"query": "clean"');
});

test("find --json splits source and slug", () => {
  assertContains(findOut.output, '"source": "acme/skills"');
});

test("find --json carries the slug", () => {
  assertContains(findOut.output, '"skill": "clean-skill"');
});

test("find --json carries installs", () => {
  assertContains(findOut.output, '"installs": "10"');
});

test("find without a query is a usage error", async () => {
  const result = await manage(findRoot, "find.mjs");
  assert.equal(result.status, 2);
});

test("find with no matches rejects", async () => {
  findOut = await manage(findRoot, "find.mjs", "zzznonexistent");
  assert.equal(findOut.status, 1);
});

test("find with no matches is reported", () => {
  assertContains(findOut.output, "no skills found");
});

// === derive / list ===========================================================
let listRoot;
let listJson;
let listMarkdown;

test("list --json parses", async () => {
  listRoot = makeRepo("list-repo");
  writeText(join(listRoot, "skills/local-one/SKILL.md"), "---\nname: local-one\ndescription: x\n---\n");
  writeText(join(listRoot, "skills/group/nested-one/SKILL.md"), "---\nname: nested-one\ndescription: x\n---\n");
  writeText(join(listRoot, ".opencode/skills/oc-one/SKILL.md"), "---\nname: oc-one\ndescription: x\n---\n");
  writeText(join(listRoot, ".agents/skills/shared-one/SKILL.md"), "---\nname: shared-one\ndescription: x\n---\n");
  writeText(join(listRoot, ".agents/skills/inst-one/SKILL.md"), "---\nname: inst-one\ndescription: x\n---\n");
  writeFileSync(
    join(listRoot, "skills-lock.json"),
    '{ "version": 2, "skills": { "inst-one": { "source": "acme/skills", "sourceType": "github", "skillPath": "skills/inst-one/SKILL.md", "commit": "abc1234", "computedHash": "deadbeef", "installMode": "copy" } } }\n',
  );
  listJson = await manage(listRoot, "list.mjs", "--json");
  assertContains(listJson.output, '"inst-one"');
});

test("list shows lock source", () => {
  assertContains(listJson.output, '"source": "acme/skills"');
});

test("list authored includes skills root", () => {
  assertContains(listJson.output, '"id": "local-one"');
});

test("list authored includes grouped skill", () => {
  assertContains(listJson.output, '"id": "nested-one"');
});

test("list authored includes opencode root", () => {
  assertContains(listJson.output, '"id": "oc-one"');
});

test("list authored includes shared untracked", () => {
  assertContains(listJson.output, '"id": "shared-one"');
});

test("list --markdown has authored table", async () => {
  listMarkdown = await manage(listRoot, "list.mjs", "--markdown");
  assertContains(listMarkdown.output, "Authored skills");
});

test("list --markdown has installed table", () => {
  assertContains(listMarkdown.output, "Installed skills");
});

// === install =================================================================
let installRoot;
let installOut;
let collisionRoot;
let allowRoot;
let dirtyRoot;

test("unpinned install rejects", async () => {
  makeUpstream("acme", "skills", "v1", "ghost-skill");
  makeUpstream("other", "skills", "v1", "clean-skill");
  auditFixture["other/skills"] = { "clean-skill": structuredClone(auditFixture["acme/skills"]["clean-skill"]) };
  installRoot = makeRepo("install-repo");
  installOut = await manage(installRoot, "install.mjs", "acme/skills", "--skill", "clean-skill");
  assert.equal(installOut.status, 1);
});

test("unpinned rejection mentions pin", () => {
  assertContains(installOut.output, "pin");
});

test("unpinned install writes nothing", () => {
  assert.ok(!existsSync(join(installRoot, ".agents/skills/clean-skill")));
});

test("pinned clean install passes", async () => {
  installOut = await manage(installRoot, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  assert.equal(installOut.status, 0);
});

test("installed skill file exists", () => {
  assert.ok(isFile(join(installRoot, ".agents/skills/clean-skill/SKILL.md")));
});

test("lock records the install", () => {
  assertContains(readFileSync(join(installRoot, "skills-lock.json"), "utf8"), '"clean-skill"');
});

test("audit-flagged install rejects", async () => {
  commitAll(installRoot);
  installOut = await manage(installRoot, "install.mjs", "acme/skills@v1", "--skill", "risky-skill");
  assert.equal(installOut.status, 1);
});

test("audit rejection reports the risk", () => {
  assertContains(installOut.output, "medium");
});

test("audit-flagged skill was not written", () => {
  assert.ok(!existsSync(join(installRoot, ".agents/skills/risky-skill")));
});

test("different-source collision rejects", async () => {
  installOut = await manage(installRoot, "install.mjs", "other/skills@v1", "--skill", "clean-skill");
  assert.equal(installOut.status, 1);
});

test("collision is reported", () => {
  assertContains(installOut.output, "collision");
});

test("same-source reinstall passes", async () => {
  installOut = await manage(installRoot, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  assert.equal(installOut.status, 0);
});

test("unknown skill name rejects", async () => {
  commitAll(installRoot);
  installOut = await manage(installRoot, "install.mjs", "acme/skills@v1", "--skill", "nope-skill");
  assert.equal(installOut.status, 1);
});

test("unknown skill is named", () => {
  assertContains(installOut.output, "nope-skill");
});

test("unaudited skill rejects by default", async () => {
  installOut = await manage(installRoot, "install.mjs", "acme/skills@v1", "--skill", "ghost-skill");
  assert.equal(installOut.status, 1);
});

test("unaudited rejection mentions unknown", () => {
  assertContains(installOut.output, "unknown");
});

test("authored collision rejects", async () => {
  collisionRoot = makeRepo("collision-repo");
  writeText(join(collisionRoot, "skills/clean-skill/SKILL.md"), "---\nname: clean-skill\ndescription: authored mine\n---\n");
  commitAll(collisionRoot);
  installOut = await manage(collisionRoot, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  assert.equal(installOut.status, 1);
});

test("authored collision is reported", () => {
  assertContains(installOut.output, "collision");
});

test("authored skill untouched", () => {
  assertContains(readFileSync(join(collisionRoot, "skills/clean-skill/SKILL.md"), "utf8"), "authored mine");
});

test("allowlist rejects other sources", async () => {
  allowRoot = makeRepo("allowlist-repo");
  writeFileSync(join(allowRoot, "skills-policy.jsonc"), '{ "sources": { "allow": ["other/skills"] } }\n');
  installOut = await manage(allowRoot, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  assert.equal(installOut.status, 1);
});

test("allowlist rejection is reported", () => {
  assertContains(installOut.output, "allow");
});

test("onUnknown allow installs unaudited skill", async () => {
  writeFileSync(join(allowRoot, "skills-policy.jsonc"), '{ "audit": { "onUnknown": "allow" } }\n');
  installOut = await manage(allowRoot, "install.mjs", "acme/skills@v1", "--skill", "ghost-skill");
  assert.equal(installOut.status, 0);
});

test("dirty managed tree rejects install", async () => {
  dirtyRoot = makeRepo("dirty-repo");
  writeText(join(dirtyRoot, ".agents/skills/dirty-one/SKILL.md"), "---\nname: dirty-one\ndescription: x\n---\n");
  installOut = await manage(dirtyRoot, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  assert.equal(installOut.status, 1);
});

test("dirty rejection is reported", () => {
  assertContains(installOut.output, "dirty");
});

// === patch create / sync =====================================================
let patchRoot;
let patchOut;
let patchList;

test("patch create passes", async () => {
  patchRoot = makeRepo("patch-repo");
  await manage(patchRoot, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  commitAll(patchRoot);
  writeText(
    join(patchRoot, ".agents/skills/clean-skill/SKILL.md"),
    "---\nname: clean-skill\ndescription: upstream clean-skill skill\n---\n\n# clean-skill\n\nline ONE local\nline two\n",
  );
  writeText(join(patchRoot, ".agents/skills/clean-skill/notes.md"), "local notes\n");
  patchOut = await manage(patchRoot, "patch.mjs", "create", "clean-skill", "--reason", "Use local line one");
  assert.equal(patchOut.status, 0);
});

test("patch file created", () => {
  assert.ok(isFile(join(patchRoot, ".skills/patches/clean-skill/01-use-local-line-one.patch")));
});

test("patch registry records reason", () => {
  assertContains(readFileSync(join(patchRoot, ".skills/patches/registry.json"), "utf8"), "Use local line one");
});

test("patch diff carries repo paths", () => {
  assertContains(readFileSync(join(patchRoot, ".skills/patches/clean-skill/01-use-local-line-one.patch"), "utf8"), "a/.agents/skills/clean-skill/SKILL.md");
});

test("patch captures added file", () => {
  assertContains(readFileSync(join(patchRoot, ".skills/patches/clean-skill/01-use-local-line-one.patch"), "utf8"), "notes.md");
});

test("second patch create passes", async () => {
  writeText(join(patchRoot, ".agents/skills/clean-skill/extra.md"), "extra file\n");
  patchOut = await manage(patchRoot, "patch.mjs", "create", "clean-skill", "--reason", "Add extra file");
  assert.equal(patchOut.status, 0);
});

test("second patch is incremental", () => {
  assertContains(readFileSync(join(patchRoot, ".skills/patches/clean-skill/02-add-extra-file.patch"), "utf8"), "extra.md");
});

test("second patch does not recapture the first removal", () => {
  const diff = readFileSync(join(patchRoot, ".skills/patches/clean-skill/02-add-extra-file.patch"), "utf8");
  assert.ok(!/^-line one$/m.test(diff), "second patch should not contain the first patch's removal");
});

test("no-change patch is rejected", async () => {
  const result = await manage(patchRoot, "patch.mjs", "create", "clean-skill", "--reason", "Nothing");
  assertContains(result.output, "no changes");
});

test("patch list shows both patches", async () => {
  commitAll(patchRoot);
  patchList = await manage(patchRoot, "patch.mjs", "list");
  assertContains(patchList.output, "02-add-extra-file.patch");
});

test("patch list shows reasons", () => {
  assertContains(patchList.output, "Use local line one");
});

test("sync passes on a clean patched tree", async () => {
  const result = await manage(patchRoot, "sync.mjs", "clean-skill");
  assert.equal(result.status, 0);
});

test("sync keeps the local edit", () => {
  assertContains(readFileSync(join(patchRoot, ".agents/skills/clean-skill/SKILL.md"), "utf8"), "line ONE local");
});

test("sync keeps the added file", () => {
  assert.ok(isFile(join(patchRoot, ".agents/skills/clean-skill/notes.md")));
});

test("patch remove passes", async () => {
  patchOut = await manage(patchRoot, "patch.mjs", "remove", "clean-skill", "1");
  assert.equal(patchOut.status, 0);
});

test("patch remove unapplies that patch", () => {
  assertContains(readFileSync(join(patchRoot, ".agents/skills/clean-skill/SKILL.md"), "utf8"), "line one");
});

test("patch remove keeps the independent later patch", () => {
  assert.ok(isFile(join(patchRoot, ".agents/skills/clean-skill/extra.md")));
});

test("patch remove drops the registry entry", () => {
  assertContains(readFileSync(join(patchRoot, ".skills/patches/registry.json"), "utf8"), "02-add-extra-file.patch");
});

test("sync passes after patch removal", async () => {
  commitAll(patchRoot);
  const result = await manage(patchRoot, "sync.mjs", "clean-skill");
  assert.equal(result.status, 0);
});

test("sync rejects a drifted tree", async () => {
  const driftRoot = makeRepo("drift-repo");
  await manage(driftRoot, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  commitAll(driftRoot);
  editText(join(driftRoot, ".agents/skills/clean-skill/SKILL.md"), "line one", "line ONE local");
  await manage(driftRoot, "patch.mjs", "create", "clean-skill", "--reason", "Local line");
  commitAll(driftRoot);
  editText(join(driftRoot, ".agents/skills/clean-skill/SKILL.md"), "line ONE local", "tampered line");
  commitAll(driftRoot);
  const result = await manage(driftRoot, "sync.mjs", "clean-skill");
  assert.equal(result.status, 1);
});

test("drifted tree is left as committed", () => {
  assertContains(readFileSync(join(ws.path("drift-repo"), ".agents/skills/clean-skill/SKILL.md"), "utf8"), "tampered line");
});

let syncDriftRoot;
let syncDriftOut;

test("sync rejects drift outside patch hunks", async () => {
  syncDriftRoot = makeRepo("sync-drift-repo");
  await manage(syncDriftRoot, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  commitAll(syncDriftRoot);
  editText(join(syncDriftRoot, ".agents/skills/clean-skill/SKILL.md"), "line two", "line two local");
  await manage(syncDriftRoot, "patch.mjs", "create", "clean-skill", "--reason", "Local line two");
  commitAll(syncDriftRoot);
  writeText(join(syncDriftRoot, ".agents/skills/clean-skill/drift-extra.md"), "drift\n");
  commitAll(syncDriftRoot);
  syncDriftOut = await manage(syncDriftRoot, "sync.mjs", "clean-skill");
  assert.equal(syncDriftOut.status, 1);
});

test("outside-hunk drift is reported", () => {
  assertContains(syncDriftOut.output, "differs from pristine");
});

test("outside-hunk drift survives rollback", () => {
  assert.ok(isFile(join(syncDriftRoot, ".agents/skills/clean-skill/drift-extra.md")));
});

test("sync passes once drift is removed", async () => {
  rmSync(join(syncDriftRoot, ".agents/skills/clean-skill/drift-extra.md"), { force: true });
  commitAll(syncDriftRoot);
  const result = await manage(syncDriftRoot, "sync.mjs", "clean-skill");
  assert.equal(result.status, 0);
});

let binaryRoot;
let binaryOut;

test("binary patch rejects", async () => {
  binaryRoot = makeRepo("binary-repo");
  await manage(binaryRoot, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  commitAll(binaryRoot);
  writeFileSync(
    join(binaryRoot, ".agents/skills/clean-skill/blob.bin"),
    Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from("binary")]),
  );
  binaryOut = await manage(binaryRoot, "patch.mjs", "create", "clean-skill", "--reason", "Add blob");
  assert.equal(binaryOut.status, 1);
});

test("binary rejection is reported", () => {
  assertContains(binaryOut.output, "binary");
});

test("patching an authored skill rejects", async () => {
  rmSync(join(binaryRoot, ".agents/skills/clean-skill/blob.bin"), { force: true });
  writeText(join(binaryRoot, "skills/mine/SKILL.md"), "---\nname: mine\ndescription: authored\n---\n");
  binaryOut = await manage(binaryRoot, "patch.mjs", "create", "mine", "--reason", "Nope");
  assert.equal(binaryOut.status, 1);
});

test("authored rejection is reported", () => {
  assertContains(binaryOut.output, "authored");
});

test("patch create without reason is a usage error", async () => {
  const result = await manage(binaryRoot, "patch.mjs", "create", "clean-skill");
  assert.equal(result.status, 2);
});

// === update ==================================================================
let updateRoot;
let updateOut;

test("update passes with independent patch", async () => {
  makeUpstream("acme", "skills", "v2", "clean-skill", "ghost-skill");
  editText(join(upstream, "acme--skills/v2/skills/clean-skill/SKILL.md"), "line six", "line six upstream");
  updateRoot = makeRepo("update-repo");
  await manage(updateRoot, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  commitAll(updateRoot);
  editText(join(updateRoot, ".agents/skills/clean-skill/SKILL.md"), "line two", "line two local");
  await manage(updateRoot, "patch.mjs", "create", "clean-skill", "--reason", "Local line two");
  commitAll(updateRoot);
  updateOut = await manage(updateRoot, "update.mjs", "clean-skill");
  assert.equal(updateOut.status, 0);
});

test("update takes upstream line", () => {
  assertContains(readFileSync(join(updateRoot, ".agents/skills/clean-skill/SKILL.md"), "utf8"), "line six upstream");
});

test("update reapplies local patch", () => {
  assertContains(readFileSync(join(updateRoot, ".agents/skills/clean-skill/SKILL.md"), "utf8"), "line two local");
});

test("update moves the lock commit", () => {
  assertContains(readFileSync(join(updateRoot, "skills-lock.json"), "utf8"), '"commit": "v2"');
});

let conflictRoot;
let conflictOut;

test("conflicting update rejects", async () => {
  makeUpstream("acme", "skills", "v3", "clean-skill", "ghost-skill");
  editText(join(upstream, "acme--skills/v3/skills/clean-skill/SKILL.md"), "line one", "line one upstream");
  conflictRoot = makeRepo("conflict-repo");
  await manage(conflictRoot, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  commitAll(conflictRoot);
  editText(join(conflictRoot, ".agents/skills/clean-skill/SKILL.md"), "line one", "line one local conflict");
  await manage(conflictRoot, "patch.mjs", "create", "clean-skill", "--reason", "Local line one");
  commitAll(conflictRoot);
  conflictOut = await manage(conflictRoot, "update.mjs", "clean-skill");
  assert.equal(conflictOut.status, 1);
});

test("conflict names the patch", () => {
  assertContains(conflictOut.output, "01-local-line-one.patch");
});

test("conflict rolls back the tree", () => {
  assertContains(readFileSync(join(conflictRoot, ".agents/skills/clean-skill/SKILL.md"), "utf8"), "line one local conflict");
});

test("conflict rolls back the lock", () => {
  assertContains(readFileSync(join(conflictRoot, "skills-lock.json"), "utf8"), '"commit": "v1"');
});

let updateAuditOut;

test("update audit gate rejects unknown verdict", async () => {
  const updateAuditRoot = makeRepo("update-audit-repo");
  writeFileSync(join(updateAuditRoot, "skills-policy.jsonc"), '{ "audit": { "onUnknown": "allow" } }\n');
  await manage(updateAuditRoot, "install.mjs", "acme/skills@v1", "--skill", "ghost-skill");
  commitAll(updateAuditRoot);
  writeFileSync(join(updateAuditRoot, "skills-policy.jsonc"), "{}\n");
  commitAll(updateAuditRoot);
  editText(join(upstream, "acme--skills/v2/skills/ghost-skill/SKILL.md"), "line one", "line one upstream");
  updateAuditOut = await manage(updateAuditRoot, "update.mjs", "ghost-skill");
  assert.equal(updateAuditOut.status, 1);
});

test("update audit gate reports unknown", () => {
  assertContains(updateAuditOut.output, "unknown");
});

test("update audit gate leaves lock untouched", () => {
  assertContains(readFileSync(join(ws.path("update-audit-repo"), "skills-lock.json"), "utf8"), '"commit": "v1"');
});

// === remove ==================================================================
let removeRoot;
let removeOut;

test("removing an authored skill rejects", async () => {
  removeRoot = makeRepo("remove-repo");
  await manage(removeRoot, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  commitAll(removeRoot);
  editText(join(removeRoot, ".agents/skills/clean-skill/SKILL.md"), "line two", "line two local");
  await manage(removeRoot, "patch.mjs", "create", "clean-skill", "--reason", "Local line two");
  writeText(join(removeRoot, "skills/mine/SKILL.md"), "---\nname: mine\ndescription: authored\n---\n");
  commitAll(removeRoot);
  removeOut = await manage(removeRoot, "remove.mjs", "mine");
  assert.equal(removeOut.status, 1);
});

test("authored removal rejection is reported", () => {
  assertContains(removeOut.output, "authored");
});

test("authored skill remains", () => {
  assert.ok(isFile(join(removeRoot, "skills/mine/SKILL.md")));
});

test("remove installed passes", async () => {
  removeOut = await manage(removeRoot, "remove.mjs", "clean-skill");
  assert.equal(removeOut.status, 0);
});

test("installed folder removed", () => {
  assert.ok(!existsSync(join(removeRoot, ".agents/skills/clean-skill")));
});

test("lock entry removed", () => {
  assertContains(readFileSync(join(removeRoot, "skills-lock.json"), "utf8"), '"skills": {}');
});

test("patch directory removed", () => {
  assert.ok(!existsSync(join(removeRoot, ".skills/patches/clean-skill")));
});

test("patch registry entry removed", () => {
  assertContains(readFileSync(join(removeRoot, ".skills/patches/registry.json"), "utf8"), '"patches": {}');
});

test("removing an unknown skill rejects", async () => {
  removeOut = await manage(removeRoot, "remove.mjs", "nosuch-skill");
  assert.equal(removeOut.status, 1);
});

let orphanRoot;
let orphanOut;

test("orphan patch cleanup passes", async () => {
  orphanRoot = makeRepo("orphan-repo");
  writeFileSync(join(orphanRoot, "skills-policy.jsonc"), '{ "audit": { "onUnknown": "allow" } }\n');
  await manage(orphanRoot, "install.mjs", "acme/skills@v1", "--skill", "ghost-skill");
  commitAll(orphanRoot);
  editText(join(orphanRoot, ".agents/skills/ghost-skill/SKILL.md"), "line two", "line two local");
  await manage(orphanRoot, "patch.mjs", "create", "ghost-skill", "--reason", "Local line");
  commitAll(orphanRoot);
  rmSync(join(orphanRoot, ".agents/skills/ghost-skill"), { recursive: true, force: true });
  editLock(orphanRoot, (lock) => { delete lock.skills["ghost-skill"]; });
  commitAll(orphanRoot);
  orphanOut = await manage(orphanRoot, "remove.mjs", "ghost-skill");
  assert.equal(orphanOut.status, 0);
});

test("orphan cleanup is reported", () => {
  assertContains(orphanOut.output, "already absent");
});

test("orphan patch directory removed", () => {
  assert.ok(!existsSync(join(orphanRoot, ".skills/patches/ghost-skill")));
});

// === verify ==================================================================
let verifyRoot;
let verifyOut;

test("verify passes on a coherent tree", async () => {
  verifyRoot = makeRepo("verify-repo");
  writeText(join(verifyRoot, "skills/local-one/SKILL.md"), "---\nname: local-one\ndescription: authored\n---\n");
  await manage(verifyRoot, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  commitAll(verifyRoot);
  editText(join(verifyRoot, ".agents/skills/clean-skill/SKILL.md"), "line two", "line two local");
  await manage(verifyRoot, "patch.mjs", "create", "clean-skill", "--reason", "Local line two");
  writeText(join(verifyRoot, "catalog.md"), "# Skills\n\n- `local-one` authored\n- `clean-skill` installed\n");
  commitAll(verifyRoot);
  verifyOut = await manage(verifyRoot, "verify.mjs");
  assert.equal(verifyOut.status, 0);
});

test("verify reports ok", () => {
  assertContains(verifyOut.output, "ok");
});

test("verify --json reports ok", async () => {
  const result = await manage(verifyRoot, "verify.mjs", "--json");
  assertContains(result.output, '"ok": true');
});

test("verify rejects patch drift", async () => {
  editText(join(verifyRoot, ".agents/skills/clean-skill/SKILL.md"), "line two local", "tampered");
  verifyOut = await manage(verifyRoot, "verify.mjs");
  assert.equal(verifyOut.status, 1);
});

test("patch drift is reported", () => {
  assertContains(verifyOut.output, "patch");
});

test("verify rejects orphan patch files", async () => {
  git(verifyRoot, ["checkout", "--", ".agents"]);
  writeText(join(verifyRoot, ".skills/patches/clean-skill/99-orphan.patch"), "orphan\n");
  verifyOut = await manage(verifyRoot, "verify.mjs");
  assert.equal(verifyOut.status, 1);
});

test("orphan patch is reported", () => {
  assertContains(verifyOut.output, "orphan");
});

test("verify rejects duplicate authored IDs", async () => {
  rmSync(join(verifyRoot, ".skills/patches/clean-skill/99-orphan.patch"), { force: true });
  writeText(join(verifyRoot, ".opencode/skills/local-one/SKILL.md"), "---\nname: local-one\ndescription: duplicate authored\n---\n");
  verifyOut = await manage(verifyRoot, "verify.mjs");
  assert.equal(verifyOut.status, 1);
});

test("duplicate authored is reported", () => {
  assertContains(verifyOut.output, "duplicate authored");
});

test("verify rejects a missing pin", async () => {
  rmSync(join(verifyRoot, ".opencode/skills/local-one"), { recursive: true, force: true });
  editLock(verifyRoot, (lock) => { delete lock.skills["clean-skill"].commit; });
  verifyOut = await manage(verifyRoot, "verify.mjs");
  assert.equal(verifyOut.status, 1);
});

test("missing pin is reported", () => {
  assertContains(verifyOut.output, "commit");
});

test("verify rejects a missing installed folder", async () => {
  git(verifyRoot, ["checkout", "--", "skills-lock.json"]);
  rmSync(join(verifyRoot, ".agents/skills/clean-skill"), { recursive: true, force: true });
  const result = await manage(verifyRoot, "verify.mjs");
  assert.equal(result.status, 1);
});

let auditBackup;

test("verify --online rejects a newly flagged skill", async () => {
  git(verifyRoot, ["checkout", "--", ".agents"]);
  auditBackup = structuredClone(auditFixture);
  auditFixture["acme/skills"]["clean-skill"].snyk.risk = "high";
  verifyOut = await manage(verifyRoot, "verify.mjs", "--online");
  assert.equal(verifyOut.status, 1);
});

test("online audit rejection is reported", () => {
  assertContains(verifyOut.output, "high");
});

test("verify --online passes clean skills", async () => {
  auditFixture = structuredClone(auditBackup);
  const result = await manage(verifyRoot, "verify.mjs", "--online");
  assert.equal(result.status, 0);
});

// === baseline ================================================================
makeUpstream("baseline", "skills", "v1", "alpha-skill", "beta-skill");
let baselineRoot;
let baselineOut;

test("baseline captures pre-existing edit as a numbered patch", async () => {
  baselineRoot = makeRepo("baseline-repo");
  cliInstall(baselineRoot, "baseline/skills@v1", "alpha-skill", "beta-skill");
  commitAll(baselineRoot);
  editText(join(baselineRoot, ".agents/skills/alpha-skill/SKILL.md"), "line two", "line two local");
  baselineOut = await manage(baselineRoot, "baseline.mjs");
  assert.equal(baselineOut.status, 0, baselineOut.output);
  const file = join(baselineRoot, ".skills/patches/alpha-skill/01-pre-existing-local-changes-baseline.patch");
  assert.ok(isFile(file));
  const patch = readFileSync(file, "utf8");
  assertContains(patch, "a/.agents/skills/alpha-skill/SKILL.md");
  assertContains(patch, "+line two local");
  const registry = readFileSync(join(baselineRoot, ".skills/patches/registry.json"), "utf8");
  assertContains(registry, "01-pre-existing-local-changes-baseline.patch");
  assertContains(registry, "pre-existing local changes (baseline)");
  assertContains(baselineOut.output, "created alpha-skill/01-pre-existing-local-changes-baseline.patch for alpha-skill");
  assertContains(baselineOut.output, "unchanged beta-skill");
  assert.ok(!existsSync(join(baselineRoot, ".skills/patches/beta-skill")));
});

test("baseline limits scope and accepts a reason override", async () => {
  const root = makeRepo("baseline-reason-repo");
  cliInstall(root, "baseline/skills@v1", "alpha-skill", "beta-skill");
  commitAll(root);
  editText(join(root, ".agents/skills/alpha-skill/SKILL.md"), "line two", "line two alpha");
  editText(join(root, ".agents/skills/beta-skill/SKILL.md"), "line two", "line two beta");
  commitAll(root);
  const result = await manage(root, "baseline.mjs", "alpha-skill", "--reason", "Vendor carry-over");
  assert.equal(result.status, 0, result.output);
  assert.ok(isFile(join(root, ".skills/patches/alpha-skill/01-vendor-carry-over.patch")));
  assertContains(readFileSync(join(root, ".skills/patches/registry.json"), "utf8"), "Vendor carry-over");
  assert.ok(!existsSync(join(root, ".skills/patches/beta-skill")));
  assert.ok(!result.output.includes("beta-skill"));
});

test("baseline appends incrementally and re-runs as a no-op", async () => {
  const root = makeRepo("baseline-append-repo");
  cliInstall(root, "baseline/skills@v1", "alpha-skill");
  commitAll(root);
  editText(join(root, ".agents/skills/alpha-skill/SKILL.md"), "line two", "line two existing");
  const created = await manage(root, "patch.mjs", "create", "alpha-skill", "--reason", "Existing local fix");
  assert.equal(created.status, 0, created.output);
  editText(join(root, ".agents/skills/alpha-skill/SKILL.md"), "line four", "line four added");
  const first = await manage(root, "baseline.mjs");
  assert.equal(first.status, 0, first.output);
  const patchFile = join(root, ".skills/patches/alpha-skill/02-pre-existing-local-changes-baseline.patch");
  assert.ok(isFile(patchFile));
  const patch = readFileSync(patchFile, "utf8");
  assertContains(patch, "+line four added");
  assert.ok(!/^[-+]line two/m.test(patch), "incremental patch must not recapture the existing patch");
  assert.ok(isFile(join(root, ".skills/patches/alpha-skill/01-existing-local-fix.patch")));
  const registryBefore = readFileSync(join(root, ".skills/patches/registry.json"), "utf8");
  const registry = JSON.parse(registryBefore);
  assert.deepEqual(registry.patches["alpha-skill"].map((entry) => entry.file), [
    "alpha-skill/01-existing-local-fix.patch",
    "alpha-skill/02-pre-existing-local-changes-baseline.patch",
  ]);
  assert.deepEqual(registry.patches["alpha-skill"].map((entry) => entry.reason), [
    "Existing local fix",
    "pre-existing local changes (baseline)",
  ]);
  const second = await manage(root, "baseline.mjs");
  assert.equal(second.status, 0, second.output);
  assertContains(second.output, "unchanged alpha-skill");
  assert.ok(!existsSync(join(root, ".skills/patches/alpha-skill/03-pre-existing-local-changes-baseline.patch")));
  assert.equal(readFileSync(join(root, ".skills/patches/registry.json"), "utf8"), registryBefore);
});

test("baseline does not write anything when no skill changed", async () => {
  const root = makeRepo("baseline-noop-repo");
  cliInstall(root, "baseline/skills@v1", "alpha-skill");
  commitAll(root);
  const result = await manage(root, "baseline.mjs");
  assert.equal(result.status, 0, result.output);
  assertContains(result.output, "unchanged alpha-skill");
  assert.ok(!existsSync(join(root, ".skills")));
});

test("baseline rejects dirty managed paths outside its targets", async () => {
  const root = makeRepo("baseline-dirty-repo");
  cliInstall(root, "baseline/skills@v1", "alpha-skill", "beta-skill");
  commitAll(root);
  editText(join(root, ".agents/skills/alpha-skill/SKILL.md"), "line two", "line two alpha");
  editText(join(root, ".agents/skills/beta-skill/SKILL.md"), "line two", "line two beta");
  editLock(root, (lock) => { lock.skills["beta-skill"].ref = "v1"; });
  const lockDirty = await manage(root, "baseline.mjs", "alpha-skill");
  assert.equal(lockDirty.status, 1);
  assertContains(lockDirty.output, "skills-lock.json");
  assert.ok(!existsSync(join(root, ".skills/patches/alpha-skill")));
  git(root, ["checkout", "--", "skills-lock.json"]);
  const outOfScope = await manage(root, "baseline.mjs", "alpha-skill");
  assert.equal(outOfScope.status, 1);
  assertContains(outOfScope.output, "beta-skill");
  assert.ok(!existsSync(join(root, ".skills/patches/alpha-skill")));
});

test("baseline rejects a lock entry without a commit", async () => {
  const root = makeRepo("baseline-no-commit-repo");
  cliInstall(root, "baseline/skills@v1", "alpha-skill");
  commitAll(root);
  editLock(root, (lock) => { delete lock.skills["alpha-skill"].commit; });
  commitAll(root);
  editText(join(root, ".agents/skills/alpha-skill/SKILL.md"), "line two", "line two local");
  const result = await manage(root, "baseline.mjs");
  assert.equal(result.status, 1);
  assertContains(result.output, "commit");
  assert.ok(!existsSync(join(root, ".skills/patches/alpha-skill")));
});

test("baseline rejects a missing installed folder", async () => {
  const root = makeRepo("baseline-missing-folder-repo");
  cliInstall(root, "baseline/skills@v1", "alpha-skill");
  commitAll(root);
  rmSync(join(root, ".agents/skills/alpha-skill"), { recursive: true, force: true });
  const result = await manage(root, "baseline.mjs");
  assert.equal(result.status, 1);
  assertContains(result.output, "missing");
  assert.ok(!existsSync(join(root, ".skills/patches/alpha-skill")));
});

test("baseline rejects orphan and missing registered patch files", async () => {
  const orphanRoot = makeRepo("baseline-orphan-file-repo");
  cliInstall(orphanRoot, "baseline/skills@v1", "alpha-skill");
  commitAll(orphanRoot);
  editText(join(orphanRoot, ".agents/skills/alpha-skill/SKILL.md"), "line two", "line two local");
  writeText(join(orphanRoot, ".skills/patches/alpha-skill/99-orphan.patch"), "dummy\n");
  const orphanOut = await manage(orphanRoot, "baseline.mjs");
  assert.equal(orphanOut.status, 1);
  assertContains(orphanOut.output, "99-orphan.patch");
  assert.ok(!existsSync(join(orphanRoot, ".skills/patches/alpha-skill/01-pre-existing-local-changes-baseline.patch")));
  assert.ok(!isFile(join(orphanRoot, ".skills/patches/registry.json")));

  const missingRoot = makeRepo("baseline-missing-file-repo");
  cliInstall(missingRoot, "baseline/skills@v1", "alpha-skill");
  commitAll(missingRoot);
  editText(join(missingRoot, ".agents/skills/alpha-skill/SKILL.md"), "line two", "line two existing");
  await manage(missingRoot, "patch.mjs", "create", "alpha-skill", "--reason", "Existing local fix");
  commitAll(missingRoot);
  rmSync(join(missingRoot, ".skills/patches/alpha-skill/01-existing-local-fix.patch"), { force: true });
  commitAll(missingRoot);
  editText(join(missingRoot, ".agents/skills/alpha-skill/SKILL.md"), "line four", "line four added");
  const missingOut = await manage(missingRoot, "baseline.mjs");
  assert.equal(missingOut.status, 1);
  assertContains(missingOut.output, "missing");
  assertContains(missingOut.output, "01-existing-local-fix.patch");
  assert.ok(!existsSync(join(missingRoot, ".skills/patches/alpha-skill/02-pre-existing-local-changes-baseline.patch")));
});

test("baseline rejects patch registry entries for non-installed skills", async () => {
  const root = makeRepo("baseline-orphan-registry-repo");
  cliInstall(root, "baseline/skills@v1", "alpha-skill");
  commitAll(root);
  editText(join(root, ".agents/skills/alpha-skill/SKILL.md"), "line two", "line two local");
  writeText(join(root, ".skills/patches/ghost-skill/01-ghost.patch"), "dummy\n");
  writeFileSync(join(root, ".skills/patches/registry.json"), `${JSON.stringify({
    version: 1,
    patches: { "ghost-skill": [{ file: "ghost-skill/01-ghost.patch", reason: "ghost" }] },
  }, null, 2)}\n`);
  const result = await manage(root, "baseline.mjs");
  assert.equal(result.status, 1);
  assertContains(result.output, "ghost-skill");
  assert.ok(!existsSync(join(root, ".skills/patches/alpha-skill")));
});

test("baseline rolls back partial writes on failure", async () => {
  const root = makeRepo("baseline-rollback-repo");
  cliInstall(root, "baseline/skills@v1", "alpha-skill", "beta-skill");
  commitAll(root);
  editText(join(root, ".agents/skills/alpha-skill/SKILL.md"), "line two", "line two existing");
  await manage(root, "patch.mjs", "create", "alpha-skill", "--reason", "Existing local fix");
  commitAll(root);
  editText(join(root, ".agents/skills/alpha-skill/SKILL.md"), "line four", "line four added");
  editText(join(root, ".agents/skills/beta-skill/SKILL.md"), "line two", "line two beta");
  writeText(join(root, ".skills/patches/beta-skill"), "block directory creation\n");
  const registryBefore = readFileSync(join(root, ".skills/patches/registry.json"), "utf8");
  const result = await manage(root, "baseline.mjs");
  assert.equal(result.status, 1);
  assertContains(result.output, "beta-skill");
  assert.ok(!existsSync(join(root, ".skills/patches/alpha-skill/02-pre-existing-local-changes-baseline.patch")));
  assert.ok(isFile(join(root, ".skills/patches/alpha-skill/01-existing-local-fix.patch")));
  assert.equal(readFileSync(join(root, ".skills/patches/registry.json"), "utf8"), registryBefore);
});

test("baseline rejects unknown or authored skill IDs", async () => {
  const root = makeRepo("baseline-selection-repo");
  cliInstall(root, "baseline/skills@v1", "alpha-skill");
  writeText(join(root, "skills/mine/SKILL.md"), "---\nname: mine\ndescription: authored\n---\n");
  commitAll(root);
  const unknown = await manage(root, "baseline.mjs", "nosuch-skill");
  assert.equal(unknown.status, 1);
  assertContains(unknown.output, "unknown");
  assert.ok(!existsSync(join(root, ".skills/patches")));
  const authored = await manage(root, "baseline.mjs", "mine");
  assert.equal(authored.status, 1);
  assertContains(authored.output, "authored");
  assert.ok(!existsSync(join(root, ".skills/patches")));
});

test("baseline rejects binary changes without writing patches", async () => {
  const root = makeRepo("baseline-binary-repo");
  cliInstall(root, "baseline/skills@v1", "alpha-skill");
  commitAll(root);
  writeFileSync(join(root, ".agents/skills/alpha-skill/blob.bin"), Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from("binary")]));
  const result = await manage(root, "baseline.mjs");
  assert.equal(result.status, 1);
  assertContains(result.output, "binary");
  assert.ok(!existsSync(join(root, ".skills/patches")));
});

test("baseline rejects malformed registries and inapplicable registered patches", async () => {
  const malformedRoot = makeRepo("baseline-malformed-registry-repo");
  cliInstall(malformedRoot, "baseline/skills@v1", "alpha-skill");
  commitAll(malformedRoot);
  writeText(join(malformedRoot, ".skills/patches/registry.json"), "{ not json\n");
  const malformed = await manage(malformedRoot, "baseline.mjs");
  assert.notEqual(malformed.status, 0);
  assertContains(malformed.output, "registry.json");

  const inapplicableRoot = makeRepo("baseline-inapplicable-patch-repo");
  cliInstall(inapplicableRoot, "baseline/skills@v1", "alpha-skill");
  commitAll(inapplicableRoot);
  editText(join(inapplicableRoot, ".agents/skills/alpha-skill/SKILL.md"), "line two", "line two existing");
  await manage(inapplicableRoot, "patch.mjs", "create", "alpha-skill", "--reason", "Existing local fix");
  writeFileSync(
    join(inapplicableRoot, ".skills/patches/alpha-skill/01-existing-local-fix.patch"),
    "--- a/.agents/skills/alpha-skill/SKILL.md\n+++ b/.agents/skills/alpha-skill/SKILL.md\n@@ -1,2 +1,2 @@\n-missing line\n+replacement\n",
  );
  editText(join(inapplicableRoot, ".agents/skills/alpha-skill/SKILL.md"), "line four", "line four added");
  const inapplicable = await manage(inapplicableRoot, "baseline.mjs");
  assert.equal(inapplicable.status, 1);
  assertContains(inapplicable.output, "01-existing-local-fix.patch");
  assert.ok(!existsSync(join(inapplicableRoot, ".skills/patches/alpha-skill/02-pre-existing-local-changes-baseline.patch")));
});

test("baseline orders skills deterministically, leaves state intact, and passes verify", async () => {
  const root = makeRepo("baseline-multi-repo");
  cliInstall(root, "baseline/skills@v1", "alpha-skill", "beta-skill");
  commitAll(root);
  editText(join(root, ".agents/skills/alpha-skill/SKILL.md"), "line two", "line two alpha");
  editText(join(root, ".agents/skills/beta-skill/SKILL.md"), "line two", "line two beta");
  const lockBefore = readFileSync(join(root, "skills-lock.json"), "utf8");
  const alphaBefore = readFileSync(join(root, ".agents/skills/alpha-skill/SKILL.md"), "utf8");
  const betaBefore = readFileSync(join(root, ".agents/skills/beta-skill/SKILL.md"), "utf8");
  const result = await manage(root, "baseline.mjs");
  assert.equal(result.status, 0, result.output);
  assert.ok(result.output.indexOf("created alpha-skill/") < result.output.indexOf("created beta-skill/"));
  assert.ok(isFile(join(root, ".skills/patches/alpha-skill/01-pre-existing-local-changes-baseline.patch")));
  assert.ok(isFile(join(root, ".skills/patches/beta-skill/01-pre-existing-local-changes-baseline.patch")));
  assert.equal(readFileSync(join(root, "skills-lock.json"), "utf8"), lockBefore);
  assert.equal(readFileSync(join(root, ".agents/skills/alpha-skill/SKILL.md"), "utf8"), alphaBefore);
  assert.equal(readFileSync(join(root, ".agents/skills/beta-skill/SKILL.md"), "utf8"), betaBefore);
  const verify = await manage(root, "verify.mjs");
  assert.equal(verify.status, 0, verify.output);
});
