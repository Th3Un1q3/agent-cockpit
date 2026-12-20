import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorkspace } from "./harness.mjs";
import { parseJsonc as independentJsonc } from "./jsonc-cat.mjs";
import { checkMcp } from "../scripts/mcp-check-lib.mjs";

const servers = JSON.stringify(
  {
    servers: {
      context7: {
        transport: "http",
        url: "https://mcp.context7.com/mcp",
        auth: "none",
        headers: { Authorization: "Bearer ${CONTEXT7_API_KEY}" },
        enabled: true,
      },
    },
  },
  null,
  2,
);

test("mcp-check CLI and checkMcp rules", () => {
  const ws = createWorkspace();
  ws.write("mcp/servers.json", servers);
  ws.write(".env.example", "CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\n");

  const env = { CONTEXT7_API_KEY: "test-key-123" };
  const runSync = (overrides = env) =>
    ws.runScript("scripts/mcp-sync.mjs", [ws.root], { env: overrides });
  const runCheck = (overrides = env) =>
    ws.runScript("scripts/mcp-check.mjs", [ws.root], { env: overrides });

  assert.equal(runSync().ok, true);
  assert.equal(runCheck().ok, true);

  ws.write(
    "opencode.jsonc",
    JSON.stringify(
      {
        $schema: "https://opencode.ai/config.json",
        mcp: {
          servers: {
            context7: {
              type: "remote",
              url: "https://mcp.context7.com/mcp",
              oauth: false,
              disabled: false,
              headers: { Authorization: "Bearer {env:CONTEXT7_API_KEY}" },
            },
          },
        },
      },
      null,
      2,
    ),
  );
  const missingBanner = runCheck();
  assert.notEqual(missingBanner.status, 0);
  assert.match(missingBanner.output, /banner/);

  assert.equal(runSync().ok, true);
  assert.equal(runCheck().ok, true);

  const clean = ws.read("opencode.jsonc");
  ws.write("opencode.jsonc", clean.replace("https://mcp.context7.com/mcp", "https://wrong.example/mcp"));
  const drift = runCheck();
  assert.notEqual(drift.status, 0);
  assert.match(drift.output, /mcp\.servers\.context7\.url/);

  assert.equal(runSync().ok, true);
  ws.write(
    ".env.example",
    "CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\nLEAK=ctx7sk-abcdefgh12345678\n",
  );
  const literal = runCheck();
  assert.notEqual(literal.status, 0);
  assert.match(literal.output, /credential-shaped/);

  const before = ws.read("opencode.jsonc");
  runCheck();
  assert.equal(ws.read("opencode.jsonc"), before);

  ws.write(".env.example", "# nothing documented\n");
  const undocumented = runCheck();
  assert.notEqual(undocumented.status, 0);
  assert.match(undocumented.output, /missing from \.env\.example/);

  ws.write(".env.example", "CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\n");
  assert.equal(runSync().ok, true);
  assert.equal(runCheck().ok, true);

  // Direct checkMcp interface: repair classification and contract/secret checks.
  const direct = (overrides = { requireCredentials: true }) =>
    checkMcp({ root: ws.root, env, ...overrides });
  assert.deepEqual(direct().problems, []);

  ws.remove("opencode.jsonc");
  assert.ok(direct({ requireCredentials: false }).problems.some((p) => p.kind === "config-missing"));
  assert.ok(
    checkMcp({ root: ws.root, env: {}, requireCredentials: true }).problems.some(
      (p) => p.kind === "credential-missing" && p.message.includes("context7"),
    ),
  );

  ws.write("opencode.jsonc", "[]");
  assert.ok(direct().problems.some((p) => p.kind === "contract"));
  ws.write("opencode.jsonc", "{ not json");
  assert.throws(() => direct(), /opencode\.jsonc/);

  ws.write(
    "opencode.jsonc",
    JSON.stringify({
      mcp: {
        servers: {
          extra: {
            headers: {},
          },
          context7: {
            headers: { Authorization: "Bearer literal", Accept: "text/plain" },
            environment: { API_KEY: "literal", OK: { env: "STUFF" } },
          },
        },
      },
    }),
  );
  const literalProblems = direct().problems;
  assert.ok(literalProblems.some((p) => p.message.includes("mcp.servers.stale") || p.message.includes("mcp.servers")));
  assert.ok(literalProblems.some((p) => p.message.includes('server "context7" header "Authorization" is a literal')));

  ws.write(
    "opencode.jsonc",
    JSON.stringify({
      mcp: { servers: { context7: { type: "remote", url: "https://mcp.context7.com/mcp", oauth: false, disabled: false, headers: { Authorization: "Bearer {env:CONTEXT7_API_KEY}" } } } },
    }),
  );
  ws.write(
    "mcp/servers.json",
    JSON.stringify({
      servers: {
        context7: {
          transport: "http",
          url: "https://mcp.context7.com/mcp",
          auth: "none",
          headers: { Authorization: "literal-secret" },
        },
      },
    }),
  );
  assert.ok(direct().problems.some((p) => p.message.includes("mcp/servers.json")));

  ws.write(
    "mcp/servers.json",
    JSON.stringify({
      servers: {
        context7: {
          transport: "http",
          url: "https://mcp.context7.com/mcp",
          auth: "none",
          headers: { Authorization: "Bearer ${CONTEXT7_API_KEY}" },
        },
      },
    }),
  );
  ws.write(".env.example", "CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\n");
  ws.write("opencode.jsonc", `${ws.read("opencode.jsonc")}\n// test-key-123\n`);
  assert.ok(direct().problems.some((p) => p.message.includes("contains a resolved credential value")));

  // Need generated banner checks and missing server definitions error.
  const parsed = independentJsonc(ws.read("opencode.jsonc").replace("// test-key-123", ""));
  assert.ok(parsed.mcp.servers);
});
