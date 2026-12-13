#!/usr/bin/env node
// Fixture helper for command-boundary tests: render a JSONC file as canonical
// JSON so jq can inspect it. Deliberately independent of scripts/mcp-lib.mjs.
import { readFileSync } from "node:fs";

const path = process.argv[2];
if (!path) {
  process.stderr.write("usage: jsonc-cat.mjs <file.jsonc>\n");
  process.exit(2);
}

const text = readFileSync(path, "utf8");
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

process.stdout.write(`${JSON.stringify(JSON.parse(out.replace(/,(\s*[}\]])/g, "$1")), null, 2)}\n`);
