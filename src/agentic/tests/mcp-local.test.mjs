import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorkspace } from "./harness.mjs";
import { parseJsonc as independentJsonc } from "./jsonc-cat.mjs";

test("mcp-sync local server support", () => {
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
        browse: {
          transport: "stdio",
          command: ["/home/vscode/.local/bin/browse", "mcp"],
          cwd: "/home/vscode",
          pool: true,
          environment: { OPENCODE_BROWSER_RUNTIME: "auto-update" },
          enabled: true,
        },
      },
    }),
  );
  ws.write(".env.example", "CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\n");

  const runSync = (overrides = { CONTEXT7_API_KEY: "test-key-123" }) =>
    ws.runScript("scripts/mcp-sync.mjs", [ws.root], { env: overrides });
  const runCheck = (overrides = { CONTEXT7_API_KEY: "test-key-123" }) =>
    ws.runScript("scripts/mcp-check.mjs", [ws.root], { env: overrides });

  assert.equal(runSync().ok, true);
  assert.equal(runCheck().ok, true);
  const config = independentJsonc(ws.read("opencode.jsonc"));
  const browse = config.mcp.servers.browse;
  assert.equal(browse.type, "local");
  assert.deepEqual(browse.command, ["/home/vscode/.local/bin/browse", "mcp"]);
  assert.equal(browse.cwd, "/home/vscode");
  assert.equal(browse.pool, true);
  assert.deepEqual(browse.environment, { OPENCODE_BROWSER_RUNTIME: "auto-update" });
  assert.equal(browse.disabled, false);
  assert.equal(browse.url ?? null, null);

  const before = ws.read("opencode.jsonc");
  ws.write(
    "mcp/servers.json",
    JSON.stringify({ servers: { browse: { transport: "stdio", enabled: true } } }),
  );
  const missingCommand = runSync();
  assert.notEqual(missingCommand.status, 0);
  assert.match(missingCommand.output, /server "browse"/);
  assert.match(missingCommand.output, /command/);
  assert.equal(ws.read("opencode.jsonc"), before);

  ws.write(
    "mcp/servers.json",
    JSON.stringify({ servers: { mystery: { transport: "carrier-pigeon", enabled: true } } }),
  );
  const unknownTransport = runSync();
  assert.notEqual(unknownTransport.status, 0);
  assert.match(unknownTransport.output, /transport must be "http" or "stdio"/);

  ws.write(
    "mcp/servers.json",
    JSON.stringify({
      servers: {
        browse: {
          transport: "stdio",
          command: ["browse", "mcp"],
          environment: { DEMO_TOKEN: "${DEMO_TOKEN}" },
          enabled: true,
        },
      },
    }),
  );
  ws.write(
    ".env.example",
    "CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\nDEMO_TOKEN=${DEMO_TOKEN}\n",
  );
  const unset = runSync();
  assert.notEqual(unset.status, 0);
  assert.match(unset.output, /DEMO_TOKEN/);
  assert.equal(
    runSync({ CONTEXT7_API_KEY: "test-key-123", DEMO_TOKEN: "test-token-123" }).ok,
    true,
  );
  const envConfig = independentJsonc(ws.read("opencode.jsonc"));
  assert.equal(
    envConfig.mcp.servers.browse.environment.DEMO_TOKEN,
    "{env:DEMO_TOKEN}",
  );
});
