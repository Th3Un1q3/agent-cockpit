import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { ManageError } from "./errors.mjs";
import { parseGitHubSource } from "./skills-cli.mjs";

export const AUTHORED_ROOTS = ["skills", ".opencode/skills", ".claude/skills"];
export const SHARED_ROOT = ".agents/skills";
export const BUILTIN_IDS = ["opencode", "report", "browser"];

export function loadLock(root) {
  const path = join(root, "skills-lock.json");
  if (!existsSync(path)) return { exists: false, skills: {} };
  let data;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new ManageError(`${path}: ${error.message}`, 2);
  }
  if (typeof data !== "object" || data === null || Array.isArray(data) || typeof data.skills !== "object" || data.skills === null) {
    throw new ManageError(`${path}: expected a lock object with a "skills" map`, 2);
  }
  return { exists: true, data, skills: data.skills };
}

function scanContainer(rootAbs, relRoot, maxDepth = 3) {
  const base = join(rootAbs, relRoot);
  const found = [];
  if (!existsSync(base)) return found;
  const visit = (dir, depth) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const child = join(dir, entry.name);
      if (existsSync(join(child, "SKILL.md"))) {
        found.push({ id: entry.name, path: relative(rootAbs, child).split("\\").join("/"), root: relRoot });
      } else if (depth < maxDepth) {
        visit(child, depth + 1);
      }
    }
  };
  visit(base, 1);
  return found;
}

function realSkillPath(root, relPath) {
  try { return realpathSync(join(root, relPath, "SKILL.md")); }
  catch { return join(root, relPath, "SKILL.md"); }
}

export function deriveOwnership(root) {
  const lock = loadLock(root);
  const installed = Object.entries(lock.skills).map(([id, entry]) => {
    const parsed = entry?.source ? parseGitHubSource(String(entry.source)) : null;
    return {
      id,
      entry: entry ?? {},
      source: parsed?.ownerRepo ?? String(entry?.source ?? ""),
      sourceRaw: String(entry?.source ?? ""),
      commit: entry?.commit ?? null,
      ref: entry?.ref ?? null,
      skillPath: entry?.skillPath ?? null,
      originalName: entry?.skillName ?? id,
    };
  });
  const installedIds = new Set(installed.map((entry) => entry.id));

  const seenRealPaths = new Set(installed.map((entry) => realSkillPath(root, join(SHARED_ROOT, entry.id))));
  const authored = [];
  const addAuthored = (candidate, shared) => {
    const real = realSkillPath(root, candidate.path);
    if (seenRealPaths.has(real)) return;
    seenRealPaths.add(real);
    authored.push({ ...candidate, shared });
  };

  for (const relRoot of AUTHORED_ROOTS) {
    for (const candidate of scanContainer(root, relRoot)) addAuthored(candidate, false);
  }
  for (const candidate of scanContainer(root, SHARED_ROOT, 1)) {
    if (installedIds.has(candidate.id)) continue;
    addAuthored(candidate, true);
  }

  const authoredById = new Map();
  for (const entry of authored) {
    if (!authoredById.has(entry.id)) authoredById.set(entry.id, []);
    authoredById.get(entry.id).push(entry);
  }
  const duplicateAuthoredIds = [...authoredById.entries()]
    .filter(([, entries]) => entries.length > 1)
    .map(([id]) => id)
    .sort();

  return {
    lockExists: lock.exists,
    installed,
    installedById: new Map(installed.map((entry) => [entry.id, entry])),
    authored,
    authoredById,
    duplicateAuthoredIds,
  };
}

export function installedDirIds(root) {
  return scanContainer(root, SHARED_ROOT, 1).map((entry) => entry.id).sort();
}

export function authoredIdSet(derived) {
  return new Set(derived.authored.map((entry) => entry.id));
}
