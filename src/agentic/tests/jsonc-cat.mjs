#!/usr/bin/env node
// Independent JSONC fixture parser: deliberately independent of
// scripts/mcp-lib.mjs so tests cross-check through a separate implementation.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

export function parseJsonc(text) {
  let out = "";
  let index = 0;
  let inString = false;
  while (index < text.length) {
    const character = text[index];
    const next = text[index + 1];
    if (inString) {
      out += character;
      if (character === "\\") {
        out += next ?? "";
        index += 2;
        continue;
      }
      if (character === '"') inString = false;
      index += 1;
      continue;
    }
    if (character === '"') {
      inString = true;
      out += character;
      index += 1;
      continue;
    }
    if (character === "/" && next === "/") {
      while (index < text.length && text[index] !== "\n") index += 1;
      continue;
    }
    if (character === "/" && next === "*") {
      const end = text.indexOf("*/", index + 2);
      index = end === -1 ? text.length : end + 2;
      continue;
    }
    out += character;
    index += 1;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  const path = process.argv[2];
  if (!path) {
    process.stderr.write("usage: jsonc-cat.mjs <file.jsonc>\n");
    process.exit(2);
  }
  process.stdout.write(`${JSON.stringify(parseJsonc(readFileSync(path, "utf8")), null, 2)}\n`);
}
