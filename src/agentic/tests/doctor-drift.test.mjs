import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve, sep } from "node:path";
import { createWorkspace, repoRoot } from "./harness.mjs";

const UPSTREAM_REPO = "Th3Un1q3/agent-cockpit";
const UPSTREAM_TAG = "v9.9.9";
const MAINTAINER_ENTRIES = [
  ".devcontainer",
  "scripts",
  "tests",
  "mcp/servers.json",
  "justfile",
  "AGENTS.md",
];

const SERVERS_JSON = `{
  "servers": {
    "browse": {
      "transport": "stdio",
      "command": ["/home/vscode/.local/bin/browse", "mcp"],
      "cwd": "/home/vscode",
      "pool": true,
      "environment": { "OPENCODE_BROWSER_RUNTIME": "auto-update" },
      "enabled": true
    }
  }
}
`;

const OPENCODE_STUB = `#!/usr/bin/env bash
if [ "$1" = "--version" ]; then echo "opencode 1.0.0 (test)"; exit 0; fi
exit 0
`;

const BROWSE_STUB = `#!/usr/bin/env bash
if [ "$1" = "--version" ]; then echo "browse 1.0.0 (test)"; exit 0; fi
exit 0
`;

const PDFTOTEXT_STUB = `#!/usr/bin/env bash
echo "pdftotext 1.0 (test)"
`;

const GH_STUB = `#!/usr/bin/env bash
if [ "$1" = "--version" ]; then echo "gh version 9.9.9 (test)"; exit 0; fi
if [ "$1" = "auth" ] && [ "$2" = "status" ]; then exit 0; fi
if [ "$1" = "api" ] && [ "$2" = "user" ]; then echo '{"login":"test"}'; exit 0; fi
exit 0
`;

let upstreamServer = null;
let upstreamServerListening = false;

after(async () => {
  if (!upstreamServer || !upstreamServerListening) return;
  await new Promise((resolveClose) => {
    upstreamServer.close(() => resolveClose());
    upstreamServer.closeAllConnections?.();
  });
});

function copyEntries(sourceRoot, destinationRoot) {
  for (const entry of MAINTAINER_ENTRIES) {
    const source = join(sourceRoot, entry);
    const destination = join(destinationRoot, entry);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(source, destination, { recursive: true });
  }
}

function walkFiles(directory, prefix = "") {
  const files = [];
  const entries = readdirSync(directory, { withFileTypes: true }).sort((left, right) =>
    left.name.localeCompare(right.name),
  );
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walkFiles(full, relative));
    else files.push(relative);
  }
  return files;
}

function snapshotDirectory(root) {
  const entries = [];
  const visit = (directory, prefix = "") => {
    const children = readdirSync(directory, { withFileTypes: true }).sort((left, right) =>
      left.name.localeCompare(right.name),
    );
    for (const entry of children) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(full, relative);
      } else if (entry.isFile()) {
        const hash = createHash("sha256").update(readFileSync(full)).digest("hex");
        const mode = (statSync(full).mode & 0o777).toString(8);
        entries.push(`${relative} mode=${mode} sha256=${hash}`);
      } else if (entry.isSymbolicLink()) {
        entries.push(`${relative} symlink=${readlinkSync(full)}`);
      } else {
        entries.push(`${relative} other`);
      }
    }
  };
  visit(root);
  return entries;
}

// The harness runner is synchronous, which would block this process's event
// loop while the in-process upstream server still needs to answer the child.
// Spawn asynchronously with the same command, cwd, and environment contract.
function spawnDoctor(ws, args, envOverrides) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [join(repoRoot, "scripts/doctor.mjs"), ...args], {
      cwd: ws.root,
      env: ws.env({ CONTEXT7_API_KEY: "test-key-123", ...envOverrides }),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", rejectPromise);
    child.once("close", (status, signal) => {
      resolvePromise({
        status,
        signal,
        stdout,
        stderr,
        output: `${stdout}${stderr}`,
        ok: status === 0,
      });
    });
  });
}

test("doctor upstream drift", async (t) => {
  const ws = createWorkspace();
  ws.write("mcp/servers.json", SERVERS_JSON);
  ws.write(".env.example", "CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\n");
  ws.write(".env", "CONTEXT7_API_KEY=${CONTEXT7_API_KEY}\n");
  ws.copyFromRepo("tests", "tests");

  if (!existsSync(ws.binPath("node"))) {
    symlinkSync(process.execPath, ws.binPath("node"));
  }
  ws.stub("opencode", OPENCODE_STUB);
  ws.stub("browse", BROWSE_STUB);
  ws.stub("pdftotext", PDFTOTEXT_STUB);
  ws.stub("gh", GH_STUB);

  const runDoctor = (args = [], overrides = {}) =>
    ws.runScript("scripts/doctor.mjs", [ws.root, ...args], {
      env: { CONTEXT7_API_KEY: "test-key-123", ...overrides },
    });

  // Repair owned state once (MCP config, ~/.local, git include) before
  // capturing the clean consumer baseline, matching a real setup run.
  runDoctor();

  const baseline = join(ws.base, "baseline-src");
  copyEntries(ws.root, baseline);

  const upstreamRoot = join(ws.base, "upstream");
  const upstreamPayload = resolve(join(upstreamRoot, "src", "agentic"));
  const syncUpstream = () => {
    rmSync(join(upstreamRoot, "src"), { recursive: true, force: true });
    mkdirSync(upstreamPayload, { recursive: true });
    for (const entry of MAINTAINER_ENTRIES) {
      const destination = join(upstreamPayload, entry);
      mkdirSync(dirname(destination), { recursive: true });
      cpSync(join(baseline, entry), destination, { recursive: true });
    }
  };
  syncUpstream();

  upstreamServer = createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const pathname = decodeURIComponent(url.pathname);
    if (pathname === `/repos/${UPSTREAM_REPO}/releases/latest`) {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ tag_name: UPSTREAM_TAG }));
      return;
    }
    if (pathname === `/repos/${UPSTREAM_REPO}/git/trees/${UPSTREAM_TAG}`) {
      if (!existsSync(upstreamPayload)) {
        response.writeHead(404);
        response.end();
        return;
      }
      const tree = walkFiles(upstreamPayload).map((relative) => ({
        path: `src/agentic/${relative}`,
        type: "blob",
        mode: "100644",
      }));
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ tree }));
      return;
    }
    const rawPrefix = `/${UPSTREAM_REPO}/${UPSTREAM_TAG}/src/agentic/`;
    if (pathname.startsWith(rawPrefix)) {
      const relative = pathname.slice(rawPrefix.length);
      const file = resolve(upstreamPayload, relative);
      if (
        !file.startsWith(upstreamPayload + sep) ||
        !existsSync(file) ||
        !statSync(file).isFile()
      ) {
        response.writeHead(404);
        response.end();
        return;
      }
      response.end(readFileSync(file));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise((resolveListen, rejectListen) => {
    upstreamServer.once("error", rejectListen);
    upstreamServer.listen(0, "127.0.0.1", () => {
      upstreamServerListening = true;
      resolveListen();
    });
  });
  const address = upstreamServer.address();
  const onlineApi = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;

  const runDoctorOnline = (args = [], overrides = {}) =>
    spawnDoctor(ws, [ws.root, "--online", ...args], {
      DOCTOR_UPSTREAM_API_URL: onlineApi,
      DOCTOR_UPSTREAM_RAW_URL: onlineApi,
      ...overrides,
    });

  // Offline mode keeps the existing contract: no upstream probe is attempted.
  const offline = runDoctor(["--check"]);
  await t.test("offline check passes", () => {
    assert.equal(offline.status, 0, offline.output);
  });
  await t.test("offline check omits the upstream probe", () => {
    assert.doesNotMatch(offline.output, /upstream\.drift/);
  });

  // Up-to-date consumer: online against its current release reports a match.
  const upToDate = await runDoctorOnline(["--check"]);
  await t.test("online up-to-date check passes", () => {
    assert.equal(upToDate.status, 0, upToDate.output);
  });
  await t.test("online up-to-date reports the latest release", () => {
    assert.ok(upToDate.output.includes("matches latest release v9.9.9"), upToDate.output);
  });

  // A consumer on an older release sees a non-failing notice naming drifted files.
  appendFileSync(
    join(upstreamPayload, "scripts", "doctor.mjs"),
    "\n// upstream release change\n",
  );
  writeFileSync(join(upstreamPayload, "tests", "new-upstream.test.sh"), "# new upstream test\n");
  const before = snapshotDirectory(ws.root);
  const drift = await runDoctorOnline(["--check"]);
  const afterDrift = snapshotDirectory(ws.root);
  await t.test("drift notice does not fail --check", () => {
    assert.equal(drift.status, 0, drift.output);
  });
  await t.test("drift notice names the changed file", () => {
    assert.ok(drift.output.includes("scripts/doctor.mjs"), drift.output);
  });
  await t.test("drift notice names the missing file", () => {
    assert.ok(drift.output.includes("tests/new-upstream.test.sh"), drift.output);
  });
  await t.test("drift notice is visible", () => {
    assert.ok(drift.output.includes("notice"), drift.output);
  });
  await t.test("drift notice explains manual merge", () => {
    assert.ok(drift.output.includes("templates apply overwrites files"), drift.output);
  });
  await t.test("drift --check is non-mutating", () => {
    assert.deepEqual(afterDrift, before, "workspace files changed during --check");
  });

  // Consumer-owned edits are never reported as drift.
  syncUpstream();
  ws.append("AGENTS.md", "\n## My project notes\n\nKeep these.\n");
  ws.append(".env", "\n# project comment\n");
  ws.append("opencode.jsonc", "\n// consumer comment\n");
  ws.write("NOTES.md", "project notes\n");
  ws.append("justfile", "\n# project recipe\ndeploy:\n    @echo deploy\n");
  const consumer = await runDoctorOnline(["--check"]);
  await t.test("consumer-owned edits keep the check passing", () => {
    assert.equal(consumer.status, 0, consumer.output);
  });
  await t.test("consumer-owned edits are not reported as drift", () => {
    assert.ok(consumer.output.includes("matches latest release v9.9.9"), consumer.output);
  });

  // Managed AGENTS block and harness recipes are maintainer-owned.
  syncUpstream();
  const upstreamAgentsPath = join(upstreamPayload, "AGENTS.md");
  const upstreamAgents = readFileSync(upstreamAgentsPath, "utf8");
  assert.ok(upstreamAgents.includes("Use `just` for everything"));
  writeFileSync(
    upstreamAgentsPath,
    upstreamAgents.replace("Use `just` for everything", "Use just for nothing"),
  );
  const upstreamJustfilePath = join(upstreamPayload, "justfile");
  const upstreamJustfile = readFileSync(upstreamJustfilePath, "utf8");
  const justfileLines = upstreamJustfile.split("\n");
  const testRecipeIndex = justfileLines.indexOf("test:");
  assert.ok(testRecipeIndex >= 0 && justfileLines[testRecipeIndex + 1]?.startsWith("    "));
  const recipeLine = justfileLines[testRecipeIndex + 1];
  writeFileSync(upstreamJustfilePath, upstreamJustfile.replace(recipeLine, "    @echo changed"));
  const managed = await runDoctorOnline(["--check"]);
  await t.test("managed block and recipe drift do not fail --check", () => {
    assert.equal(managed.status, 0, managed.output);
  });
  await t.test("managed block drift is named", () => {
    assert.ok(managed.output.includes("AGENTS.md (managed block)"), managed.output);
  });
  await t.test("justfile recipe drift is named", () => {
    assert.ok(managed.output.includes("justfile (recipe test)"), managed.output);
  });

  // Offline network degrades to an ok notice, never a failure.
  syncUpstream();
  const unreachable = await runDoctorOnline(["--check"], {
    DOCTOR_UPSTREAM_API_URL: "http://127.0.0.1:1",
    DOCTOR_UPSTREAM_RAW_URL: "http://127.0.0.1:1",
  });
  await t.test("unreachable upstream does not fail --check", () => {
    assert.equal(unreachable.status, 0, unreachable.output);
  });
  await t.test("unreachable upstream degrades to skipped", () => {
    assert.ok(unreachable.output.includes("upstream.drift"), unreachable.output);
  });
  await t.test("unreachable upstream reports skipped detail", () => {
    assert.ok(unreachable.output.includes("skipped (offline or unavailable)"), unreachable.output);
  });
});
