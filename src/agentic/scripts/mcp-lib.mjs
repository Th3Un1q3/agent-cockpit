// Shared MCP definition loading, validation, and config generation.
//
// Both mcp-sync and mcp-check use these functions so a check can never disagree
// with what sync would write.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const REFERENCE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

// Machine-readable problem kinds. They live here because both the check and
// its callers need to classify a problem without parsing its message.
export const MCP_KIND = Object.freeze({
  CONFIG_MISSING: "config-missing",
  CONFIG_DRIFT: "config-drift",
  CONTRACT: "contract",
  CREDENTIAL_LITERAL: "credential-literal",
  CREDENTIAL_MISSING: "credential-missing",
  UNDOCUMENTED: "undocumented",
  DEFINITION: "definition",
});

export const REPAIRABLE_MCP_KINDS = Object.freeze(
  new Set([MCP_KIND.CONFIG_MISSING, MCP_KIND.CONFIG_DRIFT]),
);

// The banner above the generated "mcp" section has one definition; sync writes
// it and check recognises it from the same source.
export const GENERATED_BANNER_LINES = [
  "Generated from mcp/servers.json; run just mcp-sync to refresh it.",
  "Do not hand-edit this generated section.",
];

const BANNER_LINE_BODY = GENERATED_BANNER_LINES.map((line) =>
  line.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"),
).join(String.raw`[ \t]*\n[ \t]*//[ \t]*`);

export function generatedBanner(indent = "") {
  return GENERATED_BANNER_LINES.map((line) => `${indent}// ${line}\n`).join("");
}

export function hasGeneratedBanner(text) {
  return new RegExp(
    String.raw`(?:^|\n)[ \t]*//[ \t]*${BANNER_LINE_BODY}[ \t]*\n[ \t]*"mcp"\s*:`,
  ).test(text);
}

export function stripGeneratedBanner(text) {
  return text.replace(
    new RegExp(String.raw`(?:\n[ \t]*)+//[ \t]*${BANNER_LINE_BODY}[ \t]*\n[ \t]*$`),
    "",
  );
}

export function uniqueProblems(problems) {
  return [...new Map(problems.map((problem) => [`${problem.kind}\u0000${problem.message}`, problem])).values()];
}

export function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function parseJsonc(text) {
  return JSON.parse(stripTrailingCommas(stripComments(text)));
}

export function readJsonc(path) {
  return parseJsonc(readFileSync(path, "utf8"));
}

export function referencedVariables(value) {
  return [...value.matchAll(REFERENCE)].map((match) => match[1]);
}

export function resolveReferences(value, values) {
  return value.replace(REFERENCE, (_match, variable) => values[variable] ?? "");
}

export function resolveHeaders(headers, values) {
  const resolved = {};
  for (const [name, template] of Object.entries(headers)) {
    if (typeof template === "string") resolved[name] = resolveReferences(template, values);
  }
  return resolved;
}

// A pass-through line is `NAME=${NAME}`. Only those count as documentation of a
// referenced variable, so a committed literal default cannot masquerade as one.
export function readDocumentedVariables(path) {
  const variables = new Set();
  if (!existsSync(path)) return variables;
  const passThrough = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\$\{\1\}\s*$/;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = passThrough.exec(line);
    if (match) variables.add(match[1]);
  }
  return variables;
}

export function loadDefinitions(root) {
  const path = join(root, "mcp", "servers.json");
  let definitions;
  try {
    definitions = readJson(path);
  } catch (error) {
    throw new Error(`${path}: ${error.message}`);
  }
  if (!isObject(definitions.servers)) {
    throw new Error(`${path}: expected a "servers" object`);
  }
  return definitions.servers;
}

function resolveTemplates({
  id,
  kind,
  templates,
  documented,
  env,
  requireCredentials,
  add,
}) {
  const resolved = {};
  for (const name of Object.keys(templates).sort()) {
    const template = templates[name];
    if (typeof template !== "string") {
      add(MCP_KIND.DEFINITION, `server "${id}": ${kind} "${name}" must be a string`);
      continue;
    }

    for (const variable of referencedVariables(template)) {
      if (!documented.has(variable)) {
        add(MCP_KIND.UNDOCUMENTED, `server "${id}": ${variable} is missing from .env.example`);
      }
      if (requireCredentials && !env[variable]) {
        add(MCP_KIND.CREDENTIAL_MISSING, `server "${id}": ${variable} is not set`);
      }
    }

    const opencodeValue = template.replace(REFERENCE, (_match, variable) => `{env:${variable}}`);
    if (opencodeValue.includes("${")) {
      add(MCP_KIND.DEFINITION, `server "${id}": ${kind} "${name}" has an unresolved reference`);
    }
    resolved[name] = opencodeValue;
  }
  return resolved;
}

export function buildConfigs({ servers, env, documented, requireCredentials = true }) {
  const errors = [];
  const add = (kind, message) => errors.push({ kind, message });
  const opencodeServers = {};
  const managedIds = Object.keys(servers).sort();

  for (const id of managedIds) {
    const definition = servers[id];
    if (!isObject(definition)) {
      add(MCP_KIND.DEFINITION, `server "${id}": expected an object`);
      continue;
    }

    const before = errors.length;
    let opencode = null;
    if (definition.transport === "http") {
      if (typeof definition.url !== "string" || definition.url === "") {
        add(MCP_KIND.DEFINITION, `server "${id}": url is required`);
      }
      if (definition.auth !== "none" && definition.auth !== "oauth") {
        add(MCP_KIND.DEFINITION, `server "${id}": auth must be "none" or "oauth"`);
      }
      const headers = definition.headers ?? {};
      if (!isObject(headers)) {
        add(MCP_KIND.DEFINITION, `server "${id}": headers must be an object`);
      }
      const opencodeHeaders = isObject(headers)
        ? resolveTemplates({
            id,
            kind: "header",
            templates: headers,
            documented,
            env,
            requireCredentials,
            add,
          })
        : {};

      if (errors.length !== before) continue;

      opencode = { type: "remote", url: definition.url };
      if (definition.auth === "none") opencode.oauth = false;
      if (Object.keys(opencodeHeaders).length > 0) opencode.headers = opencodeHeaders;
    } else if (definition.transport === "stdio") {
      const command = definition.command;
      if (
        !Array.isArray(command) ||
        command.length === 0 ||
        command.some((part) => typeof part !== "string" || part === "")
      ) {
        add(MCP_KIND.DEFINITION, `server "${id}": command must be a non-empty array of strings`);
      }
      if (definition.cwd !== undefined && (typeof definition.cwd !== "string" || definition.cwd === "")) {
        add(MCP_KIND.DEFINITION, `server "${id}": cwd must be a non-empty string`);
      }
      if (definition.pool !== undefined && typeof definition.pool !== "boolean") {
        add(MCP_KIND.DEFINITION, `server "${id}": pool must be a boolean`);
      }
      const environment = definition.environment ?? {};
      if (!isObject(environment)) {
        add(MCP_KIND.DEFINITION, `server "${id}": environment must be an object`);
      }
      const opencodeEnvironment = isObject(environment)
        ? resolveTemplates({
            id,
            kind: "environment",
            templates: environment,
            documented,
            env,
            requireCredentials,
            add,
          })
        : {};

      if (errors.length !== before) continue;

      opencode = { type: "local", command: [...command] };
      if (definition.cwd !== undefined) opencode.cwd = definition.cwd;
      if (definition.pool !== undefined) opencode.pool = definition.pool;
      if (Object.keys(opencodeEnvironment).length > 0) opencode.environment = opencodeEnvironment;
    } else {
      add(MCP_KIND.DEFINITION, `server "${id}": transport must be "http" or "stdio"`);
    }

    if (opencode === null) continue;
    opencode.disabled = definition.enabled === false;
    opencodeServers[id] = opencode;
  }

  return { opencodeServers, managedIds, errors };
}

// Headers whose value is presumed secret. A committed literal in one of these is
// treated as a credential, while harmless constants like Accept are left alone.
export function isSensitiveHeader(name) {
  const lowered = name.toLowerCase();
  return (
    lowered === "authorization" ||
    lowered === "proxy-authorization" ||
    lowered === "cookie" ||
    lowered.includes("api-key") ||
    lowered.endsWith("token") ||
    lowered.endsWith("secret")
  );
}

export function deepEqual(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => deepEqual(item, right[index]));
  }
  if (isObject(left) && isObject(right)) {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    return (
      leftKeys.length === rightKeys.length &&
      leftKeys.every((key) => key in right && deepEqual(left[key], right[key]))
    );
  }
  return false;
}

// Returns the dotted path of the first difference, or null when equal.
export function firstDifference(expected, actual, path = "") {
  if (deepEqual(expected, actual)) return null;
  if (isObject(expected) && isObject(actual)) {
    const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
    for (const key of keys) {
      const child = path ? `${path}.${key}` : key;
      const difference = firstDifference(expected[key], actual[key], child);
      if (difference !== null) return difference;
    }
  }
  return path || "value";
}

// Remove // and /* */ comments while leaving string contents untouched.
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

// Drop commas that directly precede a closing brace or bracket.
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
