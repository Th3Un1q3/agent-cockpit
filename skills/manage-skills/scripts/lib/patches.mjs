import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { ManageError } from "./errors.mjs";
import { makeScratchDir, runGit } from "./repo.mjs";
import { runSkills } from "./skills-cli.mjs";

const SKILL_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function emptyRegistry() {
  return { version: 1, patches: {} };
}

export function validatePatchRegistry(data, origin = "patch registry") {
  const bad = (msg) => { throw new ManageError(`${origin}: ${msg}`, 2); };
  if (typeof data !== "object" || data === null || Array.isArray(data)) bad("must be a JSON object");
  for (const key of Object.keys(data)) if (!["version", "patches"].includes(key)) bad(`unknown key "${key}"`);
  if (data.version !== 1) bad('"version" must be 1');
  if (typeof data.patches !== "object" || data.patches === null || Array.isArray(data.patches)) bad('"patches" must be an object keyed by skill ID');
  const seenFiles = new Set();
  for (const [id, entries] of Object.entries(data.patches)) {
    if (!SKILL_ID.test(id)) bad(`invalid skill ID "${id}"`);
    if (!Array.isArray(entries)) bad(`patches for "${id}" must be an array`);
    for (const entry of entries) {
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) bad(`patch entry for "${id}" must be an object`);
      for (const key of Object.keys(entry)) if (!["file", "reason"].includes(key)) bad(`unknown patch key "${key}" for "${id}"`);
      if (typeof entry.file !== "string" || !entry.file.startsWith(`${id}/`) || !entry.file.endsWith(".patch")) {
        bad(`patch file for "${id}" must look like "${id}/NN-slug.patch", got "${entry.file}"`);
      }
      if (entry.file.split("/").includes("..") || entry.file.startsWith("/") || entry.file.includes("\\")) {
        bad(`patch file for "${id}" must be a relative path inside the patch directory`);
      }
      if (typeof entry.reason !== "string" || entry.reason.trim() === "") bad(`patch "${entry.file}" needs a non-empty "reason"`);
      if (seenFiles.has(entry.file)) bad(`duplicate patch file "${entry.file}"`);
      seenFiles.add(entry.file);
    }
  }
  return data;
}

export function loadPatchRegistry(loadedPolicy) {
  const path = loadedPolicy.patchRegistryPath;
  if (!existsSync(path)) return { exists: false, data: emptyRegistry() };
  let data;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new ManageError(`${path}: ${error.message}`, 2);
  }
  return { exists: true, data: validatePatchRegistry(data, path) };
}

export function savePatchRegistry(loadedPolicy, data) {
  validatePatchRegistry(data);
  const sorted = { version: 1, patches: {} };
  for (const id of Object.keys(data.patches).sort()) sorted.patches[id] = data.patches[id];
  mkdirSync(loadedPolicy.patchDirAbs, { recursive: true });
  writeFileSync(loadedPolicy.patchRegistryPath, `${JSON.stringify(sorted, null, 2)}\n`);
}

export function listPatchFiles(loadedPolicy) {
  const base = loadedPolicy.patchDirAbs;
  if (!existsSync(base)) return [];
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.name.endsWith(".patch")) files.push(relative(base, abs).split("\\").join("/"));
    }
  };
  walk(base);
  return files.sort();
}

export function slugifyReason(reason) {
  const slug = reason.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/g, "");
  return slug || "patch";
}

export function nextPatchFile(id, entries, existingFiles) {
  let max = 0;
  const consider = (file) => {
    const match = file.match(/^(\d+)-/);
    if (match) max = Math.max(max, Number(match[1]));
  };
  for (const entry of entries) consider(entry.file.split("/").pop());
  for (const file of existingFiles) if (file.startsWith(`${id}/`)) consider(file.split("/").pop());
  return max + 1;
}

export function formatPatchNumber(n) {
  return String(n).padStart(2, "0");
}

export function patchAbsPath(loadedPolicy, file) {
  return join(loadedPolicy.patchDirAbs, file);
}

export function isBinaryPatchText(text) {
  return /^(Binary files .* differ|GIT binary patch)/m.test(text);
}

function applyArgs(absPath, reverse) {
  return ["apply", "--ignore-space-change", "--whitespace=nowarn", ...(reverse ? ["--reverse"] : []), absPath];
}

export function checkPatch(root, absPath, reverse) {
  const result = runGit(root, ["apply", "--check", "--ignore-space-change", "--whitespace=nowarn", ...(reverse ? ["--reverse"] : []), absPath], { check: false });
  return result.status === 0;
}

function applyOrThrow(root, absPath, file, reverse) {
  const result = runGit(root, applyArgs(absPath, reverse), { check: false });
  if (result.status !== 0) {
    const detail = [result.stderr, result.stdout].filter(Boolean).join("").trim().split(/\r?\n/).slice(0, 6).join("\n");
    throw new ManageError(`patch ${file} does not apply cleanly${reverse ? " in reverse" : ""}:\n${detail}`);
  }
}

// Replay one skill's patches. Modes:
//  - "forward": tree is pristine; apply in registry order.
//  - "sync": tree is patched; require every patch to reverse-check, reverse
//    all, then forward all (proves the tree is patches-on-pristine).
//  - "auto": after a CLI update — if the tree is still patched, reverse then
//    forward; otherwise forward onto the new pristine tree.
export function replayPatches(root, id, loadedPolicy, registry, mode) {
  const entries = registry.data.patches[id] ?? [];
  if (entries.length === 0) return [];
  const paths = entries.map((entry) => ({ file: entry.file, abs: patchAbsPath(loadedPolicy, entry.file) }));
  for (const p of paths) {
    if (!existsSync(p.abs)) throw new ManageError(`registered patch is missing: ${p.file}`);
  }
  const reverseAll = [...paths].reverse();
  if (mode === "sync" || (mode === "auto" && reverseAll.every((p) => checkPatch(root, p.abs, true)))) {
    for (const p of reverseAll) {
      if (!checkPatch(root, p.abs, true)) {
        throw new ManageError(`patch ${p.file} is not cleanly applied; the tree has drifted from pristine-plus-patches (capture edits with patch create, or restore the committed tree)`);
      }
      applyOrThrow(root, p.abs, p.file, true);
    }
  }
  for (const p of paths) applyOrThrow(root, p.abs, p.file, false);
  return paths.map((p) => p.file);
}

export function reverseAppliesCleanly(root, id, loadedPolicy, registry) {
  const entries = registry.data.patches[id] ?? [];
  if (entries.length === 0) return true;
  return [...entries].reverse().every((entry) => {
    const abs = patchAbsPath(loadedPolicy, entry.file);
    return existsSync(abs) && checkPatch(root, abs, true);
  });
}

export function applyPatchFile(root, absPath, file, reverse = false) {
  applyOrThrow(root, absPath, file, reverse);
}

// Restore pristine content for one locked skill into a scratch project via
// a filtered single-entry lock. Returns the skill directory in scratch and
// a cleanup for the whole scratch tree.
export function capturePristineTree(root, id, lockEntry, loadedPolicy) {
  const scratch = makeScratchDir(root, "manage-skills-pristine-");
  try {
    writeFileSync(join(scratch, "skills-lock.json"), `${JSON.stringify({ version: 2, skills: { [id]: lockEntry } }, null, 2)}\n`);
    runSkills(["install", "-a", "opencode", "--force"], { cwd: scratch, version: loadedPolicy.policy.cli.version });
    const dir = join(scratch, ".agents", "skills", id);
    if (!existsSync(join(dir, "SKILL.md"))) {
      throw new ManageError(`pristine restore did not produce skill "${id}"`);
    }
    return { scratch, dir, cleanup: () => rmSync(scratch, { recursive: true, force: true }) };
  } catch (error) {
    rmSync(scratch, { recursive: true, force: true });
    throw error;
  }
}

// Pristine plus already-registered patches applied in scratch: the baseline
// for an incremental patch diff.
export function captureBaseTree(root, id, lockEntry, loadedPolicy, registry) {
  const pristine = capturePristineTree(root, id, lockEntry, loadedPolicy);
  try {
    const existing = registry.data.patches[id] ?? [];
    if (existing.length > 0) {
      spawnSync("git", ["-C", pristine.scratch, "init", "-q"], { encoding: "utf8" });
      for (const entry of existing) {
        applyOrThrow(pristine.scratch, patchAbsPath(loadedPolicy, entry.file), entry.file, false);
      }
    }
    return pristine;
  } catch (error) {
    pristine.cleanup();
    throw error;
  }
}

// Compare two skill trees by relative path and file content. Returns the
// relative paths that differ or exist on only one side.
export function compareTrees(leftDir, rightDir) {
  const snapshot = (dir) => {
    const map = new Map();
    const walk = (current, rel) => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const childRel = rel ? `${rel}/${entry.name}` : entry.name;
        const childAbs = join(current, entry.name);
        if (entry.isDirectory()) walk(childAbs, childRel);
        else if (entry.isFile()) map.set(childRel, createHash("sha256").update(readFileSync(childAbs)).digest("hex"));
      }
    };
    if (existsSync(dir)) walk(dir, "");
    return map;
  };
  const left = snapshot(leftDir);
  const right = snapshot(rightDir);
  const differing = [];
  for (const key of new Set([...left.keys(), ...right.keys()])) {
    if (left.get(key) !== right.get(key)) differing.push(key);
  }
  return differing.sort();
}

// Unified diff of baseDir -> the edited tree, with paths rewritten to the
// repo-root-relative installed location so `git apply` works from the root.
export function diffAgainstBase(root, id, baseDir) {
  const editedDir = join(root, ".agents", "skills", id);
  const result = spawnSync("git", ["diff", "--no-index", "--", baseDir, editedDir], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.status !== 0 && result.status !== 1) {
    throw new ManageError(`cannot diff "${id}" against pristine content: ${(result.stderr || "").trim()}`);
  }
  const text = (result.stdout || "")
    .split(`a${baseDir}/`).join(`a/.agents/skills/${id}/`)
    .split(`b${editedDir}/`).join(`b/.agents/skills/${id}/`);
  return { text, changed: result.status === 1 && text.trim() !== "" };
}
