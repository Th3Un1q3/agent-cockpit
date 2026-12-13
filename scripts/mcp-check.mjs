#!/usr/bin/env node
// Read-only verification of the MCP setup.
//
// Fails when either client config drifts from mcp/servers.json, when a secret
// reference is not documented in .env.example, or when a committed MCP file
// carries a credential-shaped literal. Writes nothing, ever. The rules live in
// mcp-check-lib.mjs so the doctor reuses the same implementation.

import { checkMcp } from "./mcp-check-lib.mjs";

const root = process.argv[2];
if (!root) fail("usage: mcp-check.mjs <repo-root>");

let problems;
try {
  ({ problems } = checkMcp({ root, env: process.env }));
} catch (error) {
  fail(error.message);
}

if (problems.length === 0) {
  process.stdout.write("mcp-check: ok\n");
} else {
  for (const problem of problems) process.stderr.write(`mcp-check: ${problem.message}\n`);
  process.exit(1);
}

function fail(message) {
  process.stderr.write(`mcp-check: ${message}\n`);
  process.exit(1);
}
