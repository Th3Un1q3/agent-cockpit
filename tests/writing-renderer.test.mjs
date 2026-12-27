import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createWorkspace, repoRoot } from "./harness.mjs";

const DUPLICATE_QUOTE = "Use the frobnicate tool carefully.";

function writeFixture(ws) {
  const extraSentences = Array.from(
    { length: 12 },
    (_, i) => `Background sentence number ${i + 1} supports the setup.`,
  );
  ws.write(
    "guide-x.md",
    [
      "# Guide X",
      "",
      DUPLICATE_QUOTE,
      "",
      "1. First do the setup step.",
      "",
      "2. Second run the frobnicate command.",
      "",
      "3. Third verify the output carefully.",
      "",
      ...extraSentences,
      "",
    ].join("\n"),
  );
  ws.write("guide-x.writing/brief.md", "# Brief\n\n## Pass stack\n\n1. core\n2. `unslop` (builtin)\n");
  ws.write(
    "guide-x.writing/critique.md",
    [
      "# Critique",
      "",
      "## C-099",
      "- guardian: Message",
      "- pass: core",
      "- severity: P3",
      "- dimension: clarity",
      "- status: accepted",
      "- anchor-file: guide-x.md",
      "- anchor-heading: Guide X",
      `- anchor-quote: ${JSON.stringify(DUPLICATE_QUOTE)}`,
      "",
      "### Evidence",
      "Round 1 comment the human already accepted.",
      "",
      "## C-501",
      "- guardian: Message",
      "- pass: core",
      "- severity: P1",
      "- dimension: grounding",
      "- status: open",
      "- round: 2",
      "- anchor-file: guide-x.md",
      "- anchor-heading: Guide X",
      '- anchor-quote: "Third verify the output carefully."',
      "",
      "### Evidence",
      "Round 2 comment, not yet adjudicated.",
      "",
      "## C-502",
      "- guardian: Voice",
      "- pass: core",
      "- severity: P1",
      "- dimension: voice",
      "- status: reopened",
      "- round: 1",
      "- anchor-file: guide-x.md",
      "- anchor-heading: Guide X",
      '- anchor-quote: "First do the setup step."',
      "",
      "### Evidence",
      "Round 1 comment reopened by validation in Round 2.",
      "",
      "## C-101",
      "- guardian: Message",
      "- pass: core",
      "- severity: P1",
      "- dimension: grounding",
      "- status: open",
      "- anchor-file: guide-x.md",
      "- anchor-heading: Guide X",
      `- anchor-quote: ${JSON.stringify(DUPLICATE_QUOTE)}`,
      "",
      "### Evidence",
      "The term is used before it is grounded.",
      "",
      "### A-101 for C-101",
      "- kind: rewrite",
      "- status: offered",
      "- tradeoff: longer, clearer",
      "",
      "> Frobnicate, the small build tool, should be used carefully.",
      "",
      "## C-201",
      "- guardian: Unslop",
      "- pass: unslop",
      "- severity: P2",
      "- dimension: slop",
      "- status: open",
      "- anchor-file: guide-x.md",
      "- anchor-heading: Guide X",
      `- anchor-quote: ${JSON.stringify(DUPLICATE_QUOTE)}`,
      "",
      "### Evidence",
      "Same sentence, second guardian's perspective.",
      "",
      "### A-102 for C-201",
      "- kind: rewrite",
      "- status: offered",
      "- tradeoff: diff-format suggestion",
      "",
      "```diff",
      `-Use the frobnicate tool carefully.`,
      "+Frobnicate carefully, please.",
      "```",
      "",
      "## C-301",
      "- guardian: Message",
      "- pass: core",
      "- severity: P2",
      "- dimension: clarity",
      "- status: open",
      "- anchor-file: guide-x.md",
      "- anchor-heading: Guide X",
      '- anchor-quote: "Second run the frobnicate command."',
      "",
      "### Evidence",
      "List item needs a subject.",
      "",
      "### A-901",
      "- kind: rewrite",
      "- status: offered",
      "- tradeoff: standalone focus suggestion",
      "- focus: list wording",
      '- anchor-quote: "Second run the frobnicate command."',
      "",
      "> Run the frobnicate command second.",
      "",
      ...extraSentences.flatMap((sentence, i) => [
        `## C-4${String(i).padStart(2, "0")}`,
        "- guardian: Message",
        "- pass: core",
        "- severity: P3",
        "- dimension: clarity",
        "- status: open",
        "- anchor-file: guide-x.md",
        "- anchor-heading: Guide X",
        `- anchor-quote: ${JSON.stringify(sentence)}`,
        "",
        "### Evidence",
        "Generated realistic-scale comment.",
        "",
      ]),
    ].join("\n"),
  );
  ws.write("guide-x.writing/trace.md", "# Trace\n");
  ws.write("guide-x.writing/versions/v001.md", "# Guide X\n\nOld text.\n");
  ws.write(
    "guide-x.writing/versions/v002.md",
    `# Guide X\n\n${DUPLICATE_QUOTE}\n\n1. First do the setup step.\n`,
  );
}

function render(ws) {
  return ws.runScript("skills/writing/scripts/render-review.mjs", [
    "render",
    "--piece",
    ws.path("guide-x.md"),
    "--bundle",
    ws.path("guide-x.writing"),
  ]);
}

test("writing renderer keeps one ordered list and never renders empty anchor marks", () => {
  const ws = createWorkspace({ scaffold: false });
  writeFixture(ws);

  const result = render(ws);
  assert.equal(result.status, 0, result.output);
  const html = ws.read("guide-x.writing/review.html");

  assert.equal((html.match(/<ol>/g) ?? []).length, 1, "loose ordered list must stay one <ol>");
  assert.doesNotMatch(html, /<mark[^>]*>\s*<\/mark>/, "no empty anchor marks");
  assert.match(html, /<mark[^>]*data-comment="[^"]*C-101[^"]*"[^>]*>[^<]+/, "C-101 mark has text");
  assert.match(html, /<mark[^>]*data-comment="[^"]*C-201[^"]*"[^>]*>[^<]+/, "C-201 mark has text");
});

test("writing renderer places collapsed inline threads with one-click actions and suggestion diffs", () => {
  const ws = createWorkspace({ scaffold: false });
  writeFixture(ws);

  const result = render(ws);
  assert.equal(result.status, 0, result.output);
  const html = ws.read("guide-x.writing/review.html");

  const pieceEnd = html.indexOf("</article>");
  const threadAt = html.indexOf('data-thread-for="C-101"');
  assert.ok(threadAt >= 0, "thread for C-101 exists");
  assert.ok(threadAt < pieceEnd, "threads sit in the document flow, not a sidebar");
  assert.doesNotMatch(html, /<aside/, "no sidebar panel");
  assert.match(html, /class="thread-body" hidden/, "threads start collapsed");
  assert.match(html, /<button[^>]*data-action="accept-suggestion"[^>]*>Accept suggestion<\/button>/);
  assert.match(html, /<button[^>]*data-action="decline"[^>]*>Decline<\/button>/);
  assert.match(html, /<button[^>]*data-action="pin"[^>]*>Pin<\/button>/);
  assert.match(html, /class="diff-del"/);
  assert.match(html, /--- a\/guide-x\.md/);
  assert.match(html, /@@ -\d+,\d+ \+\d+,\d+ @@/);
  assert.match(html, /\+Frobnicate, the small build tool/);
  assert.match(html, /\+Frobnicate carefully, please\./, "fenced diff candidate is parsed and rendered");
  assert.match(html, /id="thread-c-201"[\s\S]*?<button[^>]*>Accept suggestion<\/button>/, "Accept exists even without an Alternative");
  assert.match(html, /data-thread-for="A-901"/, "standalone Focus Alternative renders");
  assert.match(html, /\+Run the frobnicate command second\./);
  assert.equal((html.match(/<section class="thread /g) ?? []).length, 19, "18 comments + 1 standalone thread at realistic scale");
});

test("writing renderer hides accepted previous-round comments by default", () => {
  const ws = createWorkspace({ scaffold: false });
  writeFixture(ws);

  const result = render(ws);
  assert.equal(result.status, 0, result.output);
  const html = ws.read("guide-x.writing/review.html");

  assert.match(html, /id="round-filter"/);
  assert.match(html, /id="show-resolved"/);
  assert.match(
    html,
    /<section class="thread[^"]*is-filtered"[^>]*data-thread-for="C-099"/,
    "accepted legacy comment starts filtered out",
  );
  assert.doesNotMatch(
    html,
    /<section class="thread[^"]*is-filtered"[^>]*data-thread-for="C-501"/,
    "latest-round open comment is visible",
  );
  assert.doesNotMatch(
    html,
    /<section class="thread[^"]*is-filtered"[^>]*data-thread-for="C-502"/,
    "reopened comment is visible even from an earlier round",
  );
});

test("writing renderer selection bridge exports pass requests and selection comments into the trace", () => {
  const ws = createWorkspace({ scaffold: false });
  writeFixture(ws);

  const result = render(ws);
  assert.equal(result.status, 0, result.output);
  const html = ws.read("guide-x.writing/review.html");
  assert.match(html, /data-pass-request="unslop"/, "Pass request button for a text selection");
  assert.match(html, /id="selection-quote"/);
  assert.match(html, /id="selection-comment-text"/);
  assert.match(html, /selectionchange/, "selection tracking is wired");
  assert.match(html, /passRequests/, "export carries pass requests");

  ws.write("reactions-export.json", JSON.stringify({
    schemaVersion: 1,
    piece: "guide-x.md",
    reactions: [
      { target: "C-101", decision: "accept", alternativeId: "A-101", pin: true, reason: "ground terms first", comment: "", suggestion: "" },
    ],
    passRequests: [
      { pass: "unslop", quote: DUPLICATE_QUOTE, heading: "Guide X" },
    ],
    selectionComments: [
      { quote: DUPLICATE_QUOTE, heading: "Guide X", comment: "tighten this opening" },
    ],
  }));

  const args = [
    "import",
    "--bundle",
    ws.path("guide-x.writing"),
    "--file",
    ws.path("reactions-export.json"),
  ];
  const first = ws.runScript("skills/writing/scripts/render-review.mjs", args);
  assert.equal(first.status, 0, first.output);
  assert.match(first.output, /imported 3 reaction\(s\)/);
  const trace = ws.read("guide-x.writing/trace.md");
  assert.match(trace, /- type: pass-request\n- pass: unslop/);
  assert.match(trace, /- type: selection-comment/);
  assert.match(trace, /- pin: true/);
  assert.match(trace, /tighten this opening/);

  const second = ws.runScript("skills/writing/scripts/render-review.mjs", args);
  assert.equal(second.status, 0, second.output);
  assert.match(second.output, /0 imported, all duplicates/);
  assert.equal((ws.read("guide-x.writing/trace.md").match(/pass-request/g) ?? []).length, 1);
});

test("writing renderer offers quick actions for a selection in a floating toolbar", () => {
  const ws = createWorkspace({ scaffold: false });
  writeFixture(ws);

  const result = render(ws);
  assert.equal(result.status, 0, result.output);
  const html = ws.read("guide-x.writing/review.html");

  assert.match(html, /class="[^"]*selection-bar"[^>]*id="selection-bar"/);
  assert.match(html, /<select id="quick-action"/);
  for (const action of ["review-line", "find-alternatives", "unslop", "rewrite", "shorten", "check-grounding"]) {
    assert.match(html, new RegExp(`<option value="${action}">`), `quick action ${action}`);
  }
  assert.match(html, /id="run-quick-action"/);
  assert.match(html, /getBoundingClientRect/, "toolbar anchors at the selection");
  assert.match(html, /quick-action/, "quick action wired to pass requests");
});

test("writing renderer selection toolbar stays visible while its input is focused", () => {
  const ws = createWorkspace({ scaffold: false });
  writeFixture(ws);

  const result = render(ws);
  assert.equal(result.status, 0, result.output);
  const html = ws.read("guide-x.writing/review.html");

  assert.doesNotMatch(html, /\.selection-bar\{[^}]*display:none/, "toolbar is not hidden by default");
  assert.match(html, /\.selection-bar\{[^}]*position:fixed/);
  assert.match(html, /contains\(document\.activeElement\)/, "focus inside the toolbar never dismisses it");
});

test("writing renderer serve mode imports, applies suggestions, and completes a round over HTTP", async () => {
  const ws = createWorkspace({ scaffold: false });
  writeFixture(ws);
  const script = `${repoRoot}/skills/writing/scripts/render-review.mjs`;
  const child = spawn(
    process.execPath,
    [
      script,
      "serve",
      "--piece",
      ws.path("guide-x.md"),
      "--bundle",
      ws.path("guide-x.writing"),
      "--port",
      "0",
    ],
    { cwd: ws.root },
  );
  let stdout = "";
  let stderr = "";
  child.stderr.on("data", (d) => { stderr += d; });
  try {
    const base = await new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => rejectPromise(new Error(`no serve URL; stdout=${stdout} stderr=${stderr}`)), 5000);
      child.stdout.on("data", (d) => {
        stdout += d;
        const match = /http:\/\/127\.0\.0\.1:(\d+)\//.exec(stdout);
        if (match) {
          clearTimeout(timer);
          resolvePromise(`http://127.0.0.1:${match[1]}`);
        }
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        rejectPromise(new Error(`serve exited early (${code}): ${stderr}`));
      });
    });

    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    const pageText = await page.text();
    const token = /__WRITE_TOKEN__="([^"]+)"/.exec(pageText)?.[1];
    assert.ok(token, "served page carries a per-run token");
    assert.match(pageText, /id="complete-round"/);

    const payload = {
      schemaVersion: 1,
      piece: "guide-x.md",
      reactions: [
        { target: "C-101", decision: "accept", alternativeId: "A-101", pin: false, reason: "", comment: "", suggestion: "" },
      ],
      passRequests: [],
      selectionComments: [],
    };
    const post = (path, body, tokenValue) =>
      fetch(`${base}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(tokenValue ? { "x-write-token": tokenValue } : {}),
        },
        body: JSON.stringify(body),
      });

    assert.equal((await post("/reactions", payload, null)).status, 401);
    const imported = await post("/reactions", payload, token);
    assert.equal(imported.status, 200);
    assert.deepEqual((await imported.json()).imported, 1);

    const applied = await post("/apply-suggestion", { alternativeId: "A-101" }, token);
    assert.equal(applied.status, 200, await applied.text());
    assert.match(ws.read("guide-x.md"), /Frobnicate, the small build tool/);

    const again = await post("/apply-suggestion", { alternativeId: "A-101" }, token);
    assert.equal(again.status, 200);
    assert.equal((await again.json()).alreadyApplied, true);
    assert.equal(ws.read("guide-x.md").match(/Frobnicate, the small build tool/g).length, 1);

    const completed = await post("/complete-round", { schemaVersion: 1, piece: "guide-x.md", reactions: [], passRequests: [], selectionComments: [] }, token);
    assert.equal(completed.status, 200);
    const result = await completed.json();
    assert.match(result.snapshot, /^versions\/v\d+-complete-round\.md$/);
    assert.ok(ws.exists(`guide-x.writing/${result.snapshot}`));
    assert.match(ws.read("guide-x.writing/trace.md"), /## Complete round/);
  } finally {
    child.kill("SIGTERM");
  }
});
