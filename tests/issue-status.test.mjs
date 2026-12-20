import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createWorkspace } from "./harness.mjs";

const FAKE_GH = String.raw`#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (process.env.FAKE_GH_LOG) fs.appendFileSync(process.env.FAKE_GH_LOG, JSON.stringify(args) + "\n");
if (args[0] === "repo" && args[1] === "view") {
  process.stdout.write((process.env.FAKE_GH_REPO || "acme/repo") + "\n");
  process.exit(0);
}
if (args[0] === "issue" && args[1] === "edit") {
  process.stdout.write("edited\n");
  process.exit(0);
}
if (process.env.FAKE_GH_RAW !== undefined) {
  process.stdout.write(process.env.FAKE_GH_RAW);
  process.exit(0);
}
if (process.env.FAKE_GH_FAIL) {
  process.stderr.write(process.env.FAKE_GH_FAIL + "\n");
  process.exit(1);
}
if (process.env.FAKE_GH_FAIL_STDOUT) {
  process.stdout.write(process.env.FAKE_GH_FAIL_STDOUT + "\n");
  process.exit(1);
}
if (process.env.FAKE_GH_SILENT) process.exit(1);
if (args[0] === "api" && args[1] === "graphql") {
  const query = (args[args.indexOf("-f") + 1] || "").replace(/^query=/, "");
  const vars = {};
  for (let i = 0; i + 1 < args.length; i++) {
    if (args[i] !== "-F") continue;
    const [key, ...values] = args[i + 1].split("=");
    vars[key] = values.join("=");
  }
  const fixture = JSON.parse(fs.readFileSync(process.env.FAKE_GH_FIXTURE, "utf8"));
  if (query.includes("planningStatuses")) {
    process.stdout.write(JSON.stringify({
      data: {
        repository: {
          issue: fixture.missingIssue ? null : fixture.issue,
          planningStatuses: fixture.missingStatuses ? null : { nodes: fixture.statuses },
        },
      },
    }));
    process.exit(0);
  }
  if (query.includes("issue(number: $number)")) {
    process.stdout.write(JSON.stringify({
      data: { repository: { issue: fixture.missingDuplicate ? null : { id: fixture.duplicateId || "I_dup" } } },
    }));
    process.exit(0);
  }
  if (query.includes("setIssueStatus")) {
    if (fixture.graphqlErrors) {
      process.stdout.write(JSON.stringify({ errors: fixture.graphqlErrors }));
      process.exit(0);
    }
    if (fixture.noData) {
      process.stdout.write(JSON.stringify({}));
      process.exit(0);
    }
    const target = fixture.statuses.find((status) => status.id === vars.statusId);
    const closed = ["Done", "Not planned", "Duplicate"].includes(target.name);
    process.stdout.write(JSON.stringify({
      data: {
        setIssueStatus: fixture.missingMutation ? {} : {
          issue: {
            number: fixture.issue.number,
            title: fixture.issue.title,
            state: fixture.omitState ? null : (closed ? "CLOSED" : "OPEN"),
            status: fixture.omitStatus ? null : { name: target.name },
          },
        },
      },
    }));
    process.exit(0);
  }
  process.stdout.write(JSON.stringify({ errors: [{ message: "unexpected query" }] }));
  process.exit(0);
}
process.stderr.write("unexpected gh args: " + args.join(" ") + "\n");
process.exit(1);
`;

const STATUSES = [
  { id: "S_DRAFT", name: "Draft" },
  { id: "S_BACKLOG", name: "Backlog" },
  { id: "S_TODO", name: "Todo" },
  { id: "S_PROGRESS", name: "In progress" },
  { id: "S_REVIEW", name: "In review" },
  { id: "S_DONE", name: "Done" },
  { id: "S_NOTPLANNED", name: "Not planned" },
  { id: "S_DUPLICATE", name: "Duplicate" },
];

function fixture(overrides = {}) {
  return {
    statuses: STATUSES,
    duplicateId: "I_99",
    issue: {
      id: "I_21",
      number: 21,
      title: "Ticket",
      state: "OPEN",
      status: { id: "S_BACKLOG", name: "Backlog" },
      labels: { nodes: [{ name: "ready-for-agent" }] },
    },
    ...overrides,
  };
}

function makeWorkspace() {
  const ws = createWorkspace({ scaffold: false });
  ws.stub("gh", FAKE_GH);
  return ws;
}

function runIssue(ws, args, { data = fixture(), env = {} } = {}) {
  const fixturePath = ws.path("fixture.json");
  ws.write("fixture.json", `${JSON.stringify(data)}\n`);
  const logPath = ws.path("gh.log");
  rmSync(logPath, { force: true });
  const result = ws.runScript("tools/issue.mjs", args, {
    env: { FAKE_GH_FIXTURE: fixturePath, FAKE_GH_LOG: logPath, ...env },
  });
  const calls = existsSync(logPath)
    ? readFileSync(logPath, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line))
    : [];
  return { ...result, calls };
}

function mutationCall(result) {
  return result.calls.find((args) => args.some((arg) => arg.includes("setIssueStatus")));
}

test("issue status sets a named planning status", () => {
  const run = runIssue(makeWorkspace(), ["status", "21", "In review", "--repo", "acme/repo"]);
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /issue #21: Backlog -> In review \(open\)/);
  const mutation = mutationCall(run);
  assert.ok(mutation);
  assert.ok(mutation.includes("issueId=I_21"));
  assert.ok(mutation.includes("statusId=S_REVIEW"));
});

test("issue start claims the issue, removes ready-for-agent, and sets In progress", () => {
  const run = runIssue(makeWorkspace(), ["start", "21", "--repo", "acme/repo"]);
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /issue #21: Backlog -> In progress \(open\)/);
  const edit = run.calls.find((args) => args[0] === "issue" && args[1] === "edit");
  assert.ok(edit);
  assert.ok(edit.includes("@me"));
  assert.ok(edit.includes("--remove-label"));
  assert.ok(edit.includes("ready-for-agent"));
  const mutation = mutationCall(run);
  assert.ok(mutation);
  assert.ok(mutation.includes("statusId=S_PROGRESS"));
  assert.ok(run.calls.indexOf(edit) < run.calls.indexOf(mutation));
});

test("issue start infers the repo and tolerates already-started issues without the label", () => {
  const data = fixture({
    issue: {
      ...fixture().issue,
      status: { id: "S_PROGRESS", name: "In progress" },
      labels: { nodes: [] },
    },
  });
  const run = runIssue(makeWorkspace(), ["start", "21"], { data });
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /issue #21: already In progress/);
  const view = run.calls.find((args) => args[0] === "repo" && args[1] === "view");
  assert.ok(view);
  const edit = run.calls.find((args) => args[0] === "issue" && args[1] === "edit");
  assert.ok(edit);
  assert.ok(!edit.includes("--remove-label"));
  assert.equal(mutationCall(run), undefined);
});

test("issue finish sets Done and reports the closed state", () => {
  const data = fixture({
    issue: {
      ...fixture().issue,
      status: { id: "S_PROGRESS", name: "In progress" },
      labels: { nodes: [] },
    },
  });
  const run = runIssue(makeWorkspace(), ["finish", "21", "--repo=acme/repo"], { data });
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /issue #21: In progress -> Done \(closed\)/);
  const mutation = mutationCall(run);
  assert.ok(mutation);
  assert.ok(mutation.includes("statusId=S_DONE"));
});

test("issue finish is a no-op when already closed Done", () => {
  const data = fixture({
    issue: {
      ...fixture().issue,
      status: { id: "S_DONE", name: "Done" },
      state: "CLOSED",
      labels: { nodes: [] },
    },
  });
  const run = runIssue(makeWorkspace(), ["finish", "21", "--repo", "acme/repo"], { data });
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /issue #21: already Done/);
  assert.equal(mutationCall(run), undefined);
});

test("issue finish closes an open issue whose status already reads Done", () => {
  const data = fixture({
    issue: { ...fixture().issue, status: { id: "S_DONE", name: "Done" }, labels: { nodes: [] } },
  });
  const run = runIssue(makeWorkspace(), ["finish", "21", "--repo", "acme/repo"], { data });
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /issue #21: Done -> Done \(closed\)/);
  assert.ok(mutationCall(run));
});

test("issue status unchanged is a no-op", () => {
  const data = fixture({
    issue: { ...fixture().issue, status: { id: "S_REVIEW", name: "In review" }, labels: { nodes: [] } },
  });
  const run = runIssue(makeWorkspace(), ["status", "21", "in review", "--repo", "acme/repo"], { data });
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /issue #21: unchanged \(In review\)/);
  assert.equal(mutationCall(run), undefined);
});

test("issue status handles Duplicate with --duplicate-of", () => {
  const run = runIssue(makeWorkspace(), [
    "status", "21", "duplicate", "--duplicate-of=99", "--repo", "acme/repo",
  ], { data: fixture({ issue: { ...fixture().issue, labels: { nodes: [] } } }) });
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /issue #21: Backlog -> Duplicate \(closed\)/);
  const duplicateQuery = run.calls.find((args) => args.some((arg) => arg.includes("issue(number: $number)")));
  assert.ok(duplicateQuery);
  const mutation = mutationCall(run);
  assert.ok(mutation);
  assert.ok(mutation.includes("duplicateIssueId=I_99"));
  assert.ok(mutation.includes("statusId=S_DUPLICATE"));
});

test("issue status re-applies Duplicate to validate and link the duplicate issue", () => {
  const data = fixture({
    issue: {
      ...fixture().issue,
      status: { id: "S_DUPLICATE", name: "Duplicate" },
      state: "CLOSED",
      labels: { nodes: [] },
    },
  });
  const run = runIssue(makeWorkspace(), [
    "status", "21", "Duplicate", "--duplicate-of", "99", "--repo", "acme/repo",
  ], { data });
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /issue #21: Duplicate -> Duplicate \(closed\)/);
  const duplicateQuery = run.calls.find((args) => args.some((arg) => arg.includes("issue(number: $number)")));
  assert.ok(duplicateQuery);
  const mutation = mutationCall(run);
  assert.ok(mutation);
  assert.ok(mutation.includes("duplicateIssueId=I_99"));
});

test("issue validates command input and reports gh failures", () => {
  const ws = makeWorkspace();

  let run = runIssue(ws, ["status", "21", "Nope", "--repo", "acme/repo"]);
  assert.notEqual(run.status, 0);
  assert.match(run.output, /unknown status "Nope"/);

  run = runIssue(ws, ["status", "21", "Duplicate", "--repo", "acme/repo"]);
  assert.notEqual(run.status, 0);
  assert.match(run.output, /requires --duplicate-of/);

  run = runIssue(ws, ["status", "21", "Done", "--duplicate-of", "99", "--repo", "acme/repo"]);
  assert.notEqual(run.status, 0);
  assert.match(run.output, /only valid with status "Duplicate"/);

  run = runIssue(ws, ["start", "21", "--duplicate-of=99", "--repo", "acme/repo"]);
  assert.notEqual(run.status, 0);
  assert.match(run.output, /only valid with status "Duplicate"/);

  run = runIssue(ws, ["finish", "21", "--duplicate-of", "99", "--repo", "acme/repo"]);
  assert.notEqual(run.status, 0);
  assert.match(run.output, /only valid with status "Duplicate"/);

  run = runIssue(ws, ["status", "21", "--repo", "acme/repo"]);
  assert.equal(run.status, 2);
  assert.match(run.output, /usage:/);

  run = runIssue(ws, ["start", "0", "--repo", "acme/repo"]);
  assert.notEqual(run.status, 0);
  assert.match(run.output, /positive issue number/);

  run = runIssue(ws, ["bogus", "21", "--repo", "acme/repo"]);
  assert.equal(run.status, 2);
  assert.match(run.output, /unknown command "bogus"/);

  run = runIssue(ws, ["bogus"], { env: { PATH: ws.home } });
  assert.equal(run.status, 2);
  assert.match(run.output, /unknown command "bogus"/);

  run = runIssue(ws, ["status"], { env: { PATH: ws.home } });
  assert.equal(run.status, 2);
  assert.match(run.output, /usage:/);

  run = runIssue(ws, []);
  assert.equal(run.status, 2);
  assert.match(run.output, /usage:/);

  run = runIssue(ws, ["--help"]);
  assert.equal(run.status, 0);
  assert.match(run.output, /usage: issue\.mjs/);

  run = runIssue(ws, ["-h"]);
  assert.equal(run.status, 0);
  assert.match(run.output, /usage: issue\.mjs/);

  run = runIssue(ws, ["status", "21", "Done", "--repo", "bad"]);
  assert.notEqual(run.status, 0);
  assert.match(run.output, /--repo must look like owner\/name/);

  run = runIssue(ws, ["status", "21", "Done", "--repo="]);
  assert.notEqual(run.status, 0);
  assert.match(run.output, /--repo must look like owner\/name, got ""/);

  run = runIssue(ws, ["status", "21", "Done", "--repo"]);
  assert.notEqual(run.status, 0);
  assert.match(run.output, /--repo requires owner\/name/);

  run = runIssue(ws, ["status", "21", "Duplicate", "--duplicate-of", "--repo", "acme/repo"]);
  assert.notEqual(run.status, 0);
  assert.match(run.output, /--duplicate-of must be a positive issue number/);

  run = runIssue(ws, ["status", "21", "Done", "--nope", "--repo", "acme/repo"]);
  assert.notEqual(run.status, 0);
  assert.match(run.output, /unknown flag: --nope/);

  run = runIssue(ws, ["status", "21", "Done", "--duplicate-of", "0", "--repo", "acme/repo"]);
  assert.notEqual(run.status, 0);
  assert.match(run.output, /--duplicate-of must be a positive issue number/);

  run = runIssue(ws, ["status", "21", "Done", "--repo", "acme/repo"], { env: { FAKE_GH_FAIL: "auth missing" } });
  assert.notEqual(run.status, 0);
  assert.match(run.output, /auth missing/);

  run = runIssue(ws, ["status", "21", "Done", "--repo", "acme/repo"], { env: { FAKE_GH_FAIL_STDOUT: "stdout failure" } });
  assert.notEqual(run.status, 0);
  assert.match(run.output, /stdout failure/);

  run = runIssue(ws, ["status", "21", "Done", "--repo", "acme/repo"], { env: { FAKE_GH_SILENT: "1" } });
  assert.notEqual(run.status, 0);
  assert.match(run.output, /gh failed/);

  run = runIssue(ws, ["status", "21", "Done", "--repo", "acme/repo"], { env: { PATH: ws.home } });
  assert.notEqual(run.status, 0);
  assert.match(run.output, /cannot run gh/);

  run = runIssue(ws, ["status", "21", "Done", "--repo", "acme/repo"], { env: { FAKE_GH_RAW: "not json" } });
  assert.notEqual(run.status, 0);
  assert.match(run.output, /invalid JSON/);

  run = runIssue(ws, ["status", "21", "Done", "--repo", "acme/repo"], {
    data: fixture({ issue: { ...fixture().issue, labels: { nodes: [] } }, missingIssue: true }),
  });
  assert.notEqual(run.status, 0);
  assert.match(run.output, /issue #21 not found/);

  run = runIssue(ws, ["status", "21", "Done", "--repo", "acme/repo"], {
    data: fixture({ issue: { ...fixture().issue, labels: { nodes: [] } }, graphqlErrors: [{ message: "scope missing" }] }),
  });
  assert.notEqual(run.status, 0);
  assert.match(run.output, /scope missing/);

  run = runIssue(ws, ["status", "21", "Done", "--repo", "acme/repo"], {
    data: fixture({ issue: { ...fixture().issue, labels: { nodes: [] } }, graphqlErrors: [{}] }),
  });
  assert.notEqual(run.status, 0);
  assert.match(run.output, /\[object Object\]/);

  run = runIssue(ws, ["status", "21", "Done", "--repo", "acme/repo"], {
    data: fixture({ issue: { ...fixture().issue, labels: { nodes: [] } }, missingStatuses: true }),
  });
  assert.notEqual(run.status, 0);
  assert.match(run.output, /unknown status "Done"/);

  run = runIssue(ws, ["status", "21", "Done", "--repo", "acme/repo"], {
    data: fixture({
      issue: { ...fixture().issue, status: null, labels: { nodes: [] } },
      omitState: true,
      omitStatus: true,
    }),
  });
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /issue #21: none -> unknown/);

  run = runIssue(ws, ["status", "21", "Done", "--repo", "acme/repo"], {
    data: fixture({ issue: { ...fixture().issue, labels: { nodes: [] } }, noData: true }),
  });
  assert.notEqual(run.status, 0);
  assert.match(run.output, /returned no data/);

  run = runIssue(ws, ["status", "21", "Done", "--repo", "acme/repo"], {
    data: fixture({ issue: { ...fixture().issue, labels: { nodes: [] } }, missingMutation: true }),
  });
  assert.notEqual(run.status, 0);
  assert.match(run.output, /setIssueStatus returned no issue/);

  run = runIssue(ws, ["status", "21", "Duplicate", "--duplicate-of", "99", "--repo", "acme/repo"], {
    data: fixture({ issue: { ...fixture().issue, labels: { nodes: [] } }, missingDuplicate: true }),
  });
  assert.notEqual(run.status, 0);
  assert.match(run.output, /issue #99 not found/);

  run = runIssue(ws, ["start", "21", "--repo", "acme/repo"]);
  assert.equal(run.status, 0, run.output);
  run = runIssue(ws, ["start", "21", "extra", "--repo", "acme/repo"]);
  assert.equal(run.status, 2);
  run = runIssue(ws, ["finish", "21", "extra", "--repo", "acme/repo"]);
  assert.equal(run.status, 2);
});
