import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { createWorkspace, repoRoot } from "./harness.mjs";

const GH_STUB = `#!/usr/bin/env bash
if [ "$1" = "--version" ]; then echo "gh version 9.9.9 (test)"; exit 0; fi
if [ "$1" = "auth" ] && [ "$2" = "status" ]; then exit 0; fi
exit 0
`;

const CURL_STUB = `#!/usr/bin/env bash
url=""
for argument in "$@"; do url="$argument"; done
printf '%s\\n' "$*" >> "$SETUP_CURL_LOG"
case "$url" in
  *browse/install*)
    [ "\${SETUP_CURL_FAIL:-0}" = "1" ] && { echo "network down" >&2; exit 1; }
    cat <<'SCRIPT'
if [ -n "\${SETUP_BROWSE_ARGS:-}" ]; then printf '%s\\n' "$*" >> "$SETUP_BROWSE_ARGS"; fi
mkdir -p "$HOME/.local/bin"
printf '%s\\n' '#!/usr/bin/env bash' 'if [ "$1" = "--version" ]; then echo "browse 0.5.1 (test)"; exit 0; fi' 'exit 0' \\
  > "$HOME/.local/bin/browse"
chmod +x "$HOME/.local/bin/browse"
SCRIPT
    ;;
  *opencode.ai*)
    [ "\${SETUP_CURL_FAIL:-0}" = "1" ] && { echo "network down" >&2; exit 1; }
    mkdir -p "$HOME/.opencode/bin"
    printf '%s\\n' '#!/usr/bin/env bash' 'echo "opencode v9.9.9 (installed)"' \\
      > "$HOME/.opencode/bin/opencode"
    chmod +x "$HOME/.opencode/bin/opencode"
    ;;
esac
`;

const SUDO_STUB = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$SETUP_SUDO_LOG"
case "$*" in
  *'apt-get install'*)
    printf '%s\\n' '#!/usr/bin/env bash' 'echo "pdftotext 1.0 (test)"' > "$FAKEBIN/pdftotext"
    chmod +x "$FAKEBIN/pdftotext"
    ;;
esac
exit 0
`;

function walkFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const target = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walkFiles(target));
    else if (entry.isFile()) files.push(target);
  }
  return files;
}

function isFile(target) {
  try {
    return statSync(target).isFile();
  } catch {
    return false;
  }
}

function isDirectory(target) {
  try {
    return statSync(target).isDirectory();
  } catch {
    return false;
  }
}

function isExecutable(target) {
  try {
    const information = statSync(target);
    return information.isFile() && (information.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

function readLog(file) {
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

function clearLog(file) {
  writeFileSync(file, "");
}

test("setup provisioning", async (t) => {
  // Static repository wiring.
  await t.test("postCreate calls just setup", () => {
    const raw = readFileSync(join(repoRoot, ".devcontainer", "devcontainer.json"), "utf8");
    const config = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ""));
    assert.equal(config.postCreateCommand, "just setup");
  });

  await t.test("justfile exposes the setup recipe", () => {
    const lines = readFileSync(join(repoRoot, "justfile"), "utf8").split(/\r?\n/);
    assert.ok(
      lines.some((line) => /^setup \*args:/.test(line)),
      "justfile has no `setup *args:` recipe",
    );
  });

  await t.test("post-create hook is removed", () => {
    assert.equal(existsSync(join(repoRoot, ".devcontainer", "hooks", "post-create.sh")), false);
  });

  await t.test("opencode installer lives only in provisioning", () => {
    const matches = [];
    for (const file of walkFiles(join(repoRoot, "scripts"))) {
      const lines = readFileSync(file, "utf8").split(/\r?\n/);
      if (lines.some((line) => /curl.*opencode\.ai/.test(line))) matches.push(file);
    }
    const provision = join(repoRoot, "scripts", "provision.mjs");
    assert.ok(matches.includes(provision), "provision.mjs should own the opencode installer");
    assert.deepEqual(
      matches.filter((file) => file !== provision),
      [],
    );
  });

  // Fresh container setup installs all missing software and patches the agentic setup.
  const ws = createWorkspace();
  ws.remove("opencode.jsonc");
  ws.stub("gh", GH_STUB);
  ws.stub("curl", CURL_STUB);
  ws.stub("sudo", SUDO_STUB);

  const agents = ws.read("AGENTS.md");
  const start = agents.indexOf("<!-- agent-cockpit:begin -->");
  const end = agents.indexOf("<!-- agent-cockpit:end -->");
  ws.write(
    "AGENTS.md",
    `${agents.slice(0, start)}<!-- agent-cockpit:begin -->\nstale\n${agents.slice(end)}` +
      "\n## Project notes\n\nKeep me.\n",
  );

  const logs = join(ws.base, "logs");
  mkdirSync(logs, { recursive: true });
  const curlLog = join(logs, "curl.log");
  const sudoLog = join(logs, "sudo.log");
  const browseArgsLog = join(logs, "browse-args.log");

  const setupEnv = (overrides = {}) => ({
    CONTEXT7_API_KEY: "test-key-123",
    SETUP_CURL_FAIL: "0",
    SETUP_CURL_LOG: curlLog,
    SETUP_SUDO_LOG: sudoLog,
    SETUP_BROWSE_ARGS: browseArgsLog,
    FAKEBIN: ws.bin,
    ...overrides,
  });
  const runSetup = (args = [], overrides = {}) =>
    ws.runScript("scripts/provision.mjs", [ws.root, ...args], {
      env: setupEnv(overrides),
    });

  const fresh = runSetup();
  await t.test("setup exits zero on a fresh workspace", () => {
    assert.equal(fresh.status, 0, fresh.output);
  });
  await t.test("setup creates .env from the example", () => {
    assert.equal(isFile(ws.path(".env")), true);
  });
  await t.test("setup creates the ownership directories", () => {
    assert.equal(isDirectory(join(ws.home, ".local/share/opencode")), true);
  });
  await t.test("setup creates the browse data directory", () => {
    assert.equal(isDirectory(join(ws.home, ".local/share/browse")), true);
  });
  await t.test("setup wires the git-config include", () => {
    assert.match(readFileSync(join(ws.home, ".gitconfig"), "utf8"), /gitconfig/);
  });
  await t.test("setup installs opencode", () => {
    assert.equal(isExecutable(join(ws.home, ".opencode/bin/opencode")), true);
  });
  await t.test("setup installs browse", () => {
    assert.equal(isExecutable(join(ws.home, ".local/bin/browse")), true);
  });
  await t.test("setup installs poppler-utils", () => {
    assert.equal(isExecutable(ws.binPath("pdftotext")), true);
  });
  await t.test("setup invokes the opencode installer", () => {
    assert.ok(readLog(curlLog).includes("opencode.ai/v2/install"));
  });
  await t.test("setup invokes the browse installer", () => {
    assert.ok(readLog(curlLog).includes("browse/install"));
  });
  await t.test("setup leaves browse agent config to the project", () => {
    assert.ok(readLog(browseArgsLog).includes("--agent none"));
  });
  await t.test("setup uses apt for poppler-utils", () => {
    assert.ok(readLog(sudoLog).includes("poppler-utils"));
  });
  await t.test("setup patches the managed AGENTS block", () => {
    assert.match(ws.read("AGENTS.md"), /Use `just` for everything/);
  });
  await t.test("setup preserves user AGENTS notes", () => {
    assert.match(ws.read("AGENTS.md"), /Keep me\./);
  });
  await t.test("setup generates the MCP config", () => {
    assert.equal(isFile(ws.path("opencode.jsonc")), true);
  });
  await t.test("generated config references context7 env", () => {
    assert.ok(ws.read("opencode.jsonc").includes("Bearer {env:CONTEXT7_API_KEY}"));
  });
  await t.test("generated config includes browse", () => {
    assert.ok(ws.read("opencode.jsonc").includes('"/home/vscode/.local/bin/browse"'));
  });

  // Setup check mode exits 0 when everything is in place; the just recipe forwards --check.
  const checkRun = runSetup(["--check"]);
  await t.test("setup check passes when current", () => {
    assert.equal(checkRun.status, 0, checkRun.output);
  });
  await t.test("setup check reports no actions", () => {
    assert.ok(checkRun.output.includes("0 actions"), checkRun.output);
  });

  const justCheck = ws.run("just", ["setup", "--check"], { env: setupEnv() });
  await t.test("just setup runs the provisioning check", () => {
    assert.equal(justCheck.status, 0, justCheck.output);
  });
  await t.test("just setup forwards --check", () => {
    assert.ok(justCheck.output.includes("0 actions"), justCheck.output);
  });

  // Running setup again is a no-op for installed tools.
  clearLog(curlLog);
  clearLog(sudoLog);
  const second = runSetup();
  await t.test("second setup run still passes", () => {
    assert.equal(second.status, 0, second.output);
  });
  await t.test("second setup run skips installers", () => {
    assert.equal(readLog(curlLog), "");
  });
  await t.test("second setup run skips apt", () => {
    assert.equal(readLog(sudoLog), "");
  });

  // Existing OpenCode stays untouched even if OPENCODE_VERSION changes.
  const opencodePath = join(ws.home, ".opencode/bin/opencode");
  writeFileSync(opencodePath, "#!/usr/bin/env bash\necho custom-opencode\n");
  chmodSync(opencodePath, 0o755);
  ws.append(".env", "OPENCODE_VERSION=9.9.9\n");
  clearLog(curlLog);
  runSetup();
  await t.test("existing opencode is left alone", () => {
    assert.match(readFileSync(opencodePath, "utf8"), /custom-opencode/);
  });
  await t.test("existing installs are not overwritten", () => {
    assert.equal(readLog(curlLog), "");
  });

  // Setup tries every missing install and reports all failures.
  rmSync(opencodePath, { force: true });
  rmSync(join(ws.home, ".local/bin/browse"), { force: true });
  rmSync(ws.binPath("pdftotext"), { force: true });
  clearLog(curlLog);
  const failed = runSetup([], { SETUP_CURL_FAIL: "1" });
  await t.test("setup fails when installs fail", () => {
    assert.notEqual(failed.status, 0);
  });
  await t.test("setup reports the opencode failure", () => {
    assert.ok(failed.output.includes("tool.opencode"), failed.output);
  });
  await t.test("setup reports the browse failure", () => {
    assert.ok(failed.output.includes("tool.browse"), failed.output);
  });
  await t.test("setup tries both installers", () => {
    assert.ok(readLog(curlLog).includes("opencode.ai/v2/install"));
  });
  await t.test("setup tries the second installer too", () => {
    assert.ok(readLog(curlLog).includes("browse/install"));
  });
  await t.test("setup reports installer failure details", () => {
    assert.ok(failed.output.includes("network down"), failed.output);
  });

  // Check mode is read-only and reports every missing piece.
  const checkWs = createWorkspace();
  checkWs.remove("opencode.jsonc");
  checkWs.stub("gh", GH_STUB);
  const checkResult = checkWs.runScript("scripts/provision.mjs", [checkWs.root, "--check"], {
    env: { PATH: checkWs.bin, HOME: checkWs.home },
  });
  await t.test("setup check fails with missing pieces", () => {
    assert.notEqual(checkResult.status, 0);
  });
  await t.test("setup check names the missing .env", () => {
    assert.ok(checkResult.output.includes("config.env"), checkResult.output);
  });
  await t.test("setup check names the missing opencode", () => {
    assert.ok(checkResult.output.includes("tool.opencode"), checkResult.output);
  });
  await t.test("setup check names the missing browse", () => {
    assert.ok(checkResult.output.includes("tool.browse"), checkResult.output);
  });
  await t.test("setup check writes no .env", () => {
    assert.equal(checkWs.exists(".env"), false);
  });
  await t.test("setup check creates no home directories", () => {
    assert.equal(existsSync(join(checkWs.home, ".local")), false);
  });
  await t.test("setup check generates no MCP config", () => {
    assert.equal(checkWs.exists("opencode.jsonc"), false);
  });

  const bogus = checkWs.runWorkspaceScript("scripts/provision.mjs", [checkWs.root, "--bogus"]);
  await t.test("setup check exits 2 on a broken invocation", () => {
    assert.equal(bogus.status, 2, bogus.output);
  });
});
