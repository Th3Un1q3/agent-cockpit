#!/usr/bin/env bash
set -uo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"; kill "${audit_pid:-}" 2>/dev/null || true' EXIT

skill_scripts="$repo_root/skills/manage-skills/scripts"
fakebin="$tmp/bin"
upstream="$tmp/upstream"
mkdir -p "$fakebin" "$upstream"

source "$repo_root/tests/lib.sh"

# --- Fake `skills` CLI (stands in for npx skills@<version>) -----------------
cat > "$fakebin/npx" <<'NODE'
#!/usr/bin/env node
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
      const r = rel ? `${rel}/${e.name}` : e.name;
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
  console.log(`Found ${skills.length} skill${skills.length === 1 ? "" : "s"}`);
  for (const s of skills) console.log(`│    ${s.name}`);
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
  else for (const r of results) console.log(`✓ ${r.name} (copied)`);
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
    (!owner || c.source.startsWith(`${owner}/`)) &&
    terms.some((t) => c.skill.includes(t) || c.source.includes(t)));
  if (matched.length === 0) {
    console.log(`No skills found for "${query}"`);
    process.exit(0);
  }
  console.log("");
  console.log("Install with npx skills add <owner/repo@skill>");
  console.log("");
  for (const c of matched) {
    console.log(`${c.source}@${c.skill} ${c.installs} installs`);
    console.log(`└ https://skills.sh/${c.source}/${c.skill}`);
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
  console.log(`Successfully removed ${names.length} skill(s)`);
  process.exit(0);
}
console.error(`fake skills: unsupported command ${cmd}`);
process.exit(1);
NODE
chmod +x "$fakebin/npx"

# --- Fixture audit server ----------------------------------------------------
audit_fixture="$tmp/audit-fixture.json"
printf '{}\n' > "$audit_fixture"
cat > "$tmp/audit-server.mjs" <<'NODE'
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const fixture = JSON.parse(readFileSync(process.env.AUDIT_FIXTURE, "utf8"));
  const source = url.searchParams.get("source") || "";
  const wanted = (url.searchParams.get("skills") || "").split(",").filter(Boolean);
  const out = {};
  for (const slug of wanted) if (fixture[source]?.[slug]) out[slug] = fixture[source][slug];
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(out));
});
server.listen(0, "127.0.0.1", () => process.stdout.write(String(server.address().port)));
NODE
AUDIT_FIXTURE="$audit_fixture" node "$tmp/audit-server.mjs" > "$tmp/audit-port" &
audit_pid=$!
sleep 0.3
audit_base="http://127.0.0.1:$(cat "$tmp/audit-port")/tele/audit"

# --- Helpers -----------------------------------------------------------------
make_repo() {
  local root="$tmp/$1"
  mkdir -p "$root"
  git -C "$root" init -q
  git -C "$root" config user.email t@example.com
  git -C "$root" config user.name t
  printf 'seed\n' > "$root/README.md"
  git -C "$root" add -A && git -C "$root" commit -qm seed
  printf '%s' "$root"
}
commit_all() { git -C "$1" add -A && git -C "$1" commit -qm snapshot >/dev/null; }
manage() {
  local root="$1"; shift
  local script="$1"; shift
  ( cd "$root" && PATH="$fakebin:$PATH" FAKE_UPSTREAM="$upstream" \
      MANAGE_SKILLS_AUDIT_BASE_URL="$audit_base" \
      node "$skill_scripts/$script" --root "$root" "$@" )
}
make_upstream() { # owner repo ref skill extra...
  local key="$1--$2" ref="$3"; shift 3
  mkdir -p "$upstream/$key/$ref/skills"
  printf '%s' "$ref" > "$upstream/$key/HEAD"
  for name in "$@"; do
    mkdir -p "$upstream/$key/$ref/skills/$name"
    printf -- '---\nname: %s\ndescription: upstream %s skill\n---\n\n# %s\n\nline one\nline two\nline three\nline four\nline five\nline six\n' \
      "$name" "$name" "$name" > "$upstream/$key/$ref/skills/$name/SKILL.md"
  done
}

# === init / policy ===========================================================
root="$(make_repo init-repo)"
output="$(manage "$root" init.mjs 2>&1)"
check "init exits 0" contains "$output" "initialized"
check "init writes root policy" test -f "$root/skills-policy.jsonc"
check "init policy carries patchDir" contains "$(cat "$root/skills-policy.jsonc")" '"patchDir"'
check "init policy carries audit threshold" contains "$(cat "$root/skills-policy.jsonc")" 'maxSeverity'
check "init creates empty patch registry" test -f "$root/.skills/patches/registry.json"
check "init registry starts empty" contains "$(cat "$root/.skills/patches/registry.json")" '"patches": {}'

printf '\n// keeper comment\n' >> "$root/skills-policy.jsonc"
output="$(manage "$root" init.mjs 2>&1)"
check "second init reports skipped" contains "$output" "skipped"
check "second init does not overwrite" contains "$(cat "$root/skills-policy.jsonc")" 'keeper comment'

badroot="$(make_repo bad-policy)"
printf '{ "nope": true }\n' > "$badroot/skills-policy.jsonc"
output="$(manage "$badroot" init.mjs 2>&1)" && bad_exit=0 || bad_exit=$?
check "unknown policy key fails init" test "$bad_exit" = "2"
check "unknown policy key is named" contains "$output" "nope"

# === audit ===================================================================
cat > "$audit_fixture" <<'JSON'
{
  "acme/skills": {
    "clean-skill": {
      "ath": { "risk": "safe", "analyzedAt": "2026-12-12T00:00:00Z" },
      "socket": { "risk": "safe", "alerts": 0, "score": 90, "analyzedAt": "2026-12-12T00:00:00Z" },
      "snyk": { "risk": "low", "analyzedAt": "2026-12-12T00:00:00Z" }
    },
    "risky-skill": {
      "ath": { "risk": "safe", "analyzedAt": "2026-12-12T00:00:00Z" },
      "socket": { "risk": "safe", "alerts": 0, "analyzedAt": "2026-12-12T00:00:00Z" },
      "snyk": { "risk": "medium", "analyzedAt": "2026-12-12T00:00:00Z" }
    },
    "warn-skill": {
      "ath": { "risk": "safe", "status": "warn", "analyzedAt": "2026-12-12T00:00:00Z" },
      "socket": { "risk": "safe", "alerts": 0, "analyzedAt": "2026-12-12T00:00:00Z" },
      "snyk": { "risk": "low", "analyzedAt": "2026-12-12T00:00:00Z" }
    },
    "alerty-skill": {
      "ath": { "risk": "safe", "analyzedAt": "2026-12-12T00:00:00Z" },
      "socket": { "risk": "low", "alerts": 3, "analyzedAt": "2026-12-12T00:00:00Z" },
      "snyk": { "risk": "low", "analyzedAt": "2026-12-12T00:00:00Z" }
    },
    "odd-skill": {
      "ath": { "risk": "unknown", "status": "warn", "analyzedAt": "2026-12-12T00:00:00Z" },
      "socket": { "risk": "safe", "alerts": 0, "analyzedAt": "2026-12-12T00:00:00Z" },
      "snyk": { "risk": "low", "analyzedAt": "2026-12-12T00:00:00Z" }
    }
  }
}
JSON
make_upstream acme skills v1 clean-skill risky-skill warn-skill alerty-skill

aroot="$(make_repo audit-repo)"
output="$(manage "$aroot" audit.mjs acme/skills --skill clean-skill 2>&1)" && audit_exit=0 || audit_exit=$?
check "clean skill audit passes" test "$audit_exit" = "0"
check "clean skill audit names the skill" contains "$output" "clean-skill"

output="$(manage "$aroot" audit.mjs acme/skills --skill risky-skill 2>&1)" && audit_exit=0 || audit_exit=$?
check "medium risk audit rejects" test "$audit_exit" = "1"
check "medium risk is reported" contains "$output" "medium"

output="$(manage "$aroot" audit.mjs acme/skills --skill warn-skill 2>&1)" && audit_exit=0 || audit_exit=$?
check "warn status rejects despite safe risk" test "$audit_exit" = "1"

output="$(manage "$aroot" audit.mjs acme/skills --skill alerty-skill 2>&1)" && audit_exit=0 || audit_exit=$?
check "socket alerts reject" test "$audit_exit" = "1"
check "alert count is reported" contains "$output" "3 alerts"

output="$(manage "$aroot" audit.mjs acme/skills --skill missing-skill 2>&1)" && audit_exit=0 || audit_exit=$?
check "unknown verdict rejects by default" test "$audit_exit" = "1"
check "unknown verdict is reported" contains "$output" "unknown"

output="$(manage "$aroot" audit.mjs acme/skills 2>&1)" && audit_exit=0 || audit_exit=$?
check "audit without --skill lists the source first" contains "$output" "clean-skill"
check "audit without --skill still reports risky" contains "$output" "risky-skill"

output="$(manage "$aroot" audit.mjs acme/skills --skill clean-skill --json 2>&1)"
check "audit --json is machine readable" contains "$output" '"slug": "clean-skill"'

printf '{ "audit": { "onUnknown": "allow", "exclude": ["acme/skills@risky-skill"] } }\n' > "$aroot/skills-policy.jsonc"
output="$(manage "$aroot" audit.mjs acme/skills --skill missing-skill 2>&1)" && audit_exit=0 || audit_exit=$?
check "onUnknown allow passes unknown verdicts" test "$audit_exit" = "0"
output="$(manage "$aroot" audit.mjs acme/skills --skill risky-skill 2>&1)" && audit_exit=0 || audit_exit=$?
check "audit exclusion passes a flagged skill" test "$audit_exit" = "0"
check "exclusion is reported" contains "$output" "excluded"
output="$(manage "$aroot" audit.mjs acme/skills --skill odd-skill 2>&1)" && audit_exit=0 || audit_exit=$?
check "unknown risk with warn status still rejects" test "$audit_exit" = "1"
check "unknown-risk warn is reported" contains "$output" "warn"

# === find ====================================================================
froot="$(make_repo find-repo)"
output="$(manage "$froot" find.mjs clean 2>&1)" && find_exit=0 || find_exit=$?
check "find passes" test "$find_exit" = "0"
check "find names the source and slug" contains "$output" "acme/skills@clean-skill"
check "find reports installs and URL" contains "$output" "https://skills.sh/acme/skills/clean-skill"
check "find installs nothing" test ! -e "$froot/skills-lock.json"

output="$(manage "$froot" find.mjs clean skill 2>&1)"
check "find joins a multi-word query" contains "$output" "clean-skill"

output="$(manage "$froot" find.mjs clean --owner other 2>&1)"
check "find --owner restricts results" contains "$output" "other/skills@clean-skill"
case "$output" in *acme/skills*) owner_exit=1 ;; *) owner_exit=0 ;; esac
check "find --owner excludes other owners" test "$owner_exit" = "0"

output="$(manage "$froot" find.mjs clean --json 2>&1)"
check "find --json echoes the query" contains "$output" '"query": "clean"'
check "find --json splits source and slug" contains "$output" '"source": "acme/skills"'
check "find --json carries the slug" contains "$output" '"skill": "clean-skill"'
check "find --json carries installs" contains "$output" '"installs": "10"'

output="$(manage "$froot" find.mjs 2>&1)" && find_exit=0 || find_exit=$?
check "find without a query is a usage error" test "$find_exit" = "2"

output="$(manage "$froot" find.mjs zzznonexistent 2>&1)" && find_exit=0 || find_exit=$?
check "find with no matches rejects" test "$find_exit" = "1"
check "find with no matches is reported" contains "$output" "no skills found"

# === derive / list ===========================================================
lroot="$(make_repo list-repo)"
mkdir -p "$lroot/skills/local-one" "$lroot/skills/group/nested-one" \
  "$lroot/.opencode/skills/oc-one" "$lroot/.agents/skills/shared-one" \
  "$lroot/.agents/skills/inst-one"
printf -- '---\nname: local-one\ndescription: x\n---\n' > "$lroot/skills/local-one/SKILL.md"
printf -- '---\nname: nested-one\ndescription: x\n---\n' > "$lroot/skills/group/nested-one/SKILL.md"
printf -- '---\nname: oc-one\ndescription: x\n---\n' > "$lroot/.opencode/skills/oc-one/SKILL.md"
printf -- '---\nname: shared-one\ndescription: x\n---\n' > "$lroot/.agents/skills/shared-one/SKILL.md"
printf -- '---\nname: inst-one\ndescription: x\n---\n' > "$lroot/.agents/skills/inst-one/SKILL.md"
cat > "$lroot/skills-lock.json" <<'JSON'
{ "version": 2, "skills": { "inst-one": { "source": "acme/skills", "sourceType": "github", "skillPath": "skills/inst-one/SKILL.md", "commit": "abc1234", "computedHash": "deadbeef", "installMode": "copy" } } }
JSON

output="$(manage "$lroot" list.mjs --json 2>&1)"
check "list --json parses" contains "$output" '"inst-one"'
check "list shows lock source" contains "$output" '"source": "acme/skills"'
check "list authored includes skills root" contains "$output" '"id": "local-one"'
check "list authored includes grouped skill" contains "$output" '"id": "nested-one"'
check "list authored includes opencode root" contains "$output" '"id": "oc-one"'
check "list authored includes shared untracked" contains "$output" '"id": "shared-one"'

output="$(manage "$lroot" list.mjs --markdown 2>&1)"
check "list --markdown has authored table" contains "$output" "Authored skills"
check "list --markdown has installed table" contains "$output" "Installed skills"

# === install =================================================================
make_upstream acme skills v1 ghost-skill
make_upstream other skills v1 clean-skill
jq '. + {"other/skills": {"clean-skill": .["acme/skills"]["clean-skill"]}}' "$audit_fixture" > "$tmp/audit2.json" && mv "$tmp/audit2.json" "$audit_fixture"

iroot="$(make_repo install-repo)"
output="$(manage "$iroot" install.mjs acme/skills --skill clean-skill 2>&1)" && inst_exit=0 || inst_exit=$?
check "unpinned install rejects" test "$inst_exit" = "1"
check "unpinned rejection mentions pin" contains "$output" "pin"
check "unpinned install writes nothing" test ! -e "$iroot/.agents/skills/clean-skill"

output="$(manage "$iroot" install.mjs acme/skills@v1 --skill clean-skill 2>&1)" && inst_exit=0 || inst_exit=$?
check "pinned clean install passes" test "$inst_exit" = "0"
check "installed skill file exists" test -f "$iroot/.agents/skills/clean-skill/SKILL.md"
check "lock records the install" contains "$(cat "$iroot/skills-lock.json")" '"clean-skill"'
commit_all "$iroot"

output="$(manage "$iroot" install.mjs acme/skills@v1 --skill risky-skill 2>&1)" && inst_exit=0 || inst_exit=$?
check "audit-flagged install rejects" test "$inst_exit" = "1"
check "audit rejection reports the risk" contains "$output" "medium"
check "audit-flagged skill was not written" test ! -e "$iroot/.agents/skills/risky-skill"

output="$(manage "$iroot" install.mjs other/skills@v1 --skill clean-skill 2>&1)" && inst_exit=0 || inst_exit=$?
check "different-source collision rejects" test "$inst_exit" = "1"
check "collision is reported" contains "$output" "collision"

output="$(manage "$iroot" install.mjs acme/skills@v1 --skill clean-skill 2>&1)" && inst_exit=0 || inst_exit=$?
check "same-source reinstall passes" test "$inst_exit" = "0"
commit_all "$iroot"

output="$(manage "$iroot" install.mjs acme/skills@v1 --skill nope-skill 2>&1)" && inst_exit=0 || inst_exit=$?
check "unknown skill name rejects" test "$inst_exit" = "1"
check "unknown skill is named" contains "$output" "nope-skill"

output="$(manage "$iroot" install.mjs acme/skills@v1 --skill ghost-skill 2>&1)" && inst_exit=0 || inst_exit=$?
check "unaudited skill rejects by default" test "$inst_exit" = "1"
check "unaudited rejection mentions unknown" contains "$output" "unknown"

croot="$(make_repo collision-repo)"
mkdir -p "$croot/skills/clean-skill"
printf -- '---\nname: clean-skill\ndescription: authored mine\n---\n' > "$croot/skills/clean-skill/SKILL.md"
commit_all "$croot"
output="$(manage "$croot" install.mjs acme/skills@v1 --skill clean-skill 2>&1)" && inst_exit=0 || inst_exit=$?
check "authored collision rejects" test "$inst_exit" = "1"
check "authored collision is reported" contains "$output" "collision"
check "authored skill untouched" contains "$(cat "$croot/skills/clean-skill/SKILL.md")" "authored mine"

aroot2="$(make_repo allowlist-repo)"
printf '{ "sources": { "allow": ["other/skills"] } }\n' > "$aroot2/skills-policy.jsonc"
output="$(manage "$aroot2" install.mjs acme/skills@v1 --skill clean-skill 2>&1)" && inst_exit=0 || inst_exit=$?
check "allowlist rejects other sources" test "$inst_exit" = "1"
check "allowlist rejection is reported" contains "$output" "allow"

printf '{ "audit": { "onUnknown": "allow" } }\n' > "$aroot2/skills-policy.jsonc"
output="$(manage "$aroot2" install.mjs acme/skills@v1 --skill ghost-skill 2>&1)" && inst_exit=0 || inst_exit=$?
check "onUnknown allow installs unaudited skill" test "$inst_exit" = "0"

droot="$(make_repo dirty-repo)"
mkdir -p "$droot/.agents/skills/dirty-one"
printf -- '---\nname: dirty-one\ndescription: x\n---\n' > "$droot/.agents/skills/dirty-one/SKILL.md"
output="$(manage "$droot" install.mjs acme/skills@v1 --skill clean-skill 2>&1)" && inst_exit=0 || inst_exit=$?
check "dirty managed tree rejects install" test "$inst_exit" = "1"
check "dirty rejection is reported" contains "$output" "dirty"

# === patch create / sync =====================================================
proot="$(make_repo patch-repo)"
manage "$proot" install.mjs acme/skills@v1 --skill clean-skill >/dev/null
commit_all "$proot"
printf -- '---\nname: clean-skill\ndescription: upstream clean-skill skill\n---\n\n# clean-skill\n\nline ONE local\nline two\n' > "$proot/.agents/skills/clean-skill/SKILL.md"
printf 'local notes\n' > "$proot/.agents/skills/clean-skill/notes.md"

output="$(manage "$proot" patch.mjs create clean-skill --reason "Use local line one" 2>&1)" && patch_exit=0 || patch_exit=$?
check "patch create passes" test "$patch_exit" = "0"
check "patch file created" test -f "$proot/.skills/patches/clean-skill/01-use-local-line-one.patch"
check "patch registry records reason" contains "$(cat "$proot/.skills/patches/registry.json")" "Use local line one"
check "patch diff carries repo paths" contains "$(cat "$proot/.skills/patches/clean-skill/01-use-local-line-one.patch")" "a/.agents/skills/clean-skill/SKILL.md"
check "patch captures added file" contains "$(cat "$proot/.skills/patches/clean-skill/01-use-local-line-one.patch")" "notes.md"

printf 'extra file\n' > "$proot/.agents/skills/clean-skill/extra.md"
output="$(manage "$proot" patch.mjs create clean-skill --reason "Add extra file" 2>&1)" && patch_exit=0 || patch_exit=$?
check "second patch create passes" test "$patch_exit" = "0"
check "second patch is incremental" contains "$(cat "$proot/.skills/patches/clean-skill/02-add-extra-file.patch")" "extra.md"
if grep -q '^-line one$' "$proot/.skills/patches/clean-skill/02-add-extra-file.patch"; then inc_exit=1; else inc_exit=0; fi
check "second patch does not recapture the first removal" test "$inc_exit" = "0"
check "no-change patch is rejected" contains "$(manage "$proot" patch.mjs create clean-skill --reason "Nothing" 2>&1)" "no changes"
commit_all "$proot"

output="$(manage "$proot" patch.mjs list 2>&1)"
check "patch list shows both patches" contains "$output" "02-add-extra-file.patch"
check "patch list shows reasons" contains "$output" "Use local line one"

output="$(manage "$proot" sync.mjs clean-skill 2>&1)" && sync_exit=0 || sync_exit=$?
check "sync passes on a clean patched tree" test "$sync_exit" = "0"
check "sync keeps the local edit" contains "$(cat "$proot/.agents/skills/clean-skill/SKILL.md")" "line ONE local"
check "sync keeps the added file" test -f "$proot/.agents/skills/clean-skill/notes.md"

output="$(manage "$proot" patch.mjs remove clean-skill 1 2>&1)" && patch_exit=0 || patch_exit=$?
check "patch remove passes" test "$patch_exit" = "0"
check "patch remove unapplies that patch" contains "$(cat "$proot/.agents/skills/clean-skill/SKILL.md")" "line one"
check "patch remove keeps the independent later patch" test -f "$proot/.agents/skills/clean-skill/extra.md"
check "patch remove drops the registry entry" contains "$(cat "$proot/.skills/patches/registry.json")" "02-add-extra-file.patch"
commit_all "$proot"
output="$(manage "$proot" sync.mjs clean-skill 2>&1)" && sync_exit=0 || sync_exit=$?
check "sync passes after patch removal" test "$sync_exit" = "0"

# Drift: committed tree no longer equals pristine-plus-patches.
droot2="$(make_repo drift-repo)"
manage "$droot2" install.mjs acme/skills@v1 --skill clean-skill >/dev/null
commit_all "$droot2"
sed -i 's/line one/line ONE local/' "$droot2/.agents/skills/clean-skill/SKILL.md"
manage "$droot2" patch.mjs create clean-skill --reason "Local line" >/dev/null
commit_all "$droot2"
sed -i 's/line ONE local/tampered line/' "$droot2/.agents/skills/clean-skill/SKILL.md"
commit_all "$droot2"
output="$(manage "$droot2" sync.mjs clean-skill 2>&1)" && sync_exit=0 || sync_exit=$?
check "sync rejects a drifted tree" test "$sync_exit" = "1"
check "drifted tree is left as committed" contains "$(cat "$droot2/.agents/skills/clean-skill/SKILL.md")" "tampered line"

# Drift outside patch hunks: an extra committed file sync must reject.
sroot="$(make_repo sync-drift-repo)"
manage "$sroot" install.mjs acme/skills@v1 --skill clean-skill >/dev/null
commit_all "$sroot"
sed -i 's/line two/line two local/' "$sroot/.agents/skills/clean-skill/SKILL.md"
manage "$sroot" patch.mjs create clean-skill --reason "Local line two" >/dev/null
commit_all "$sroot"
printf 'drift\n' > "$sroot/.agents/skills/clean-skill/drift-extra.md"
commit_all "$sroot"
output="$(manage "$sroot" sync.mjs clean-skill 2>&1)" && sync_exit=0 || sync_exit=$?
check "sync rejects drift outside patch hunks" test "$sync_exit" = "1"
check "outside-hunk drift is reported" contains "$output" "differs from pristine"
check "outside-hunk drift survives rollback" test -f "$sroot/.agents/skills/clean-skill/drift-extra.md"
rm "$sroot/.agents/skills/clean-skill/drift-extra.md"
commit_all "$sroot"
output="$(manage "$sroot" sync.mjs clean-skill 2>&1)" && sync_exit=0 || sync_exit=$?
check "sync passes once drift is removed" test "$sync_exit" = "0"

# Binary and authored guards.
broot="$(make_repo binary-repo)"
manage "$broot" install.mjs acme/skills@v1 --skill clean-skill >/dev/null
commit_all "$broot"
printf '\000\001\002binary' > "$broot/.agents/skills/clean-skill/blob.bin"
output="$(manage "$broot" patch.mjs create clean-skill --reason "Add blob" 2>&1)" && patch_exit=0 || patch_exit=$?
check "binary patch rejects" test "$patch_exit" = "1"
check "binary rejection is reported" contains "$output" "binary"
rm -f "$broot/.agents/skills/clean-skill/blob.bin"
mkdir -p "$broot/skills/mine"
printf -- '---\nname: mine\ndescription: authored\n---\n' > "$broot/skills/mine/SKILL.md"
output="$(manage "$broot" patch.mjs create mine --reason "Nope" 2>&1)" && patch_exit=0 || patch_exit=$?
check "patching an authored skill rejects" test "$patch_exit" = "1"
check "authored rejection is reported" contains "$output" "authored"
output="$(manage "$broot" patch.mjs create clean-skill 2>&1)" && patch_exit=0 || patch_exit=$?
check "patch create without reason is a usage error" test "$patch_exit" = "2"

# === update ==================================================================
make_upstream acme skills v2 clean-skill ghost-skill
sed -i 's/line six/line six upstream/' "$upstream/acme--skills/v2/skills/clean-skill/SKILL.md"

# Happy path: upstream changes line one, patch changes line two.
uroot="$(make_repo update-repo)"
manage "$uroot" install.mjs acme/skills@v1 --skill clean-skill >/dev/null
commit_all "$uroot"
sed -i 's/line two/line two local/' "$uroot/.agents/skills/clean-skill/SKILL.md"
manage "$uroot" patch.mjs create clean-skill --reason "Local line two" >/dev/null
commit_all "$uroot"
output="$(manage "$uroot" update.mjs clean-skill 2>&1)" && upd_exit=0 || upd_exit=$?
check "update passes with independent patch" test "$upd_exit" = "0"
check "update takes upstream line" contains "$(cat "$uroot/.agents/skills/clean-skill/SKILL.md")" "line six upstream"
check "update reapplies local patch" contains "$(cat "$uroot/.agents/skills/clean-skill/SKILL.md")" "line two local"
check "update moves the lock commit" contains "$(cat "$uroot/skills-lock.json")" '"commit": "v2"'

# Conflict: patch and upstream both change line one.
make_upstream acme skills v3 clean-skill ghost-skill
sed -i 's/line one/line one upstream/' "$upstream/acme--skills/v3/skills/clean-skill/SKILL.md"
croot2="$(make_repo conflict-repo)"
manage "$croot2" install.mjs acme/skills@v1 --skill clean-skill >/dev/null
commit_all "$croot2"
sed -i 's/line one/line one local conflict/' "$croot2/.agents/skills/clean-skill/SKILL.md"
manage "$croot2" patch.mjs create clean-skill --reason "Local line one" >/dev/null
commit_all "$croot2"
output="$(manage "$croot2" update.mjs clean-skill 2>&1)" && upd_exit=0 || upd_exit=$?
check "conflicting update rejects" test "$upd_exit" = "1"
check "conflict names the patch" contains "$output" "01-local-line-one.patch"
check "conflict rolls back the tree" contains "$(cat "$croot2/.agents/skills/clean-skill/SKILL.md")" "line one local conflict"
check "conflict rolls back the lock" contains "$(cat "$croot2/skills-lock.json")" '"commit": "v1"'

# Audit gate: unaudited installed skill, policy tightened to reject unknowns.
groot="$(make_repo update-audit-repo)"
printf '{ "audit": { "onUnknown": "allow" } }\n' > "$groot/skills-policy.jsonc"
manage "$groot" install.mjs acme/skills@v1 --skill ghost-skill >/dev/null
commit_all "$groot"
printf '{}\n' > "$groot/skills-policy.jsonc"
commit_all "$groot"
sed -i 's/line one/line one upstream/' "$upstream/acme--skills/v2/skills/ghost-skill/SKILL.md"
output="$(manage "$groot" update.mjs ghost-skill 2>&1)" && upd_exit=0 || upd_exit=$?
check "update audit gate rejects unknown verdict" test "$upd_exit" = "1"
check "update audit gate reports unknown" contains "$output" "unknown"
check "update audit gate leaves lock untouched" contains "$(cat "$groot/skills-lock.json")" '"commit": "v1"'

# === remove ==================================================================
rroot="$(make_repo remove-repo)"
manage "$rroot" install.mjs acme/skills@v1 --skill clean-skill >/dev/null
commit_all "$rroot"
sed -i 's/line two/line two local/' "$rroot/.agents/skills/clean-skill/SKILL.md"
manage "$rroot" patch.mjs create clean-skill --reason "Local line two" >/dev/null
mkdir -p "$rroot/skills/mine"
printf -- '---\nname: mine\ndescription: authored\n---\n' > "$rroot/skills/mine/SKILL.md"
commit_all "$rroot"

output="$(manage "$rroot" remove.mjs mine 2>&1)" && rem_exit=0 || rem_exit=$?
check "removing an authored skill rejects" test "$rem_exit" = "1"
check "authored removal rejection is reported" contains "$output" "authored"
check "authored skill remains" test -f "$rroot/skills/mine/SKILL.md"

output="$(manage "$rroot" remove.mjs clean-skill 2>&1)" && rem_exit=0 || rem_exit=$?
check "remove installed passes" test "$rem_exit" = "0"
check "installed folder removed" test ! -e "$rroot/.agents/skills/clean-skill"
check "lock entry removed" contains "$(cat "$rroot/skills-lock.json")" '"skills": {}'
check "patch directory removed" test ! -e "$rroot/.skills/patches/clean-skill"
check "patch registry entry removed" contains "$(cat "$rroot/.skills/patches/registry.json")" '"patches": {}'

output="$(manage "$rroot" remove.mjs nosuch-skill 2>&1)" && rem_exit=0 || rem_exit=$?
check "removing an unknown skill rejects" test "$rem_exit" = "1"

# Orphan patches: skill manually removed from tree+lock, patches remain.
oroot="$(make_repo orphan-repo)"
printf '{ "audit": { "onUnknown": "allow" } }\n' > "$oroot/skills-policy.jsonc"
manage "$oroot" install.mjs acme/skills@v1 --skill ghost-skill >/dev/null
commit_all "$oroot"
sed -i 's/line two/line two local/' "$oroot/.agents/skills/ghost-skill/SKILL.md"
manage "$oroot" patch.mjs create ghost-skill --reason "Local line" >/dev/null
commit_all "$oroot"
rm -rf "$oroot/.agents/skills/ghost-skill"
jq 'del(.skills["ghost-skill"])' "$oroot/skills-lock.json" > "$oroot/lock.tmp" && mv "$oroot/lock.tmp" "$oroot/skills-lock.json"
commit_all "$oroot"
output="$(manage "$oroot" remove.mjs ghost-skill 2>&1)" && rem_exit=0 || rem_exit=$?
check "orphan patch cleanup passes" test "$rem_exit" = "0"
check "orphan cleanup is reported" contains "$output" "already absent"
check "orphan patch directory removed" test ! -e "$oroot/.skills/patches/ghost-skill"

# === verify ==================================================================
vroot="$(make_repo verify-repo)"
mkdir -p "$vroot/skills/local-one"
printf -- '---\nname: local-one\ndescription: authored\n---\n' > "$vroot/skills/local-one/SKILL.md"
manage "$vroot" install.mjs acme/skills@v1 --skill clean-skill >/dev/null
commit_all "$vroot"
sed -i 's/line two/line two local/' "$vroot/.agents/skills/clean-skill/SKILL.md"
manage "$vroot" patch.mjs create clean-skill --reason "Local line two" >/dev/null
printf '# Skills\n\n- `local-one` authored\n- `clean-skill` installed\n' > "$vroot/catalog.md"
commit_all "$vroot"

output="$(manage "$vroot" verify.mjs 2>&1)" && ver_exit=0 || ver_exit=$?
check "verify passes on a coherent tree" test "$ver_exit" = "0"
check "verify reports ok" contains "$output" "ok"
output="$(manage "$vroot" verify.mjs --json 2>&1)"
check "verify --json reports ok" contains "$output" '"ok": true'

sed -i 's/line two local/tampered/' "$vroot/.agents/skills/clean-skill/SKILL.md"
output="$(manage "$vroot" verify.mjs 2>&1)" && ver_exit=0 || ver_exit=$?
check "verify rejects patch drift" test "$ver_exit" = "1"
check "patch drift is reported" contains "$output" "patch"
git -C "$vroot" checkout -- .agents

printf 'orphan\n' > "$vroot/.skills/patches/clean-skill/99-orphan.patch"
output="$(manage "$vroot" verify.mjs 2>&1)" && ver_exit=0 || ver_exit=$?
check "verify rejects orphan patch files" test "$ver_exit" = "1"
check "orphan patch is reported" contains "$output" "orphan"
rm "$vroot/.skills/patches/clean-skill/99-orphan.patch"

mkdir -p "$vroot/.opencode/skills/local-one"
printf -- '---\nname: local-one\ndescription: duplicate authored\n---\n' > "$vroot/.opencode/skills/local-one/SKILL.md"
output="$(manage "$vroot" verify.mjs 2>&1)" && ver_exit=0 || ver_exit=$?
check "verify rejects duplicate authored IDs" test "$ver_exit" = "1"
check "duplicate authored is reported" contains "$output" "duplicate authored"
rm -rf "$vroot/.opencode/skills/local-one"

jq 'del(.skills["clean-skill"].commit)' "$vroot/skills-lock.json" > "$vroot/lock.tmp" && mv "$vroot/lock.tmp" "$vroot/skills-lock.json"
output="$(manage "$vroot" verify.mjs 2>&1)" && ver_exit=0 || ver_exit=$?
check "verify rejects a missing pin" test "$ver_exit" = "1"
check "missing pin is reported" contains "$output" "commit"
git -C "$vroot" checkout -- skills-lock.json

rm -rf "$vroot/.agents/skills/clean-skill"
output="$(manage "$vroot" verify.mjs 2>&1)" && ver_exit=0 || ver_exit=$?
check "verify rejects a missing installed folder" test "$ver_exit" = "1"
git -C "$vroot" checkout -- .agents

cp "$audit_fixture" "$tmp/audit-backup.json"
jq '.["acme/skills"]["clean-skill"].snyk.risk = "high"' "$audit_fixture" > "$tmp/audit3.json" && mv "$tmp/audit3.json" "$audit_fixture"
output="$(manage "$vroot" verify.mjs --online 2>&1)" && ver_exit=0 || ver_exit=$?
check "verify --online rejects a newly flagged skill" test "$ver_exit" = "1"
check "online audit rejection is reported" contains "$output" "high"
cp "$tmp/audit-backup.json" "$audit_fixture"
output="$(manage "$vroot" verify.mjs --online 2>&1)" && ver_exit=0 || ver_exit=$?
check "verify --online passes clean skills" test "$ver_exit" = "0"

report
