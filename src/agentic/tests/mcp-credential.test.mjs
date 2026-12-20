import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorkspace } from "./harness.mjs";
import { parseJsonc as independentJsonc } from "./jsonc-cat.mjs";

test("mcp-sync credential contract", () => {
  const ws = createWorkspace();
  ws.write(
    "mcp/servers.json",
    JSON.stringify({
      servers: {
        context7: {
          transport: "http",
          url: "https://mcp.context7.com/mcp",
          auth: "none",
          headers: { Authorization: "Bearer ${CONTEXT7_API_KEY}" },
          enabled: true,
        },
      },
    }),
  );
  ws.write(".env.example", "CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\n");

  const runSync = (overrides = { CONTEXT7_API_KEY: "documented-key" }) =>
    ws.runScript("scripts/mcp-sync.mjs", [ws.root], { env: overrides });

  assert.equal(runSync().ok, true);
  const config = independentJsonc(ws.read("opencode.jsonc"));
  assert.equal(
    config.mcp.servers.context7.headers.Authorization,
    "Bearer {env:CONTEXT7_API_KEY}",
  );

  const before = ws.read("opencode.jsonc");
  ws.write(".env.example", "# no variables here\n");
  const undocumented = runSync();
  assert.notEqual(undocumented.status, 0);
  assert.match(undocumented.output, /server "context7"/);
  assert.match(undocumented.output, /CONTEXT7_API_KEY/);
  assert.match(undocumented.output, /\.env\.example/);
  assert.equal(ws.read("opencode.jsonc"), before);

  ws.write(".env.example", "CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\n");
  const unset = runSync({ CONTEXT7_API_KEY: undefined });
  assert.notEqual(unset.status, 0);
  assert.match(unset.output, /CONTEXT7_API_KEY/);
  assert.equal(ws.read("opencode.jsonc"), before);

  ws.write(
    "mcp/servers.json",
    JSON.stringify({
      servers: {
        broken: {
          transport: "http",
          url: "https://broken.example/mcp",
          auth: "none",
          headers: { Authorization: "Bearer ${NOT-A-NAME}" },
          enabled: true,
        },
      },
    }),
  );
  const malformed = runSync();
  assert.notEqual(malformed.status, 0);
  assert.match(malformed.output, /unresolved reference/);
  assert.equal(ws.read("opencode.jsonc"), before);
  assert.doesNotMatch(ws.read("opencode.jsonc"), /NOT-A-NAME/);
});
