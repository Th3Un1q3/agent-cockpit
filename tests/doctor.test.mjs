import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { assertManagedBlock, createWorkspace, repoRoot } from "./harness.mjs";
import { replaceManagedBlock } from "../scripts/agents-block.mjs";
import {
  checkAgentsBlock,
  checkDependencies,
  checkGitConfig,
  checkGitHooks,
  checkMcpConfig,
  checkOwnership,
  effectiveEnvironment,
  ensureEnvFile,
  findCommand,
  installDependencies,
  readDotEnv,
  runSetup,
  SKILLS_CLI_VERSION,
} from "../scripts/provision.mjs";

const GH_STUB = `#!/usr/bin/env bash
if [ "$1" = "--version" ]; then echo "gh version 9.9.9 (test)"; exit 0; fi
if [ "$1" = "auth" ] && [ "$2" = "status" ]; then exit 0; fi
exit 0
`;

const CURL_STUB = `#!/usr/bin/env bash
url=""
for argument in "$@"; do url="$argument"; done
if [ -n "\${DOCTOR_INSTALL_LOG:-}" ]; then echo "$*" >> "$DOCTOR_INSTALL_LOG"; fi
case "$url" in
  *browse/install*)
    cat <<'SCRIPT'
if [ -n "\${DOCTOR_BROWSE_ARGS:-}" ]; then printf '%s\\n' "$*" >> "$DOCTOR_BROWSE_ARGS"; fi
mkdir -p "$HOME/.local/bin"
printf '%s\\n' '#!/usr/bin/env bash' 'if [ "$1" = "--version" ]; then echo "browse 0.5.1 (test)"; exit 0; fi' 'exit 0' \\
  > "$HOME/.local/bin/browse"
chmod +x "$HOME/.local/bin/browse"
SCRIPT
    ;;
  *opencode.ai*)
    mkdir -p "$HOME/.opencode/bin"
    printf '%s\\n' '#!/usr/bin/env bash' 'echo "opencode v9.9.9 (installed)"' \\
      > "$HOME/.opencode/bin/opencode"
    chmod +x "$HOME/.opencode/bin/opencode"
    ;;
esac
`;

const SUDO_STUB = `#!/usr/bin/env bash
case "$*" in
  *'apt-get install'*)
    printf '%s\\n' '#!/usr/bin/env bash' 'echo "pdftotext 1.0 (test)"' > "$FAKEBIN/pdftotext"
    chmod +x "$FAKEBIN/pdftotext"
    ;;
esac
exit 0
`;

test("doctor checks, installs and repairs", () => {
  const ws = createWorkspace();
  ws.remove("opencode.jsonc");
  const installLog = join(ws.root, "install.log");
  const browseArgs = join(ws.root, "browse-args.log");
  ws.stub("gh", GH_STUB);
  ws.stub("curl", CURL_STUB);
  ws.stub("sudo", SUDO_STUB);

  const runDoctor = (args = [], overrides = {}) =>
    ws.runScript("scripts/doctor.mjs", [ws.root, ...args], {
      env: {
        CONTEXT7_API_KEY: "test-key-123",
        DOCTOR_INSTALL_LOG: installLog,
        DOCTOR_BROWSE_ARGS: browseArgs,
        FAKEBIN: ws.bin,
        ...overrides,
      },
    });
  const runDoctorWithoutContext7 = (args = []) =>
    runDoctor(args, { CONTEXT7_API_KEY: undefined });

  const version = ws.runScript("scripts/doctor.mjs", ["--version"]);
  assert.match(version.stdout, /doctor 1\./);

  let result = runDoctor(["--check"]);
  assert.notEqual(result.status, 0);
  assert.match(result.output, /tool\.opencode/);
  assert.match(result.output, /tool\.browse/);
  assert.match(result.output, /tool\.poppler/);
  assert.match(result.output, /config\.env/);
  assert.match(result.output, /config\.git/);
  assert.equal(ws.exists(".env"), false);

  result = runDoctor();
  assert.equal(ws.exists(".env"), true);
  assert.equal(existsSync(join(ws.home, ".opencode/bin/opencode")), true);
  assert.equal(existsSync(join(ws.home, ".local/bin/browse")), true);
  assert.equal(existsSync(join(ws.bin, "pdftotext")), true);
  assert.match(readFileSync(installLog, "utf8"), /opencode\.ai/);
  assert.match(readFileSync(installLog, "utf8"), /browse\/install/);
  assert.match(readFileSync(browseArgs, "utf8"), /--agent none/);
  assert.doesNotMatch(readFileSync(browseArgs, "utf8"), /--agent opencode/);
  assert.match(readFileSync(join(ws.home, ".gitconfig"), "utf8"), /gitconfig/);
  assert.equal(existsSync(join(ws.home, ".local/share/opencode")), true);
  assert.equal(existsSync(join(ws.home, ".local/share/browse")), true);
  assert.equal(ws.exists("opencode.jsonc"), true);

  result = runDoctor(["--check"]);
  assert.equal(result.status, 0);
  const quiet = runDoctor(["--check", "--quiet"]);
  assert.doesNotMatch(quiet.output, /^  ok/m);

  const stale = ws.read("AGENTS.md");
  ws.write(
    "AGENTS.md",
    `${replaceManagedBlock(stale, "\nstale\n")}\n## Project notes\n\nKeep me.\n`,
  );
  runDoctor();
  assertManagedBlock(ws.read("AGENTS.md"));
  assert.match(ws.read("AGENTS.md"), /Keep me\./);
  const idempotent = runDoctor(["--check", "--quiet"]);
  assert.doesNotMatch(idempotent.output, /agent\.agents/);

  ws.remove("opencode.jsonc");
  result = runDoctorWithoutContext7();
  assert.notEqual(result.status, 0);
  assert.equal(ws.exists("opencode.jsonc"), true);
  assert.match(ws.read("opencode.jsonc"), /Bearer \{env:CONTEXT7_API_KEY\}/);
  assert.match(ws.read("opencode.jsonc"), /"\/home\/vscode\/\.local\/bin\/browse"/);
});

test("provision module direct interface", () => {
  const ws = createWorkspace();
  const env = ws.env({
    OPENCODE_VERSION: "v1.2.3",
    CONTEXT7_API_KEY: "test-key-123",
  });

  assert.match(SKILLS_CLI_VERSION, /^\d+\.\d+\.\d+$/);
  ws.write(".env", `# comment\nexport QUOTED="a b"\nSINGLE='c'\nPLACEHOLDER=\${PLACEHOLDER}\n`);
  const dotenv = readDotEnv(join(ws.root, ".env"));
  assert.equal(dotenv.values.get("QUOTED"), "a b");
  assert.equal(dotenv.values.get("SINGLE"), "c");
  assert.equal(dotenv.values.get("PLACEHOLDER"), "");
  const effective = effectiveEnvironment({ BASE: "yes", QUOTED: "base" }, dotenv.values);
  assert.equal(effective.BASE, "yes");
  assert.equal(effective.QUOTED, "base");
  assert.equal(effective.SINGLE, "c");

  const missingEnv = createWorkspace();
  assert.equal(ensureEnvFile(missingEnv.root, { repair: false }).status, "action");
  assert.equal(ensureEnvFile(missingEnv.root, { repair: true }).status, "fixed");
  assert.equal(missingEnv.exists(".env"), true);
  assert.equal(ensureEnvFile(missingEnv.root, { repair: true }).status, "ok");
  missingEnv.remove(".env");
  missingEnv.remove(".env.example");
  assert.equal(ensureEnvFile(missingEnv.root, { repair: true }).status, "action");

  const dependencies = checkDependencies({ env });
  assert.ok(dependencies.some((r) => r.id === "tool.node" && r.status === "ok"));
  assert.ok(dependencies.some((r) => r.id === "tool.gh" && r.status === "action"));
  assert.ok(dependencies.some((r) => r.id === "tool.poppler" && r.status === "action"));
  assert.ok(findCommand("node", env));
  assert.equal(findCommand("no-such-command", env), null);

  const ownershipCheck = checkOwnership({ home: ws.home, env, repair: false });
  assert.equal(ownershipCheck.status, "action");
  const ownershipFix = checkOwnership({ home: ws.home, env, repair: true });
  assert.equal(ownershipFix.status, "fixed");
  assert.equal(checkOwnership({ home: ws.home, env, repair: false }).status, "ok");

  const gitCheck = checkGitConfig({ root: ws.root, home: ws.home, env, repair: false });
  assert.equal(gitCheck.status, "action");
  const gitFix = checkGitConfig({ root: ws.root, home: ws.home, env, repair: true });
  assert.equal(gitFix.status, "fixed");
  assert.equal(checkGitConfig({ root: ws.root, home: ws.home, env, repair: false }).status, "ok");
  ws.remove(".devcontainer/gitconfig");
  assert.equal(checkGitConfig({ root: ws.root, home: ws.home, env, repair: false }).status, "action");
  ws.copyFromRepo(".devcontainer/gitconfig");

  const hookWs = createWorkspace();
  const hookEnv = hookWs.env({});
  assert.equal(checkGitHooks({ root: hookWs.root, env: hookEnv, repair: false }).status, "ok");
  assert.equal(hookWs.run("git", ["init", "-q"], { cwd: hookWs.root }).ok, true);
  assert.equal(checkGitHooks({ root: hookWs.root, env: hookEnv, repair: false }).status, "action");
  assert.equal(checkGitHooks({ root: hookWs.root, env: hookEnv, repair: true }).status, "fixed");
  assert.equal(checkGitHooks({ root: hookWs.root, env: hookEnv, repair: false }).status, "ok");
  hookWs.run("git", ["config", "--local", "core.hooksPath", ".other"], { cwd: hookWs.root });
  const hookConflict = checkGitHooks({ root: hookWs.root, env: hookEnv, repair: false });
  assert.equal(hookConflict.status, "action");
  assert.match(hookConflict.detail, /core\.hooksPath is/);
  hookWs.run("git", ["config", "--local", "--unset", "core.hooksPath"], { cwd: hookWs.root });
  hookWs.write(".git/hooks/commit-msg", "#!/bin/sh\n");
  const legacyHook = checkGitHooks({ root: hookWs.root, env: hookEnv, repair: false });
  assert.equal(legacyHook.status, "action");
  assert.match(legacyHook.detail, /already exists/);
  hookWs.remove(".git/hooks/commit-msg");
  hookWs.remove(".githooks/commit-msg");
  const missingHook = checkGitHooks({ root: hookWs.root, env: hookEnv, repair: false });
  assert.equal(missingHook.status, "action");
  assert.match(missingHook.detail, /missing/);

  const globalHookWs = createWorkspace();
  const globalHookEnv = globalHookWs.env({});
  assert.equal(globalHookWs.run("git", ["init", "-q"], { cwd: globalHookWs.root }).ok, true);
  globalHookWs.run("git", ["config", "--global", "core.hooksPath", ".global-hooks"], { cwd: globalHookWs.root });
  const inheritedHook = checkGitHooks({ root: globalHookWs.root, env: globalHookEnv, repair: false });
  assert.equal(inheritedHook.status, "action");
  assert.match(inheritedHook.detail, /global\/system config/);

  const agentsCheck = checkAgentsBlock(ws.root, { repair: false });
  assert.equal(agentsCheck.status, "ok");
  const staleAgents = replaceManagedBlock(ws.read("AGENTS.md"), "\nstale\n");
  ws.write("AGENTS.md", staleAgents);
  assert.equal(checkAgentsBlock(ws.root, { repair: false }).status, "action");
  assert.equal(checkAgentsBlock(ws.root, { repair: true }).status, "fixed");
  ws.write("AGENTS.md", "# Missing markers\n");
  assert.equal(checkAgentsBlock(ws.root, { repair: false }).status, "action");
  assert.equal(checkAgentsBlock(ws.root, { repair: true }).status, "fixed");

  const mcpCheck = checkMcpConfig(ws.root, env, { repair: false });
  assert.ok(["ok", "action"].includes(mcpCheck.status));
  const mcpRepair = checkMcpConfig(ws.root, env, { repair: true });
  assert.ok(["ok", "fixed"].includes(mcpRepair.status));

  // Full setup path with all software already present needs no network.
  const ready = createWorkspace();
  for (const name of ["opencode", "browse", "pdftotext"]) {
    ready.stub(name, `#!/usr/bin/env bash\necho "${name} 1.0 (test)"\n`);
  }
  ready.stub(
    "gh",
    `#!/usr/bin/env bash\nif [ "$1" = "--version" ]; then echo "gh version 9.9.9"; exit 0; fi\nif [ "$1" = "auth" ] && [ "$2" = "status" ]; then exit 0; fi\nexit 0\n`,
  );
  const readyEnv = ready.env({ CONTEXT7_API_KEY: "test-key-123" });
  const directInstall = installDependencies({ env: readyEnv });
  assert.ok(directInstall.every((r) => r.status === "ok"));
  const setupResults = runSetup({
    root: ready.root,
    home: ready.home,
    env: readyEnv,
    check: false,
  });
  assert.ok(setupResults.some((r) => r.id === "config.env"));
  assert.ok(setupResults.some((r) => r.id === "config.mcp"));
  assert.ok(setupResults.every((r) => r.status !== "action"));
  const checkResults = runSetup({
    root: ready.root,
    home: ready.home,
    env: ready.env({ CONTEXT7_API_KEY: "test-key-123" }),
    check: true,
  });
  assert.ok(checkResults.every((r) => r.status === "ok"));
});

test("doctor online MCP probes classify every response", async () => {
  const okBody = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    result: { protocolVersion: "2024-11-05", serverInfo: { name: "test" } },
  });
  const server = createServer((request, response) => {
    const route = request.url;
    if (route === "/ok") {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(`event: message\ndata: ${okBody}\n`);
    } else if (route === "/okplain") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(okBody);
    } else if (route === "/401") {
      response.writeHead(401);
      response.end();
    } else if (route === "/403") {
      response.writeHead(403);
      response.end();
    } else if (route === "/500") {
      response.writeHead(500);
      response.end();
    } else if (route === "/notjson") {
      response.writeHead(200);
      response.end("not json");
    } else if (route === "/error") {
      response.writeHead(200);
      response.end(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32000 } }));
    } else if (route === "/errorunknown") {
      response.writeHead(200);
      response.end(JSON.stringify({ jsonrpc: "2.0", id: 1, error: "oops" }));
    } else if (route === "/invalid") {
      response.writeHead(200);
      response.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }));
    } else {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const ws = createWorkspace();
    const definitions = {
      servers: {
        context7: {
          transport: "http",
          url: "https://mcp.context7.com/mcp",
          auth: "none",
          headers: { Authorization: "Bearer ${CONTEXT7_API_KEY}" },
          enabled: true,
        },
        plain: { transport: "http", url: `${base}/okplain`, auth: "none", enabled: true },
        locked: {
          transport: "http",
          url: `${base}/okplain`,
          auth: "none",
          headers: { Authorization: "Bearer ${MISSING_TOKEN}" },
          enabled: true,
        },
        unauth: { transport: "http", url: `${base}/401`, auth: "none", enabled: true },
        forbidden: { transport: "http", url: `${base}/403`, auth: "none", enabled: true },
        servererr: { transport: "http", url: `${base}/500`, auth: "none", enabled: true },
        notjson: { transport: "http", url: `${base}/notjson`, auth: "none", enabled: true },
        rpcerror: { transport: "http", url: `${base}/error`, auth: "none", enabled: true },
        rpcerrorunknown: {
          transport: "http",
          url: `${base}/errorunknown`,
          auth: "none",
          enabled: true,
        },
        invalidresult: { transport: "http", url: `${base}/invalid`, auth: "none", enabled: true },
        missingurl: { transport: "http", auth: "none", enabled: true },
        unreachable: {
          transport: "http",
          url: "http://127.0.0.1:1",
          auth: "none",
          enabled: true,
        },
        oauth: { transport: "http", url: `${base}/okplain`, auth: "oauth", enabled: true },
        disabled: {
          transport: "http",
          url: `${base}/okplain`,
          auth: "none",
          enabled: false,
        },
        bad: "not-object",
      },
    };
    ws.write("mcp/servers.json", JSON.stringify(definitions, null, 2));
    ws.write(".env.example", "CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\n");
    const runAsync = () =>
      new Promise((resolveRun) => {
        const child = spawn(
          process.execPath,
          [join(repoRoot, "scripts/doctor.mjs"), ws.root, "--check", "--online"],
          {
            cwd: ws.root,
            env: ws.env({
              CONTEXT7_API_KEY: "test-key-123",
              CONTEXT7_MCP_URL: `${base}/ok`,
              DOCTOR_UPSTREAM_API_URL: "http://127.0.0.1:1",
              DOCTOR_UPSTREAM_RAW_URL: "http://127.0.0.1:1",
            }),
          },
        );
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => (stdout += chunk));
        child.stderr.on("data", (chunk) => (stderr += chunk));
        child.on("close", (status) => resolveRun({ status, output: `${stdout}${stderr}` }));
      });
    const result = await runAsync();
    assert.match(result.output, /mcp\.context7\.live\s+ok|mcp\.context7\.live\s+live probe passed/);
    assert.match(result.output, /live probe passed/);
    assert.match(result.output, /mcp\.unauth\.live[^\n]*HTTP 401; check the credential/);
    assert.match(result.output, /mcp\.forbidden\.live[^\n]*HTTP 403; check the credential/);
    assert.match(result.output, /mcp\.servererr\.live[^\n]*HTTP 500/);
    assert.match(result.output, /mcp\.notjson\.live[^\n]*response is not JSON-RPC/);
    assert.match(result.output, /mcp\.rpcerror\.live[^\n]*initialize returned error -32000/);
    assert.match(result.output, /mcp\.rpcerrorunknown\.live[^\n]*initialize returned error unknown/);
    assert.match(result.output, /mcp\.invalidresult\.live[^\n]*invalid initialize result/);
    assert.match(result.output, /mcp\.missingurl\.live[^\n]*cannot determine the endpoint/);
    assert.match(result.output, /mcp\.unreachable\.live[^\n]*live probe failed/);
    assert.doesNotMatch(result.output, /mcp\.locked\.live/);
    assert.doesNotMatch(result.output, /mcp\.oauth\.live/);
    assert.doesNotMatch(result.output, /mcp\.disabled\.live/);
  } finally {
    await new Promise((resolveClose) => {
      server.close(resolveClose);
      server.closeAllConnections?.();
    });
  }
});
