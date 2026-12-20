#!/usr/bin/env node
// Validate commit messages against the repository's Conventional Commits
// policy. The commit-msg hook passes a message file; manual runs can check
// HEAD (the default) or an explicit git revision range.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const POLICY_FILE = "commit-policy.jsonc";
const POLICY_KEYS = ["types", "scopes", "failureMessage"];
const HEADER = /^([^()\s!:]+)(?:\(([^()\r\n]+)\))?(!)?: (.+)$/;
const EXEMPT_HEADERS = [/^Merge /, /^Revert ".+"$/, /^(fixup|squash)! /];
const BREAKING_FOOTER = /^(BREAKING CHANGE|BREAKING-CHANGE)\b/;
const VALID_BREAKING_FOOTER = /^(BREAKING CHANGE|BREAKING-CHANGE): \S/;

const USAGE = "usage: commit-check.mjs [--message-file <path>] [<rev-range>] [--root <path>]\n";

class CheckError extends Error {
  constructor(message, exitCode = 2) {
    super(message);
    this.exitCode = exitCode;
  }
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stripComments(text) {
  let output = "";
  let index = 0;
  let inString = false;
  while (index < text.length) {
    const character = text[index];
    const next = text[index + 1];
    if (inString) {
      output += character;
      if (character === "\\") {
        output += next ?? "";
        index += 2;
        continue;
      }
      if (character === '"') inString = false;
      index += 1;
      continue;
    }
    if (character === '"') {
      inString = true;
      output += character;
      index += 1;
      continue;
    }
    if (character === "/" && next === "/") {
      while (index < text.length && text[index] !== "\n") index += 1;
      continue;
    }
    if (character === "/" && next === "*") {
      index += 2;
      while (index < text.length && !(text[index] === "*" && text[index + 1] === "/")) index += 1;
      index += 2;
      continue;
    }
    output += character;
    index += 1;
  }
  return output;
}

function stripTrailingCommas(text) {
  let output = "";
  let inString = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      output += character;
      if (character === "\\") {
        output += text[index + 1] ?? "";
        index += 1;
      } else if (character === '"') {
        inString = false;
      }
      continue;
    }
    if (character === '"') {
      inString = true;
      output += character;
      continue;
    }
    if (character === ",") {
      let lookahead = index + 1;
      while (lookahead < text.length && /\s/.test(text[lookahead])) lookahead += 1;
      if (text[lookahead] === "}" || text[lookahead] === "]") continue;
    }
    output += character;
  }
  return output;
}

function parseJsonc(text) {
  return JSON.parse(stripTrailingCommas(stripComments(text)));
}

export function validatePolicy(data, origin = POLICY_FILE) {
  const bad = (message) => {
    throw new CheckError(`${origin}: ${message}`);
  };
  if (!isPlainObject(data)) bad("policy must be a JSON object");
  for (const key of Object.keys(data)) {
    if (!POLICY_KEYS.includes(key)) bad(`unknown policy key "${key}"`);
  }
  if (!Array.isArray(data.types) || data.types.length === 0 || data.types.some((type) => typeof type !== "string" || type.trim() === "")) {
    bad('"types" must be a non-empty array of strings');
  }
  if (!Array.isArray(data.scopes) || data.scopes.some((scope) => typeof scope !== "string" || scope.trim() === "")) {
    bad('"scopes" must be an array of non-empty strings');
  }
  if (typeof data.failureMessage !== "string" || data.failureMessage.trim() === "") {
    bad('"failureMessage" must be a non-empty string');
  }
  return data;
}

export function loadPolicy(root) {
  const path = join(root, POLICY_FILE);
  if (!existsSync(path)) {
    throw new CheckError(`commit policy is missing: ${POLICY_FILE}; run the conventional-commit skill init`);
  }
  let data;
  try {
    data = parseJsonc(readFileSync(path, "utf8"));
  } catch (error) {
    throw new CheckError(`${POLICY_FILE}: ${error.message}`);
  }
  return validatePolicy(data, POLICY_FILE);
}

function subjectOf(message) {
  return String(message).replace(/\r\n/g, "\n").split("\n")[0] ?? "";
}

function isExempt(subject) {
  return EXEMPT_HEADERS.some((pattern) => pattern.test(subject));
}

function validateMessage(message, policy) {
  const normalized = String(message).replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const subject = subjectOf(normalized);
  if (isExempt(subject)) return [];
  const match = HEADER.exec(subject);
  if (!match) {
    return [`subject does not follow Conventional Commits: ${JSON.stringify(subject)}`];
  }
  const [, type, scope, , description] = match;
  const violations = [];
  if (!policy.types.includes(type)) {
    violations.push(`type "${type}" is not allowed (allowed: ${policy.types.join(", ")})`);
  }
  if (scope !== undefined && policy.scopes.length > 0 && !policy.scopes.includes(scope)) {
    violations.push(`scope "${scope}" is not allowed (allowed: ${policy.scopes.join(", ")})`);
  }
  if (description.trim() === "") {
    violations.push("description must not be empty");
  }
  for (const line of lines.slice(1)) {
    if (BREAKING_FOOTER.test(line) && !VALID_BREAKING_FOOTER.test(line)) {
      violations.push('breaking-change footer must look like "BREAKING CHANGE: <description>"');
      break;
    }
  }
  return violations;
}

function expectedFormat(policy) {
  const scopeRule = policy.scopes.length > 0
    ? `scope omitted or one of: ${policy.scopes.join(", ")}`
    : "scope optional, any value";
  return `expected: <type>(<scope>)!?: <description>; type one of: ${policy.types.join(", ")}; ${scopeRule}`;
}

function runGit(root, args) {
  const result = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error) throw new CheckError(`cannot run git: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "").trim().split(/\r?\n/).filter(Boolean).pop() || "git failed";
    throw new CheckError(`git ${args[0]} failed: ${detail}`);
  }
  return result.stdout;
}

function resolveRoot(rootArg) {
  if (rootArg) return resolve(rootArg);
  const result = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" });
  if (result.status !== 0) throw new CheckError("not inside a Git repository; run from a repo or pass --root <path>");
  return result.stdout.trim();
}

function parseArguments(argv) {
  let rootArg;
  let messageFile;
  let range;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      process.stdout.write(USAGE);
      process.exit(0);
    } else if (arg === "--root") {
      rootArg = argv[++index];
      if (!rootArg) throw new CheckError("--root requires a path", 2);
    } else if (arg.startsWith("--root=")) {
      rootArg = arg.slice("--root=".length);
    } else if (arg === "--message-file") {
      messageFile = argv[++index];
      if (!messageFile) throw new CheckError("--message-file requires a path", 2);
    } else if (arg.startsWith("--message-file=")) {
      messageFile = arg.slice("--message-file=".length);
    } else if (arg.startsWith("-")) {
      throw new CheckError(`unknown flag: ${arg}`, 2);
    } else if (range === undefined) {
      range = arg;
    } else {
      throw new CheckError(`unexpected argument: ${arg}`, 2);
    }
  }
  if (messageFile && range) throw new CheckError("--message-file cannot be combined with a revision range", 2);
  return { rootArg, messageFile, range };
}

function readCommits(root, range) {
  const logArgs = range
    ? ["log", range, "--format=%H%x00%P%x00%B%x00"]
    : ["log", "-1", "HEAD", "--format=%H%x00%P%x00%B%x00"];
  const output = runGit(root, logArgs);
  const records = [];
  const parts = output.split("\0");
  for (let index = 0; index + 2 < parts.length; index += 3) {
    const hash = parts[index].replace(/^\n+/, "");
    if (!hash) continue;
    records.push({ hash, parents: parts[index + 1], message: parts[index + 2] });
  }
  return records;
}

function failValidation(root, policy, failures) {
  for (const failure of failures) {
    process.stderr.write(`commit-check: ${failure.label}\n`);
    for (const violation of failure.violations) process.stderr.write(`  - ${violation}\n`);
    process.stderr.write(`  ${expectedFormat(policy)}\n`);
    process.stderr.write(`  ${policy.failureMessage}\n`);
  }
  process.stderr.write(`commit-check: ${failures.length} commit${failures.length === 1 ? "" : "s"} failed\n`);
}

function main() {
  const { rootArg, messageFile, range } = parseArguments(process.argv.slice(2));
  const root = resolveRoot(rootArg);
  const policy = loadPolicy(root);

  if (messageFile) {
    const path = isAbsolute(messageFile) ? messageFile : resolve(root, messageFile);
    let message;
    try {
      message = readFileSync(path, "utf8");
    } catch (error) {
      throw new CheckError(`cannot read message file ${messageFile}: ${error.message}`);
    }
    const violations = validateMessage(message, policy);
    if (violations.length > 0) {
      const subject = subjectOf(message);
      failValidation(root, policy, [{ label: `${messageFile}: ${JSON.stringify(subject)}`, violations }]);
      process.exitCode = 1;
      return;
    }
    process.stdout.write("commit-check: ok\n");
    return;
  }

  const commits = readCommits(root, range).filter((commit) => {
    const parents = commit.parents.trim().split(/\s+/).filter(Boolean);
    return parents.length <= 1;
  });
  const failures = [];
  for (const commit of commits) {
    const violations = validateMessage(commit.message, policy);
    if (violations.length === 0) continue;
    const subject = subjectOf(commit.message);
    failures.push({ label: `${commit.hash.slice(0, 7)} ${JSON.stringify(subject)}`, violations });
  }
  if (failures.length > 0) {
    failValidation(root, policy, failures);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`commit-check: ok (${commits.length} commit${commits.length === 1 ? "" : "s"})\n`);
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`commit-check: ${error.message}\n`);
    process.exit(error instanceof CheckError ? error.exitCode : 2);
  }
}
