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
import { rollbackNewPaths } from "../skills/manage-skills/scripts/lib/repo.mjs";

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
function defaultAuditFixture() {
  const at = "2026-12-12T00:00:00Z";
  const clean = {
    ath: { risk: "safe", analyzedAt: at },
    socket: { risk: "safe", alerts: 0, score: 90, analyzedAt: at },
    snyk: { risk: "low", analyzedAt: at },
  };
  return {
    "acme/skills": {
      "clean-skill": structuredClone(clean),
      "risky-skill": {
        ath: { risk: "safe", analyzedAt: at },
        socket: { risk: "safe", alerts: 0, analyzedAt: at },
        snyk: { risk: "medium", analyzedAt: at },
      },
      "warn-skill": {
        ath: { risk: "safe", status: "warn", analyzedAt: at },
        socket: { risk: "safe", alerts: 0, analyzedAt: at },
        snyk: { risk: "low", analyzedAt: at },
      },
      "alerty-skill": {
        ath: { risk: "safe", analyzedAt: at },
        socket: { risk: "low", alerts: 3, analyzedAt: at },
        snyk: { risk: "low", analyzedAt: at },
      },
      "odd-skill": {
        ath: { risk: "unknown", status: "warn", analyzedAt: at },
        socket: { risk: "safe", alerts: 0, analyzedAt: at },
        snyk: { risk: "low", analyzedAt: at },
      },
    },
    "other/skills": { "clean-skill": structuredClone(clean) },
  };
}
let auditFixture = defaultAuditFixture();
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

// === shared fixtures and scenario helpers ====================================
makeUpstream("acme", "skills", "v1", "clean-skill", "risky-skill", "warn-skill", "alerty-skill", "ghost-skill");
makeUpstream("other", "skills", "v1", "clean-skill");
makeUpstream("baseline", "skills", "v1", "alpha-skill", "beta-skill");

function makeListRepo(name) {
  const root = makeRepo(name);
  writeText(join(root, "skills/local-one/SKILL.md"), "---\nname: local-one\ndescription: x\n---\n");
  writeText(join(root, "skills/group/nested-one/SKILL.md"), "---\nname: nested-one\ndescription: x\n---\n");
  writeText(join(root, ".opencode/skills/oc-one/SKILL.md"), "---\nname: oc-one\ndescription: x\n---\n");
  writeText(join(root, ".agents/skills/shared-one/SKILL.md"), "---\nname: shared-one\ndescription: x\n---\n");
  writeText(join(root, ".agents/skills/inst-one/SKILL.md"), "---\nname: inst-one\ndescription: x\n---\n");
  writeFileSync(
    join(root, "skills-lock.json"),
    '{ "version": 2, "skills": { "inst-one": { "source": "acme/skills", "sourceType": "github", "skillPath": "skills/inst-one/SKILL.md", "commit": "abc1234", "computedHash": "deadbeef", "installMode": "copy" } } }\n',
  );
  return root;
}

async function makePatchRepo(name) {
  const root = makeRepo(name);
  const installed = await manage(root, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  assert.equal(installed.status, 0, installed.output);
  commitAll(root);
  writeText(
    join(root, ".agents/skills/clean-skill/SKILL.md"),
    "---\nname: clean-skill\ndescription: upstream clean-skill skill\n---\n\n# clean-skill\n\nline ONE local\nline two\n",
  );
  writeText(join(root, ".agents/skills/clean-skill/notes.md"), "local notes\n");
  const created = await manage(root, "patch.mjs", "create", "clean-skill", "--reason", "Use local line one");
  assert.equal(created.status, 0, created.output);
  return root;
}

async function addSecondPatch(root) {
  writeText(join(root, ".agents/skills/clean-skill/extra.md"), "extra file\n");
  const created = await manage(root, "patch.mjs", "create", "clean-skill", "--reason", "Add extra file");
  assert.equal(created.status, 0, created.output);
}

async function makeVerifyRepo(name) {
  const root = makeRepo(name);
  writeText(join(root, "skills/local-one/SKILL.md"), "---\nname: local-one\ndescription: authored\n---\n");
  const installed = await manage(root, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  assert.equal(installed.status, 0, installed.output);
  commitAll(root);
  editText(join(root, ".agents/skills/clean-skill/SKILL.md"), "line two", "line two local");
  const patched = await manage(root, "patch.mjs", "create", "clean-skill", "--reason", "Local line two");
  assert.equal(patched.status, 0, patched.output);
  writeText(join(root, "catalog.md"), "# Skills\n\n- `local-one` authored\n- `clean-skill` installed\n");
  commitAll(root);
  return root;
}

// === init / policy ===========================================================
test("init scaffolds policy defaults and empty patch registry", async () => {
  const root = makeRepo("init-repo");
  const out = await manage(root, "init.mjs");
  assert.equal(out.status, 0, out.output);
  assertContains(out.output, "initialized");
  assert.ok(existsSync(join(root, "skills-policy.jsonc")));
  assertContains(readFileSync(join(root, "skills-policy.jsonc"), "utf8"), '"patchDir"');
  assertContains(readFileSync(join(root, "skills-policy.jsonc"), "utf8"), "maxSeverity");
  assert.ok(isFile(join(root, ".skills/patches/registry.json")));
  assertContains(readFileSync(join(root, ".skills/patches/registry.json"), "utf8"), '"patches": {}');
});

test("second init reports skipped and preserves existing policy", async () => {
  const root = makeRepo("init-second-repo");
  await manage(root, "init.mjs");
  appendFileSync(join(root, "skills-policy.jsonc"), "\n// keeper comment\n");
  const out = await manage(root, "init.mjs");
  assert.equal(out.status, 0, out.output);
  assertContains(out.output, "skipped");
  assertContains(readFileSync(join(root, "skills-policy.jsonc"), "utf8"), "keeper comment");
});

test("unknown policy key fails init and names the key", async () => {
  const root = makeRepo("bad-policy");
  writeFileSync(join(root, "skills-policy.jsonc"), '{ "nope": true }\n');
  const out = await manage(root, "init.mjs");
  assert.equal(out.status, 2);
  assertContains(out.output, "nope");
});

// === audit ===================================================================
test("clean skill audit passes and names the skill", async () => {
  const root = makeRepo("audit-clean-repo");
  const out = await manage(root, "audit.mjs", "acme/skills", "--skill", "clean-skill");
  assert.equal(out.status, 0, out.output);
  assertContains(out.output, "clean-skill");
});

test("medium risk audit rejects and reports medium", async () => {
  const root = makeRepo("audit-medium-repo");
  const out = await manage(root, "audit.mjs", "acme/skills", "--skill", "risky-skill");
  assert.equal(out.status, 1);
  assertContains(out.output, "medium");
});

test("warn status rejects despite safe risk", async () => {
  const root = makeRepo("audit-warn-repo");
  const out = await manage(root, "audit.mjs", "acme/skills", "--skill", "warn-skill");
  assert.equal(out.status, 1);
});

test("socket alerts reject and report the alert count", async () => {
  const root = makeRepo("audit-alert-repo");
  const out = await manage(root, "audit.mjs", "acme/skills", "--skill", "alerty-skill");
  assert.equal(out.status, 1);
  assertContains(out.output, "3 alerts");
});

test("unknown verdict rejects by default and is reported", async () => {
  const root = makeRepo("audit-unknown-repo");
  const out = await manage(root, "audit.mjs", "acme/skills", "--skill", "missing-skill");
  assert.equal(out.status, 1);
  assertContains(out.output, "unknown");
});

test("audit without --skill lists the source and reports risky", async () => {
  const root = makeRepo("audit-list-repo");
  const out = await manage(root, "audit.mjs", "acme/skills");
  assertContains(out.output, "clean-skill");
  assertContains(out.output, "risky-skill");
});

test("audit --json is machine readable", async () => {
  const root = makeRepo("audit-json-repo");
  const out = await manage(root, "audit.mjs", "acme/skills", "--skill", "clean-skill", "--json");
  assertContains(out.output, '"slug": "clean-skill"');
});

test("onUnknown allow and exclusions pass unknown and flagged skills", async () => {
  const root = makeRepo("audit-allow-repo");
  writeFileSync(join(root, "skills-policy.jsonc"), '{ "audit": { "onUnknown": "allow", "exclude": ["acme/skills@risky-skill"] } }\n');
  const unknown = await manage(root, "audit.mjs", "acme/skills", "--skill", "missing-skill");
  assert.equal(unknown.status, 0, unknown.output);
  const risky = await manage(root, "audit.mjs", "acme/skills", "--skill", "risky-skill");
  assert.equal(risky.status, 0, risky.output);
  assertContains(risky.output, "excluded");
});

test("unknown risk with warn status still rejects", async () => {
  const root = makeRepo("audit-odd-repo");
  writeFileSync(join(root, "skills-policy.jsonc"), '{ "audit": { "onUnknown": "allow" } }\n');
  const out = await manage(root, "audit.mjs", "acme/skills", "--skill", "odd-skill");
  assert.equal(out.status, 1);
  assertContains(out.output, "warn");
});

// === find ====================================================================
test("find returns candidate details and writes nothing", async () => {
  const root = makeRepo("find-repo");
  const out = await manage(root, "find.mjs", "clean");
  assert.equal(out.status, 0, out.output);
  assertContains(out.output, "acme/skills@clean-skill");
  assertContains(out.output, "https://skills.sh/acme/skills/clean-skill");
  assert.ok(!existsSync(join(root, "skills-lock.json")));
});

test("find joins a multi-word query", async () => {
  const root = makeRepo("find-multi-repo");
  const out = await manage(root, "find.mjs", "clean", "skill");
  assertContains(out.output, "clean-skill");
});

test("find --owner restricts results and excludes other owners", async () => {
  const root = makeRepo("find-owner-repo");
  const out = await manage(root, "find.mjs", "clean", "--owner", "other");
  assertContains(out.output, "other/skills@clean-skill");
  assert.ok(!out.output.includes("acme/skills"));
});

test("find --json echoes the query and candidate fields", async () => {
  const root = makeRepo("find-json-repo");
  const out = await manage(root, "find.mjs", "clean", "--json");
  assertContains(out.output, '"query": "clean"');
  assertContains(out.output, '"source": "acme/skills"');
  assertContains(out.output, '"skill": "clean-skill"');
  assertContains(out.output, '"installs": "10"');
});

test("find without a query is a usage error", async () => {
  const root = makeRepo("find-usage-repo");
  const out = await manage(root, "find.mjs");
  assert.equal(out.status, 2);
});

test("find with no matches rejects and reports no skills", async () => {
  const root = makeRepo("find-empty-repo");
  const out = await manage(root, "find.mjs", "zzznonexistent");
  assert.equal(out.status, 1);
  assertContains(out.output, "no skills found");
});

// === derive / list ===========================================================
test("list --json reports installed and authored roots", async () => {
  const root = makeListRepo("list-json-repo");
  const out = await manage(root, "list.mjs", "--json");
  assert.equal(out.status, 0, out.output);
  assertContains(out.output, '"inst-one"');
  assertContains(out.output, '"source": "acme/skills"');
  assertContains(out.output, '"id": "local-one"');
  assertContains(out.output, '"id": "nested-one"');
  assertContains(out.output, '"id": "oc-one"');
  assertContains(out.output, '"id": "shared-one"');
});

test("list --markdown has authored and installed tables", async () => {
  const root = makeListRepo("list-markdown-repo");
  const out = await manage(root, "list.mjs", "--markdown");
  assert.equal(out.status, 0, out.output);
  assertContains(out.output, "Authored skills");
  assertContains(out.output, "Installed skills");
});

// === install =================================================================
test("unpinned install rejects, mentions pin, and writes nothing", async () => {
  const root = makeRepo("install-unpinned-repo");
  const out = await manage(root, "install.mjs", "acme/skills", "--skill", "clean-skill");
  assert.equal(out.status, 1);
  assertContains(out.output, "pin");
  assert.ok(!existsSync(join(root, ".agents/skills/clean-skill")));
});

test("pinned clean install succeeds and records skill and lock", async () => {
  const root = makeRepo("install-clean-repo");
  const out = await manage(root, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  assert.equal(out.status, 0, out.output);
  assert.ok(isFile(join(root, ".agents/skills/clean-skill/SKILL.md")));
  assertContains(readFileSync(join(root, "skills-lock.json"), "utf8"), '"clean-skill"');
});

test("audit-flagged install rejects and writes nothing", async () => {
  const root = makeRepo("install-risky-repo");
  const out = await manage(root, "install.mjs", "acme/skills@v1", "--skill", "risky-skill");
  assert.equal(out.status, 1);
  assertContains(out.output, "medium");
  assert.ok(!existsSync(join(root, ".agents/skills/risky-skill")));
});

test("different-source collision rejects while same-source reinstall passes", async () => {
  const root = makeRepo("install-collision-repo");
  const first = await manage(root, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  assert.equal(first.status, 0, first.output);
  commitAll(root);
  const collision = await manage(root, "install.mjs", "other/skills@v1", "--skill", "clean-skill");
  assert.equal(collision.status, 1);
  assertContains(collision.output, "collision");
  const reinstall = await manage(root, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  assert.equal(reinstall.status, 0, reinstall.output);
});

test("unknown skill name rejects and is named", async () => {
  const root = makeRepo("install-unknown-repo");
  const out = await manage(root, "install.mjs", "acme/skills@v1", "--skill", "nope-skill");
  assert.equal(out.status, 1);
  assertContains(out.output, "nope-skill");
});

test("unaudited skill rejects by default and mentions unknown", async () => {
  const root = makeRepo("install-ghost-repo");
  const out = await manage(root, "install.mjs", "acme/skills@v1", "--skill", "ghost-skill");
  assert.equal(out.status, 1);
  assertContains(out.output, "unknown");
});

test("authored collision rejects and leaves authored skill untouched", async () => {
  const root = makeRepo("collision-repo");
  writeText(join(root, "skills/clean-skill/SKILL.md"), "---\nname: clean-skill\ndescription: authored mine\n---\n");
  commitAll(root);
  const out = await manage(root, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  assert.equal(out.status, 1);
  assertContains(out.output, "collision");
  assertContains(readFileSync(join(root, "skills/clean-skill/SKILL.md"), "utf8"), "authored mine");
});

test("source allowlist rejects other sources", async () => {
  const root = makeRepo("allowlist-repo");
  writeFileSync(join(root, "skills-policy.jsonc"), '{ "sources": { "allow": ["other/skills"] } }\n');
  const out = await manage(root, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  assert.equal(out.status, 1);
  assertContains(out.output, "allow");
});

test("onUnknown allow installs unaudited skill", async () => {
  const root = makeRepo("allow-unknown-repo");
  writeFileSync(join(root, "skills-policy.jsonc"), '{ "audit": { "onUnknown": "allow" } }\n');
  const out = await manage(root, "install.mjs", "acme/skills@v1", "--skill", "ghost-skill");
  assert.equal(out.status, 0, out.output);
});

test("dirty managed tree rejects install", async () => {
  const root = makeRepo("dirty-repo");
  writeText(join(root, ".agents/skills/dirty-one/SKILL.md"), "---\nname: dirty-one\ndescription: x\n---\n");
  const out = await manage(root, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  assert.equal(out.status, 1);
  assertContains(out.output, "dirty");
});

// === patch create / sync =====================================================
test("patch create captures edits, is incremental, rejects no-change, and lists patches", async () => {
  const root = await makePatchRepo("patch-repo");
  const firstFile = join(root, ".skills/patches/clean-skill/01-use-local-line-one.patch");
  assert.ok(isFile(firstFile));
  assertContains(readFileSync(join(root, ".skills/patches/registry.json"), "utf8"), "Use local line one");
  const firstPatch = readFileSync(firstFile, "utf8");
  assertContains(firstPatch, "a/.agents/skills/clean-skill/SKILL.md");
  assertContains(firstPatch, "notes.md");
  await addSecondPatch(root);
  const secondPatch = readFileSync(join(root, ".skills/patches/clean-skill/02-add-extra-file.patch"), "utf8");
  assertContains(secondPatch, "extra.md");
  assert.ok(!/^-line one$/m.test(secondPatch), "second patch should not contain the first patch's removal");
  const noChange = await manage(root, "patch.mjs", "create", "clean-skill", "--reason", "Nothing");
  assert.equal(noChange.status, 1);
  assertContains(noChange.output, "no changes");
  commitAll(root);
  const list = await manage(root, "patch.mjs", "list");
  assert.equal(list.status, 0, list.output);
  assertContains(list.output, "02-add-extra-file.patch");
  assertContains(list.output, "Use local line one");
});

test("patch remove unapplies one patch and keeps a later patch", async () => {
  const root = await makePatchRepo("patch-remove-repo");
  await addSecondPatch(root);
  commitAll(root);
  const removed = await manage(root, "patch.mjs", "remove", "clean-skill", "1");
  assert.equal(removed.status, 0, removed.output);
  assertContains(readFileSync(join(root, ".agents/skills/clean-skill/SKILL.md"), "utf8"), "line one");
  assert.ok(isFile(join(root, ".agents/skills/clean-skill/extra.md")));
  assertContains(readFileSync(join(root, ".skills/patches/registry.json"), "utf8"), "02-add-extra-file.patch");
  commitAll(root);
  const sync = await manage(root, "sync.mjs", "clean-skill");
  assert.equal(sync.status, 0, sync.output);
});

test("sync passes on a clean patched tree and keeps local edits", async () => {
  const root = await makePatchRepo("patch-sync-repo");
  commitAll(root);
  const sync = await manage(root, "sync.mjs", "clean-skill");
  assert.equal(sync.status, 0, sync.output);
  assertContains(readFileSync(join(root, ".agents/skills/clean-skill/SKILL.md"), "utf8"), "line ONE local");
  assert.ok(isFile(join(root, ".agents/skills/clean-skill/notes.md")));
});

test("sync rejects a drifted tree and leaves it as committed", async () => {
  const root = makeRepo("drift-repo");
  await manage(root, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  commitAll(root);
  editText(join(root, ".agents/skills/clean-skill/SKILL.md"), "line one", "line ONE local");
  await manage(root, "patch.mjs", "create", "clean-skill", "--reason", "Local line");
  commitAll(root);
  editText(join(root, ".agents/skills/clean-skill/SKILL.md"), "line ONE local", "tampered line");
  commitAll(root);
  const out = await manage(root, "sync.mjs", "clean-skill");
  assert.equal(out.status, 1);
  assertContains(readFileSync(join(root, ".agents/skills/clean-skill/SKILL.md"), "utf8"), "tampered line");
});

test("sync rejects drift outside patch hunks and passes once removed", async () => {
  const root = makeRepo("sync-drift-repo");
  await manage(root, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  commitAll(root);
  editText(join(root, ".agents/skills/clean-skill/SKILL.md"), "line two", "line two local");
  await manage(root, "patch.mjs", "create", "clean-skill", "--reason", "Local line two");
  commitAll(root);
  writeText(join(root, ".agents/skills/clean-skill/drift-extra.md"), "drift\n");
  commitAll(root);
  const drift = await manage(root, "sync.mjs", "clean-skill");
  assert.equal(drift.status, 1);
  assertContains(drift.output, "differs from pristine");
  assert.ok(isFile(join(root, ".agents/skills/clean-skill/drift-extra.md")));
  rmSync(join(root, ".agents/skills/clean-skill/drift-extra.md"), { force: true });
  commitAll(root);
  const clean = await manage(root, "sync.mjs", "clean-skill");
  assert.equal(clean.status, 0, clean.output);
});

test("binary changes cannot be captured as a patch", async () => {
  const root = makeRepo("binary-repo");
  await manage(root, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  commitAll(root);
  writeFileSync(
    join(root, ".agents/skills/clean-skill/blob.bin"),
    Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from("binary")]),
  );
  const out = await manage(root, "patch.mjs", "create", "clean-skill", "--reason", "Add blob");
  assert.equal(out.status, 1);
  assertContains(out.output, "binary");
});

test("patch create rejects authored skills and missing reason", async () => {
  const root = makeRepo("patch-reject-repo");
  await manage(root, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  commitAll(root);
  writeText(join(root, "skills/mine/SKILL.md"), "---\nname: mine\ndescription: authored\n---\n");
  const authored = await manage(root, "patch.mjs", "create", "mine", "--reason", "Nope");
  assert.equal(authored.status, 1);
  assertContains(authored.output, "authored");
  const noReason = await manage(root, "patch.mjs", "create", "clean-skill");
  assert.equal(noReason.status, 2);
});

// === update ==================================================================
test("update takes upstream changes and reapplies local patch", async () => {
  makeUpstream("acme", "skills", "v2", "clean-skill", "ghost-skill");
  editText(join(upstream, "acme--skills/v2/skills/clean-skill/SKILL.md"), "line six", "line six upstream");
  const root = makeRepo("update-repo");
  await manage(root, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  commitAll(root);
  editText(join(root, ".agents/skills/clean-skill/SKILL.md"), "line two", "line two local");
  await manage(root, "patch.mjs", "create", "clean-skill", "--reason", "Local line two");
  commitAll(root);
  const out = await manage(root, "update.mjs", "clean-skill");
  assert.equal(out.status, 0, out.output);
  const skill = readFileSync(join(root, ".agents/skills/clean-skill/SKILL.md"), "utf8");
  assertContains(skill, "line six upstream");
  assertContains(skill, "line two local");
  assertContains(readFileSync(join(root, "skills-lock.json"), "utf8"), '"commit": "v2"');
});

test("conflicting update rolls back tree and lock and names the patch", async () => {
  makeUpstream("acme", "skills", "v3", "clean-skill", "ghost-skill");
  editText(join(upstream, "acme--skills/v3/skills/clean-skill/SKILL.md"), "line one", "line one upstream");
  const root = makeRepo("conflict-repo");
  await manage(root, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  commitAll(root);
  editText(join(root, ".agents/skills/clean-skill/SKILL.md"), "line one", "line one local conflict");
  const patched = await manage(root, "patch.mjs", "create", "clean-skill", "--reason", "Local line one");
  assert.equal(patched.status, 0, patched.output);
  commitAll(root);
  const out = await manage(root, "update.mjs", "clean-skill");
  assert.equal(out.status, 1);
  assertContains(out.output, "01-local-line-one.patch");
  assertContains(readFileSync(join(root, ".agents/skills/clean-skill/SKILL.md"), "utf8"), "line one local conflict");
  assertContains(readFileSync(join(root, "skills-lock.json"), "utf8"), '"commit": "v1"');
});

test("update audit gate rejects unknown verdict and leaves lock untouched", async () => {
  const root = makeRepo("update-audit-repo");
  writeFileSync(join(root, "skills-policy.jsonc"), '{ "audit": { "onUnknown": "allow" } }\n');
  await manage(root, "install.mjs", "acme/skills@v1", "--skill", "ghost-skill");
  commitAll(root);
  writeFileSync(join(root, "skills-policy.jsonc"), "{}\n");
  commitAll(root);
  makeUpstream("acme", "skills", "v2", "ghost-skill");
  editText(join(upstream, "acme--skills/v2/skills/ghost-skill/SKILL.md"), "line one", "line one upstream");
  const out = await manage(root, "update.mjs", "ghost-skill");
  assert.equal(out.status, 1);
  assertContains(out.output, "unknown");
  assertContains(readFileSync(join(root, "skills-lock.json"), "utf8"), '"commit": "v1"');
});

// === remove ==================================================================
test("remove deletes installed skill and patches while refusing authored skills", async () => {
  const root = makeRepo("remove-repo");
  await manage(root, "install.mjs", "acme/skills@v1", "--skill", "clean-skill");
  commitAll(root);
  editText(join(root, ".agents/skills/clean-skill/SKILL.md"), "line two", "line two local");
  await manage(root, "patch.mjs", "create", "clean-skill", "--reason", "Local line two");
  writeText(join(root, "skills/mine/SKILL.md"), "---\nname: mine\ndescription: authored\n---\n");
  commitAll(root);
  const authored = await manage(root, "remove.mjs", "mine");
  assert.equal(authored.status, 1);
  assertContains(authored.output, "authored");
  assert.ok(isFile(join(root, "skills/mine/SKILL.md")));
  const removed = await manage(root, "remove.mjs", "clean-skill");
  assert.equal(removed.status, 0, removed.output);
  assert.ok(!existsSync(join(root, ".agents/skills/clean-skill")));
  assertContains(readFileSync(join(root, "skills-lock.json"), "utf8"), '"skills": {}');
  assert.ok(!existsSync(join(root, ".skills/patches/clean-skill")));
  assertContains(readFileSync(join(root, ".skills/patches/registry.json"), "utf8"), '"patches": {}');
});

test("remove cleans orphan patch directories and registry entries", async () => {
  const root = makeRepo("orphan-repo");
  writeFileSync(join(root, "skills-policy.jsonc"), '{ "audit": { "onUnknown": "allow" } }\n');
  await manage(root, "install.mjs", "acme/skills@v1", "--skill", "ghost-skill");
  commitAll(root);
  editText(join(root, ".agents/skills/ghost-skill/SKILL.md"), "line two", "line two local");
  await manage(root, "patch.mjs", "create", "ghost-skill", "--reason", "Local line");
  commitAll(root);
  rmSync(join(root, ".agents/skills/ghost-skill"), { recursive: true, force: true });
  editLock(root, (lock) => { delete lock.skills["ghost-skill"]; });
  commitAll(root);
  const out = await manage(root, "remove.mjs", "ghost-skill");
  assert.equal(out.status, 0, out.output);
  assertContains(out.output, "already absent");
  assert.ok(!existsSync(join(root, ".skills/patches/ghost-skill")));
});

// === verify ==================================================================
test("verify passes on a coherent tree and reports ok and json ok", async () => {
  const root = await makeVerifyRepo("verify-repo");
  const out = await manage(root, "verify.mjs");
  assert.equal(out.status, 0, out.output);
  assertContains(out.output, "ok");
  const json = await manage(root, "verify.mjs", "--json");
  assert.equal(json.status, 0, json.output);
  assertContains(json.output, '"ok": true');
});

test("verify rejects patch drift and reports patch", async () => {
  const root = await makeVerifyRepo("verify-drift-repo");
  editText(join(root, ".agents/skills/clean-skill/SKILL.md"), "line two local", "tampered");
  const out = await manage(root, "verify.mjs");
  assert.equal(out.status, 1);
  assertContains(out.output, "patch");
});

test("verify rejects orphan patch files and reports orphan", async () => {
  const root = await makeVerifyRepo("verify-orphan-repo");
  writeText(join(root, ".skills/patches/clean-skill/99-orphan.patch"), "orphan\n");
  const out = await manage(root, "verify.mjs");
  assert.equal(out.status, 1);
  assertContains(out.output, "orphan");
});

test("verify rejects duplicate authored IDs and reports duplicate authored", async () => {
  const root = await makeVerifyRepo("verify-duplicate-repo");
  writeText(join(root, ".opencode/skills/local-one/SKILL.md"), "---\nname: local-one\ndescription: duplicate authored\n---\n");
  const out = await manage(root, "verify.mjs");
  assert.equal(out.status, 1);
  assertContains(out.output, "duplicate authored");
});

test("verify rejects a missing pin and reports commit", async () => {
  const root = await makeVerifyRepo("verify-pin-repo");
  editLock(root, (lock) => { delete lock.skills["clean-skill"].commit; });
  const out = await manage(root, "verify.mjs");
  assert.equal(out.status, 1);
  assertContains(out.output, "commit");
});

test("verify rejects a missing installed folder", async () => {
  const root = await makeVerifyRepo("verify-missing-repo");
  rmSync(join(root, ".agents/skills/clean-skill"), { recursive: true, force: true });
  const out = await manage(root, "verify.mjs");
  assert.equal(out.status, 1);
});

test("verify --online rejects newly flagged skill and passes clean skills", async () => {
  const root = await makeVerifyRepo("verify-online-repo");
  const backup = structuredClone(auditFixture);
  try {
    auditFixture["acme/skills"]["clean-skill"].snyk.risk = "high";
    const rejected = await manage(root, "verify.mjs", "--online");
    assert.equal(rejected.status, 1);
    assertContains(rejected.output, "high");
  } finally {
    auditFixture = backup;
  }
  const clean = await manage(root, "verify.mjs", "--online");
  assert.equal(clean.status, 0, clean.output);
});

// === baseline ================================================================
test("baseline captures pre-existing edit as a numbered patch", async () => {
  const root = makeRepo("baseline-repo");
  cliInstall(root, "baseline/skills@v1", "alpha-skill", "beta-skill");
  commitAll(root);
  editText(join(root, ".agents/skills/alpha-skill/SKILL.md"), "line two", "line two local");
  const out = await manage(root, "baseline.mjs");
  assert.equal(out.status, 0, out.output);
  const file = join(root, ".skills/patches/alpha-skill/01-pre-existing-local-changes-baseline.patch");
  assert.ok(isFile(file));
  const patch = readFileSync(file, "utf8");
  assertContains(patch, "a/.agents/skills/alpha-skill/SKILL.md");
  assertContains(patch, "+line two local");
  const registry = readFileSync(join(root, ".skills/patches/registry.json"), "utf8");
  assertContains(registry, "01-pre-existing-local-changes-baseline.patch");
  assertContains(registry, "pre-existing local changes (baseline)");
  assertContains(out.output, "created alpha-skill/01-pre-existing-local-changes-baseline.patch for alpha-skill");
  assertContains(out.output, "unchanged beta-skill");
  assert.ok(!existsSync(join(root, ".skills/patches/beta-skill")));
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

test("baseline validates dirty lock and patch store when no skills are installed", async () => {
  const dirtyLockRoot = makeRepo("baseline-empty-dirty-lock-repo");
  writeFileSync(join(dirtyLockRoot, "skills-lock.json"), '{ "version": 2, "skills": {} }\n');
  commitAll(dirtyLockRoot);
  writeFileSync(join(dirtyLockRoot, "skills-lock.json"), '{ "version": 2, "skills": {} }\n\n');
  const dirtyLock = await manage(dirtyLockRoot, "baseline.mjs");
  assert.equal(dirtyLock.status, 1);
  assertContains(dirtyLock.output, "skills-lock.json");

  const orphanRoot = makeRepo("baseline-empty-orphan-repo");
  writeFileSync(join(orphanRoot, "skills-lock.json"), '{ "version": 2, "skills": {} }\n');
  commitAll(orphanRoot);
  writeText(join(orphanRoot, ".skills/patches/ghost-skill/01-ghost.patch"), "dummy\n");
  const orphan = await manage(orphanRoot, "baseline.mjs");
  assert.equal(orphan.status, 1);
  assertContains(orphan.output, "01-ghost.patch");
});

test("baseline rejects staged renames from out-of-scope skills into a selected skill", async () => {
  const root = makeRepo("baseline-rename-repo");
  cliInstall(root, "baseline/skills@v1", "alpha-skill", "beta-skill");
  commitAll(root);
  git(root, ["mv", ".agents/skills/beta-skill/SKILL.md", ".agents/skills/alpha-skill/moved.md"]);
  const out = await manage(root, "baseline.mjs", "alpha-skill");
  assert.equal(out.status, 1);
  assertContains(out.output, "beta-skill");
  assert.ok(!existsSync(join(root, ".skills/patches/alpha-skill")));
});

test("rollbackNewPaths removes untracked and ignored files created inside managed paths", () => {
  const root = makeRepo("rollback-unit-repo");
  writeText(join(root, ".gitignore"), "ignored.log\nignored-patch.tmp\n");
  writeText(join(root, ".agents/skills/existing/SKILL.md"), "tracked\n");
  writeText(join(root, "skills-lock.json"), "{}\n");
  writeText(join(root, ".skills/patches/registry.json"), '{"version":1,"patches":{}}\n');
  commitAll(root);

  writeText(join(root, ".agents/skills/existing/SKILL.md"), "changed\n");
  writeText(join(root, ".agents/skills/existing/added.md"), "added\n");
  writeText(join(root, ".agents/skills/existing/ignored.log"), "ignored\n");
  writeText(join(root, ".agents/skills/new-skill/SKILL.md"), "new\n");
  writeText(join(root, ".skills/patches/new-skill/01-new.patch"), "diff\n");
  writeText(join(root, ".skills/patches/ignored-patch.tmp"), "ignored\n");
  writeText(join(root, "notes.txt"), "unrelated\n");
  writeText(join(root, "ignored.log"), "unrelated ignored\n");

  rollbackNewPaths(root, [".agents/skills", "skills-lock.json", ".skills/patches"], []);

  assert.equal(readFileSync(join(root, ".agents/skills/existing/SKILL.md"), "utf8"), "tracked\n");
  assert.ok(!existsSync(join(root, ".agents/skills/existing/added.md")));
  assert.ok(!existsSync(join(root, ".agents/skills/existing/ignored.log")));
  assert.ok(!existsSync(join(root, ".agents/skills/new-skill")));
  assert.ok(!existsSync(join(root, ".skills/patches/new-skill")));
  assert.ok(!existsSync(join(root, ".skills/patches/ignored-patch.tmp")));
  assert.equal(readFileSync(join(root, "notes.txt"), "utf8"), "unrelated\n");
  assert.equal(readFileSync(join(root, "ignored.log"), "utf8"), "unrelated ignored\n");
  assert.equal(git(root, ["status", "--porcelain", "--", ".agents/skills", "skills-lock.json", ".skills/patches"]).stdout, "");
});
