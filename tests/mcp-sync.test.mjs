import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { createWorkspace } from "./harness.mjs";
import { parseJsonc as independentJsonc } from "./jsonc-cat.mjs";
import {
  buildConfigs,
  deepEqual,
  firstDifference,
  generatedBanner,
  hasGeneratedBanner,
  isObject,
  isSensitiveHeader,
  loadDefinitions,
  MCP_KIND,
  parseJsonc,
  readDocumentedVariables,
  readJson,
  readJsonc,
  referencedVariables,
  REPAIRABLE_MCP_KINDS,
  resolveHeaders,
  resolveReferences,
  stripGeneratedBanner,
  uniqueProblems,
} from "../scripts/mcp-lib.mjs";

test("mcp-sync preserves hand-written state and writes env references", () => {
  const ws = createWorkspace();
  ws.write(
    "mcp/servers.json",
    JSON.stringify(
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
    ),
  );
  ws.write(".env.example", "CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\n");
  ws.write(
    "opencode.jsonc",
    `{
  // hand-written settings must survive; comments and trailing commas are valid here
  "$schema": "https://opencode.ai/config.json",
  "model": "opencode/big-pickle",
  "mcp": {
    "servers": {
      "stale": { "type": "remote", "url": "https://stale.example" },
    },
  },
}
`,
  );

  const sync = (overrides = { CONTEXT7_API_KEY: "test-key-123" }) =>
    ws.runScript("scripts/mcp-sync.mjs", [ws.root], { env: overrides });

  assert.equal(sync().ok, true);
  const config = independentJsonc(ws.read("opencode.jsonc"));
  assert.equal(config.$schema, "https://opencode.ai/config.json");
  assert.equal(config.model, "opencode/big-pickle");
  assert.equal(Object.hasOwn(config.mcp.servers, "stale"), false);
  assert.equal(
    config.mcp.servers.context7.headers.Authorization,
    "Bearer {env:CONTEXT7_API_KEY}",
  );
  assert.equal(config.mcp.servers.context7.oauth, false);
  assert.equal(config.mcp.servers.context7.url, "https://mcp.context7.com/mcp");
  assert.match(
    ws.read("opencode.jsonc"),
    /^  \/\/ hand-written settings must survive; comments and trailing commas are valid here$/m,
  );
  assert.match(
    ws.read("opencode.jsonc"),
    /^  \/\/ Generated from mcp\/servers.json; run just mcp-sync to refresh it\.$/m,
  );
  assert.match(
    ws.read("opencode.jsonc"),
    /^  \/\/ Do not hand-edit this generated section\.$/m,
  );

  const before = ws.read("opencode.jsonc");
  assert.equal(sync().ok, true);
  assert.equal(ws.read("opencode.jsonc"), before);

  ws.remove("opencode.jsonc");
  const unset = sync({ CONTEXT7_API_KEY: undefined });
  assert.notEqual(unset.status, 0);
  assert.match(unset.output, /server "context7"/);
  assert.match(unset.output, /CONTEXT7_API_KEY/);
  assert.equal(ws.exists("opencode.jsonc"), false);

  assert.equal(sync({ CONTEXT7_API_KEY: "keep-me" }).ok, true);
  const kept = ws.read("opencode.jsonc");
  const failedRerun = sync({ CONTEXT7_API_KEY: undefined });
  assert.notEqual(failedRerun.status, 0);
  assert.equal(ws.read("opencode.jsonc"), kept);
});

test("mcp-lib direct interface", () => {
  assert.deepEqual([...REPAIRABLE_MCP_KINDS].sort(), [
    MCP_KIND.CONFIG_DRIFT,
    MCP_KIND.CONFIG_MISSING,
  ]);

  const banner = generatedBanner("  ");
  assert.match(banner, /Generated from mcp\/servers\.json/);
  assert.equal(hasGeneratedBanner(`{\n${banner}  "mcp": {}`), true);
  assert.equal(hasGeneratedBanner(`{\n  "mcp": {}`), false);
  const withBanner = `{\n${banner}`;
  assert.equal(stripGeneratedBanner(withBanner), "{");
  assert.equal(stripGeneratedBanner(`{\n  "a": 1\n${banner}`), `{\n  "a": 1`);
  assert.equal(stripGeneratedBanner(`{\n  "mcp": {}\n}`), `{\n  "mcp": {}\n}`);

  const problems = [
    { kind: "a", message: "one" },
    { kind: "a", message: "one" },
    { kind: "a", message: "two" },
  ];
  assert.equal(uniqueProblems(problems).length, 2);
  assert.equal(isObject({}), true);
  assert.equal(isObject(null), false);
  assert.equal(isObject([]), false);

  const parsed = parseJsonc(`{
    // comment
    "url": "https://example.test/a//b",
    /* block */
    "list": [1, 2,],
    "escaped": "quote \\" and }",
  }`);
  assert.equal(parsed.url, "https://example.test/a//b");
  assert.deepEqual(parsed.list, [1, 2]);
  assert.equal(parsed.escaped, 'quote " and }');

  assert.deepEqual(referencedVariables("Bearer ${A} ${B} ${A}"), ["A", "B", "A"]);
  assert.equal(resolveReferences("Bearer ${A}", { A: "x" }), "Bearer x");
  assert.equal(resolveReferences("${MISSING}", {}), "");
  assert.deepEqual(resolveHeaders({ A: "${TOKEN}", B: 3 }, { TOKEN: "x" }), { A: "x" });

  assert.equal(isSensitiveHeader("Authorization"), true);
  assert.equal(isSensitiveHeader("X-Api-Key"), true);
  assert.equal(isSensitiveHeader("X-Token"), true);
  assert.equal(isSensitiveHeader("Client-Secret"), true);
  assert.equal(isSensitiveHeader("Accept"), false);

  assert.equal(deepEqual(1, 1), true);
  assert.equal(deepEqual([1, 2], [1, 2]), true);
  assert.equal(deepEqual([1], [1, 2]), false);
  assert.equal(deepEqual({ a: 1 }, { a: 1 }), true);
  assert.equal(deepEqual({ a: 1 }, { b: 1 }), false);
  assert.equal(deepEqual({ a: 1 }, { a: 2 }), false);
  assert.equal(deepEqual({ a: 1 }, null), false);
  assert.equal(firstDifference({ a: 1 }, { a: 1 }), null);
  assert.equal(firstDifference({ a: 1 }, { a: 2 }), "a");
  assert.equal(firstDifference([1, 2], [1, 3], "list"), "list");
  assert.equal(firstDifference({ a: 1 }, { a: 1, b: 2 }, ""), "b");
  assert.equal(firstDifference(1, 2), "value");

  const ws = createWorkspace({ scaffold: false });
  const repo = ws.root;
  ws.write("mcp/servers.json", JSON.stringify({ servers: { demo: { transport: "http", url: "https://x", auth: "none" } } }));
  assert.equal(loadDefinitions(repo).demo.url, "https://x");
  assert.equal(readJson(join(repo, "mcp/servers.json")).servers.demo.url, "https://x");
  ws.write("config.jsonc", `{ "a": 1, // hi\n "b": 2 }`);
  assert.deepEqual(readJsonc(join(repo, "config.jsonc")), { a: 1, b: 2 });
  ws.write(".env.example", `A=\${A}\nexport B=\${B}\nC=literal\nD=\${D} \n`);
  assert.deepEqual([...readDocumentedVariables(join(repo, ".env.example"))], ["A", "B", "D"]);

  assert.throws(() => loadDefinitions(join(repo, "missing")), /ENOENT/);
  ws.write("bad/mcp/servers.json", "{}");
  assert.throws(() => loadDefinitions(join(repo, "bad")), /expected a "servers" object/);

  const documented = new Set(["TOKEN"]);
  const env = { TOKEN: "value" };
  const built = buildConfigs({
    servers: {
      http: {
        transport: "http",
        url: "https://http.test",
        auth: "oauth",
        headers: { Authorization: "Bearer ${TOKEN}", Accept: "application/json" },
        enabled: false,
      },
      stdio: {
        transport: "stdio",
        command: ["demo", "mcp"],
        cwd: "/tmp",
        pool: true,
        environment: { API_TOKEN: "${TOKEN}" },
      },
      disabled: {
        transport: "stdio",
        command: ["demo"],
        enabled: true,
      },
    },
    env,
    documented,
  });
  assert.equal(built.opencodeServers.http.oauth, undefined);
  assert.equal(built.opencodeServers.http.disabled, true);
  assert.equal(built.opencodeServers.http.headers.Authorization, "Bearer {env:TOKEN}");
  assert.deepEqual(built.opencodeServers.stdio, {
    type: "local",
    command: ["demo", "mcp"],
    cwd: "/tmp",
    pool: true,
    environment: { API_TOKEN: "{env:TOKEN}" },
    disabled: false,
  });

  const invalid = buildConfigs({
    servers: {
      notObject: 1,
      httpMissingUrl: { transport: "http", auth: "none" },
      httpBadAuth: { transport: "http", url: "https://x", auth: "bad" },
      httpBadHeaders: { transport: "http", url: "https://x", auth: "none", headers: [] },
      httpHeaderValue: {
        transport: "http",
        url: "https://x",
        auth: "none",
        headers: { A: 1 },
      },
      httpUndocumented: {
        transport: "http",
        url: "https://x",
        auth: "none",
        headers: { Authorization: "Bearer ${MISSING}" },
      },
      stdioBadCommand: { transport: "stdio", command: [] },
      stdioBadCwd: { transport: "stdio", command: ["a"], cwd: "" },
      stdioBadPool: { transport: "stdio", command: ["a"], pool: "yes" },
      stdioBadEnvironment: { transport: "stdio", command: ["a"], environment: [] },
      stdioEnvValue: {
        transport: "stdio",
        command: ["a"],
        environment: { A: 1 },
      },
      unknown: { transport: "smtp" },
    },
    env: {},
    documented: new Set(),
    requireCredentials: false,
  });
  assert.ok(invalid.errors.some((p) => p.kind === MCP_KIND.DEFINITION && p.message.includes("expected an object")));
  assert.ok(invalid.errors.some((p) => p.message.includes("url is required")));
  assert.ok(invalid.errors.some((p) => p.message.includes('auth must be "none" or "oauth"')));
  assert.ok(invalid.errors.some((p) => p.message.includes("headers must be an object")));
  assert.ok(invalid.errors.some((p) => p.message.includes("header \"A\" must be a string")));
  assert.ok(invalid.errors.some((p) => p.kind === MCP_KIND.UNDOCUMENTED));
  assert.ok(invalid.errors.some((p) => p.message.includes("command must be a non-empty array")));
  assert.ok(invalid.errors.some((p) => p.message.includes("cwd must be a non-empty string")));
  assert.ok(invalid.errors.some((p) => p.message.includes("pool must be a boolean")));
  assert.ok(invalid.errors.some((p) => p.message.includes("environment must be an object")));
  assert.ok(invalid.errors.some((p) => p.message.includes("environment \"A\" must be a string")));
  assert.ok(invalid.errors.some((p) => p.message.includes('transport must be "http" or "stdio"')));
  assert.ok(invalid.errors.some((p) => p.kind === MCP_KIND.DEFINITION));

  const credentialed = buildConfigs({
    servers: {
      http: {
        transport: "http",
        url: "https://x",
        auth: "none",
        headers: { Authorization: "Bearer ${TOKEN}" },
      },
    },
    env: {},
    documented,
    requireCredentials: true,
  });
  assert.ok(credentialed.errors.some((p) => p.kind === MCP_KIND.CREDENTIAL_MISSING));

  const unresolved = buildConfigs({
    servers: {
      http: {
        transport: "http",
        url: "https://x",
        auth: "none",
        headers: { Authorization: "Bearer ${NOT-A-NAME}" },
      },
    },
    env,
    documented,
  });
  assert.ok(unresolved.errors.some((p) => p.message.includes("unresolved reference")));
});
