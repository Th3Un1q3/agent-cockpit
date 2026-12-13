#!/usr/bin/env node
// Generate the OpenCode MCP config from mcp/servers.json.
//
// OpenCode gets an env reference ({env:NAME}) in a committed file, so no
// credential is ever written. Validation happens before the file is written, so
// a failure cannot leave the config half-updated.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  buildConfigs,
  generatedBanner,
  isObject,
  loadDefinitions,
  parseJsonc,
  readDocumentedVariables,
  stripGeneratedBanner,
  uniqueProblems,
} from "./mcp-lib.mjs";

const root = process.argv[2];
if (!root) fail("usage: mcp-sync.mjs <repo-root>");

const opencodePath = join(root, "opencode.jsonc");
const envExamplePath = join(root, ".env.example");

const servers = attempt(() => loadDefinitions(root));
const documented = readDocumentedVariables(envExamplePath);
const { opencodeServers, errors } = buildConfigs({
  servers,
  env: process.env,
  documented,
});

if (errors.length > 0) {
  for (const error of uniqueProblems(errors)) process.stderr.write(`mcp-sync: ${error.message}\n`);
  process.exit(1);
}

const opencodeText = existsSync(opencodePath)
  ? attempt(() => readFileSync(opencodePath, "utf8"), opencodePath)
  : "{\n}\n";
const opencodeConfig = attempt(() => parseJsonc(opencodeText), opencodePath);
if (!isObject(opencodeConfig)) fail(`${opencodePath}: expected a JSON object`);
if (opencodeConfig.mcp === undefined) opencodeConfig.mcp = {};
if (!isObject(opencodeConfig.mcp)) fail(`${opencodePath}: "mcp" must be an object`);
opencodeConfig.mcp.servers = opencodeServers;
let nextOpencodeText;
try {
  nextOpencodeText = withGeneratedMcp(opencodeText, opencodeConfig.mcp);
} catch {
  nextOpencodeText = appendGeneratedMcp(opencodeText, opencodeConfig.mcp);
}

writeIfChanged(opencodePath, nextOpencodeText);

function attempt(action, path) {
  try {
    return action();
  } catch (error) {
    fail(path ? `${path}: ${error.message}` : error.message);
  }
}

function withGeneratedMcp(text, mcp) {
  const span = findMcpValueStart(text);
  const value = `${JSON.stringify(mcp, null, 2)
    .split("\n")
    .map((line, index) => (index === 0 ? line : `  ${line}`))
    .join("\n")}`;
  const prefix = stripGeneratedBanner(text.slice(0, span.keyStart));
  const before = `${prefix.replace(/[ \t\r\n]*$/u, "")}\n`;
  const after = text.slice(span.end);
  return `${before}${generatedBanner("  ")}  "mcp": ${value}${after}`;
}

function findMcpValueStart(text) {
  const scanner = createScanner(text);
  scanner.skipTrivia();
  if (scanner.peek() !== "{") scanner.fail("expected the root JSON object");
  scanner.index += 1;
  while (scanner.index < text.length) {
    scanner.skipTrivia();
    if (scanner.peek() === "}") break;
    if (scanner.peek() !== '"') scanner.fail("expected a key");
    const keyStart = scanner.index;
    const key = scanner.readString();
    scanner.skipTrivia();
    if (scanner.peek() !== ":") scanner.fail(`expected ":" after "${key}"`);
    scanner.index += 1;
    scanner.skipTrivia();
    if (key === "mcp") {
      const start = scanner.index;
      scanner.skipValue();
      return { keyStart, start, end: scanner.index };
    }
    scanner.skipValue();
    scanner.skipTrivia();
    if (scanner.peek() === ",") scanner.index += 1;
  }
  throw new Error(`${opencodePath}: "mcp" key must be a top-level property`);
}

function createScanner(text) {
  return {
    text,
    index: 0,
    peek() {
      return this.text[this.index];
    },
    fail(message) {
      throw new Error(`${opencodePath}: ${message} at offset ${this.index}`);
    },
    skipTrivia() {
      while (this.index < this.text.length) {
        const character = this.peek();
        if (/\s/u.test(character)) {
          this.index += 1;
          continue;
        }
        if (character === "/" && this.text[this.index + 1] === "/") {
          this.index = this.text.indexOf("\n", this.index);
          if (this.index === -1) this.index = this.text.length;
          continue;
        }
        if (character === "/" && this.text[this.index + 1] === "*") {
          const end = this.text.indexOf("*/", this.index + 2);
          if (end === -1) this.fail("unterminated block comment");
          this.index = end + 2;
          continue;
        }
        break;
      }
    },
    readString() {
      if (this.peek() !== '"') this.fail("expected a string");
      const start = this.index;
      this.index += 1;
      while (this.index < this.text.length) {
        const character = this.peek();
        if (character === "\\") {
          this.index += 2;
          continue;
        }
        this.index += 1;
        if (character === '"') return this.text.slice(start + 1, this.index - 1);
      }
      this.fail("unterminated string");
    },
    skipValue() {
      this.skipTrivia();
      if (this.peek() === '"') {
        this.readString();
        return;
      }
      if (this.peek() === "{" || this.peek() === "[") {
        const opening = this.peek();
        const closing = opening === "{" ? "}" : "]";
        let depth = 0;
        while (this.index < this.text.length) {
          const character = this.peek();
          if (character === '"') {
            this.readString();
            continue;
          }
          if (character === opening) {
            depth += 1;
            this.index += 1;
            continue;
          }
          if (character === closing) {
            depth -= 1;
            this.index += 1;
            if (depth === 0) return;
            continue;
          }
          if (character === "{" || character === "[") depth += 1;
          else if (character === "}" || character === "]") {
            depth -= 1;
            this.index += 1;
            if (depth === 0) return;
            continue;
          }
          this.index += 1;
        }
        this.fail(`unterminated ${closing} block`);
        return;
      }
      while (this.index < this.text.length && !/[,}\s]/u.test(this.peek())) this.index += 1;
    },
  };
}

function appendGeneratedMcp(text, mcp) {
  const value = `${JSON.stringify(mcp, null, 2)
    .split("\n")
    .map((line, index) => (index === 0 ? line : `  ${line}`))
    .join("\n")}`;
  const banner = generatedBanner("  ");
  const closing = text.lastIndexOf("}");
  if (closing === -1) return `{\n${banner}  "mcp": ${value}\n}`;
  const before = text.slice(0, closing);
  const after = text.slice(closing);
  const trimmedBefore = before.trimEnd();
  const needsComma =
    trimmedBefore.length > 0 && !trimmedBefore.endsWith("{") && !trimmedBefore.endsWith(",");
  const comma = needsComma ? "," : "";
  return `${trimmedBefore}${comma}\n${banner}  "mcp": ${value}\n${after}`;
}

function fail(message) {
  process.stderr.write(`mcp-sync: ${message}\n`);
  process.exit(1);
}

function writeIfChanged(path, content) {
  if (existsSync(path) && readFileSync(path, "utf8") === content) return;
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp-${process.pid}`;
  writeFileSync(temporary, content);
  renameSync(temporary, path);
}
