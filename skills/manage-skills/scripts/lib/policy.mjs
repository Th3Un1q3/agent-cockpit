import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ManageError } from "./errors.mjs";
import { parseJsonc } from "./jsonc.mjs";

export const SEVERITIES = ["safe", "low", "medium", "high", "critical"];

const TOP_KEYS = ["patchDir", "audit", "sources", "cli"];
const AUDIT_KEYS = ["maxSeverity", "onUnknown", "exclude"];
const SOURCE_KEYS = ["allow", "requirePin"];
const CLI_KEYS = ["version"];
const OWNER_REPO = /^[A-Za-z0-9_.-]+\/(\*|[A-Za-z0-9_.-]+)$/;
const EXCLUDE_PATTERN = /^[A-Za-z0-9_.-]+\/(\*|[A-Za-z0-9_.-]+)(@.+)?$/;

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkKeys(object, allowed, where) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      throw new ManageError(`${where}: unknown policy key "${key}"`, 2);
    }
  }
}

export function validatePolicy(policy, where, { partial = false } = {}) {
  if (!isPlainObject(policy)) throw new ManageError(`${where}: policy must be a JSON object`, 2);
  checkKeys(policy, TOP_KEYS, where);
  const required = (key) => {
    if (!partial && policy[key] === undefined) {
      throw new ManageError(`${where}: missing policy key "${key}"`, 2);
    }
  };
  for (const key of TOP_KEYS) required(key);

  if (policy.patchDir !== undefined) {
    const value = policy.patchDir;
    if (typeof value !== "string" || value.trim() === "" || value.startsWith("/") || value.split(/[\\/]/).includes("..")) {
      throw new ManageError(`${where}: "patchDir" must be a non-empty relative path inside the project`, 2);
    }
  }
  if (policy.audit !== undefined) {
    if (!isPlainObject(policy.audit)) throw new ManageError(`${where}: "audit" must be an object`, 2);
    checkKeys(policy.audit, AUDIT_KEYS, `${where} audit`);
    if (!partial) for (const key of AUDIT_KEYS) {
      if (policy.audit[key] === undefined) throw new ManageError(`${where}: missing policy key "audit.${key}"`, 2);
    }
    if (policy.audit.maxSeverity !== undefined && !SEVERITIES.includes(policy.audit.maxSeverity)) {
      throw new ManageError(`${where}: "audit.maxSeverity" must be one of ${SEVERITIES.join(", ")}`, 2);
    }
    if (policy.audit.onUnknown !== undefined && !["reject", "allow"].includes(policy.audit.onUnknown)) {
      throw new ManageError(`${where}: "audit.onUnknown" must be "reject" or "allow"`, 2);
    }
    if (policy.audit.exclude !== undefined) {
      if (!Array.isArray(policy.audit.exclude) || policy.audit.exclude.some((e) => typeof e !== "string" || !EXCLUDE_PATTERN.test(e))) {
        throw new ManageError(`${where}: "audit.exclude" entries must look like "owner/repo" or "owner/repo@skill"`, 2);
      }
    }
  }
  if (policy.sources !== undefined) {
    if (!isPlainObject(policy.sources)) throw new ManageError(`${where}: "sources" must be an object`, 2);
    checkKeys(policy.sources, SOURCE_KEYS, `${where} sources`);
    if (!partial) for (const key of SOURCE_KEYS) {
      if (policy.sources[key] === undefined) throw new ManageError(`${where}: missing policy key "sources.${key}"`, 2);
    }
    if (policy.sources.allow !== undefined) {
      if (!Array.isArray(policy.sources.allow) || policy.sources.allow.some((e) => typeof e !== "string" || !OWNER_REPO.test(e))) {
        throw new ManageError(`${where}: "sources.allow" entries must look like "owner/repo"`, 2);
      }
    }
    if (policy.sources.requirePin !== undefined && typeof policy.sources.requirePin !== "boolean") {
      throw new ManageError(`${where}: "sources.requirePin" must be true or false`, 2);
    }
  }
  if (policy.cli !== undefined) {
    if (!isPlainObject(policy.cli)) throw new ManageError(`${where}: "cli" must be an object`, 2);
    checkKeys(policy.cli, CLI_KEYS, `${where} cli`);
    if (!partial && policy.cli.version === undefined) {
      throw new ManageError(`${where}: missing policy key "cli.version"`, 2);
    }
    if (policy.cli.version !== undefined && !/^\d+\.\d+\.\d+$/.test(policy.cli.version)) {
      throw new ManageError(`${where}: "cli.version" must be an exact version like "1.10.1"`, 2);
    }
  }
  return policy;
}

export function deepMerge(base, override) {
  if (!isPlainObject(base) || !isPlainObject(override)) return override;
  const out = { ...base };
  for (const [key, value] of Object.entries(override)) {
    out[key] = isPlainObject(value) && isPlainObject(out[key]) ? deepMerge(out[key], value) : value;
  }
  return out;
}

export function loadPolicy(root, skillDir) {
  const defaultPath = join(skillDir, "policy.default.jsonc");
  if (!existsSync(defaultPath)) throw new ManageError(`shipped default policy is missing: ${defaultPath}`, 2);
  const defaults = validatePolicy(parseJsonc(readFileSync(defaultPath, "utf8"), defaultPath), defaultPath);
  const rootPolicyPath = join(root, "skills-policy.jsonc");
  let merged = defaults;
  let overrideUsed = false;
  if (existsSync(rootPolicyPath)) {
    const override = parseJsonc(readFileSync(rootPolicyPath, "utf8"), rootPolicyPath);
    validatePolicy(override, rootPolicyPath, { partial: true });
    merged = deepMerge(defaults, override);
    overrideUsed = true;
  }
  validatePolicy(merged, "effective policy");
  const patchDirAbs = resolve(root, merged.patchDir);
  return {
    policy: merged,
    rootPolicyPath,
    overrideUsed,
    patchDirAbs,
    patchRegistryPath: join(patchDirAbs, "registry.json"),
  };
}

export function sourceAllowed(allow, ownerRepo) {
  if (!allow || allow.length === 0) return true;
  const target = ownerRepo.toLowerCase();
  return allow.some((entry) => {
    const pattern = entry.toLowerCase();
    if (pattern === "*") return true;
    if (pattern.endsWith("/*")) return target.startsWith(pattern.slice(0, -1));
    return pattern === target;
  });
}

export function isAuditExcluded(exclude, ownerRepo, skillSlug) {
  if (!exclude || exclude.length === 0) return false;
  const repoLower = ownerRepo.toLowerCase();
  const skillLower = skillSlug?.toLowerCase();
  for (const raw of exclude) {
    const entry = raw.trim().toLowerCase();
    const at = entry.indexOf("@");
    if (at === -1) {
      if (entry === repoLower || entry.endsWith("/*") && repoLower.startsWith(entry.slice(0, -1))) return true;
    } else if (skillLower !== undefined) {
      const entryRepo = entry.slice(0, at);
      const entrySkill = entry.slice(at + 1);
      const repoMatches = entryRepo === repoLower || (entryRepo.endsWith("/*") && repoLower.startsWith(entryRepo.slice(0, -1)));
      if (repoMatches && (entrySkill === "*" || entrySkill === skillLower)) return true;
    }
  }
  return false;
}
