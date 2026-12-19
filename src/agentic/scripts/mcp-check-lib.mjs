// Importable MCP check rules.
//
// The mcp-check CLI and the devsetup doctor both call checkMcp, so the two can
// never disagree about what a valid MCP setup is. The check is read-only.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildConfigs,
  firstDifference,
  hasGeneratedBanner,
  isObject,
  isSensitiveHeader,
  loadDefinitions,
  MCP_KIND,
  readDocumentedVariables,
  readJson,
  readJsonc,
  uniqueProblems,
} from "./mcp-lib.mjs";

const COMMITTED_FILES = ["mcp/servers.json", "opencode.jsonc", ".env.example"];

const SECRET_PATTERNS = [
  /\bctx7sk-[A-Za-z0-9_-]{8,}\b/,
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /\bghp_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
];

// Returned problems carry a machine-readable kind so a caller can distinguish
// drift it may repair from a contract defect it must only report.
export function checkMcp({ root, env = process.env, requireCredentials = true }) {
  const problems = [];
  const add = (kind, message) => problems.push({ kind, message });

  const opencodePath = join(root, "opencode.jsonc");
  const envExamplePath = join(root, ".env.example");
  const definitionsPath = join(root, "mcp", "servers.json");

  const servers = loadDefinitions(root);
  const documented = readDocumentedVariables(envExamplePath);
  const { opencodeServers, errors } = buildConfigs({
    servers,
    env,
    documented,
    requireCredentials,
  });
  for (const error of uniqueProblems(errors)) add(error.kind, error.message);

  checkOpencode();
  scanCommittedFiles();
  scanForResolvedValues();

  return { problems };

  function checkOpencode() {
    if (!existsSync(opencodePath)) {
      add(MCP_KIND.CONFIG_MISSING, "opencode.jsonc: missing");
      return;
    }
    const config = readWithLabel(() => readJsonc(opencodePath), "opencode.jsonc");
    if (!isObject(config)) {
      add(MCP_KIND.CONTRACT, "opencode.jsonc: expected a JSON object");
      return;
    }
    const actual = isObject(config.mcp) && isObject(config.mcp.servers) ? config.mcp.servers : {};
    const field = firstDifference(opencodeServers, actual, "mcp.servers");
    if (field !== null) {
      add(MCP_KIND.CONFIG_DRIFT, `opencode.jsonc: ${field} does not match the definitions`);
    }
    if (!hasGeneratedBanner(readFileSync(opencodePath, "utf8"))) {
      add(MCP_KIND.CONFIG_DRIFT, "opencode.jsonc: generated banner is missing");
    }
    for (const [id, server] of Object.entries(actual)) {
      for (const field of ["headers", "environment"]) {
        if (!isObject(server) || !isObject(server[field])) continue;
        const label = field === "headers" ? "header" : "environment";
        for (const [name, value] of Object.entries(server[field])) {
          if (isSensitiveHeader(name) && typeof value === "string" && !value.includes("{env:")) {
            add(MCP_KIND.CREDENTIAL_LITERAL, `opencode.jsonc: server "${id}" ${label} "${name}" is a literal`);
          }
        }
      }
    }
  }

  function scanCommittedFiles() {
    for (const relative of COMMITTED_FILES) {
      const path = join(root, relative);
      if (!existsSync(path)) continue;
      const lines = readFileSync(path, "utf8").split(/\r?\n/);
      lines.forEach((line, index) => {
        if (SECRET_PATTERNS.some((pattern) => pattern.test(line))) {
          add(MCP_KIND.CREDENTIAL_LITERAL, `${relative}:${index + 1}: credential-shaped literal`);
        }
      });
    }

    if (!existsSync(definitionsPath)) return;
    const definitions = readJson(definitionsPath);
    if (!isObject(definitions.servers)) return;
    for (const [id, definition] of Object.entries(definitions.servers)) {
      for (const field of ["headers", "environment"]) {
        if (!isObject(definition) || !isObject(definition[field])) continue;
        const label = field === "headers" ? "header" : "environment";
        for (const [name, value] of Object.entries(definition[field])) {
          if (isSensitiveHeader(name) && typeof value === "string" && !value.includes("${")) {
            add(MCP_KIND.CREDENTIAL_LITERAL, `mcp/servers.json: server "${id}" ${label} "${name}" is a literal`);
          }
        }
      }
    }
  }

  function scanForResolvedValues() {
    const values = [...documented]
      .map((variable) => env[variable])
      .filter((value) => typeof value === "string" && value.length >= 8);
    if (values.length === 0) return;
    for (const relative of COMMITTED_FILES) {
      const path = join(root, relative);
      if (!existsSync(path)) continue;
      const text = readFileSync(path, "utf8");
      for (const value of values) {
        if (text.includes(value)) {
          add(MCP_KIND.CREDENTIAL_LITERAL, `${relative}: contains a resolved credential value`);
        }
      }
    }
  }
}

function readWithLabel(action, label) {
  try {
    return action();
  } catch (error) {
    throw new Error(`${label}: ${error.message}`);
  }
}
