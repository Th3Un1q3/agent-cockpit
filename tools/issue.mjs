#!/usr/bin/env node
// Set native GitHub issue statuses and apply the repo's start/finish workflow.
// GitHub exposes statuses as planning statuses through GraphQL; `gh issue edit`
// does not have a status flag at the pinned gh version.

import { spawnSync } from "node:child_process";

class IssueError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

const USAGE = "usage: issue.mjs status <number> \"<status>\" [--duplicate-of <number>] [--repo owner/name] | start <number> [--repo owner/name] | finish <number> [--repo owner/name]\n";

function runGh(args) {
  const result = spawnSync("gh", args, { encoding: "utf8" });
  if (result.error) throw new IssueError(`cannot run gh: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "").trim().split(/\r?\n/).filter(Boolean).pop() || "gh failed";
    throw new IssueError(detail);
  }
  return result.stdout;
}

function graphql(query, variables) {
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [name, value] of Object.entries(variables)) args.push("-F", `${name}=${value}`);
  let payload;
  try {
    payload = JSON.parse(runGh(args));
  } catch (error) {
    if (error instanceof IssueError) throw error;
    throw new IssueError("gh api graphql returned invalid JSON");
  }
  if (Array.isArray(payload.errors) && payload.errors.length > 0) {
    throw new IssueError(payload.errors.map((entry) => entry.message || String(entry)).join("; "));
  }
  if (!payload.data) throw new IssueError("gh api graphql returned no data");
  return payload.data;
}

function parseRepo(repo) {
  const match = /^([^/\s]+)\/([^/\s]+)$/.exec(repo);
  if (!match) throw new IssueError(`--repo must look like owner/name, got "${repo}"`);
  return { owner: match[1], name: match[2] };
}

function resolveRepo(repoFlag) {
  if (repoFlag !== undefined) return parseRepo(repoFlag);
  return parseRepo(runGh(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]).trim());
}

const STATE_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      id
      number
      title
      state
      status { id name }
      labels(first: 50) { nodes { name } }
    }
    planningStatuses(first: 50) { nodes { id name } }
  }
}`;

function fetchIssue(repo, number) {
  const data = graphql(STATE_QUERY, { owner: repo.owner, name: repo.name, number });
  const repository = data.repository;
  const issue = repository?.issue;
  if (!issue) throw new IssueError(`issue #${number} not found in ${repo.owner}/${repo.name}`);
  return { issue, statuses: repository.planningStatuses?.nodes ?? [] };
}

function findStatus(statuses, wanted) {
  const normalized = wanted.trim().toLowerCase();
  const status = statuses.find((entry) => entry.name.toLowerCase() === normalized);
  if (!status) {
    throw new IssueError(`unknown status "${wanted}"; available: ${statuses.map((entry) => entry.name).join(", ")}`);
  }
  return status;
}

function fetchIssueId(repo, number) {
  const data = graphql(
    "query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { issue(number: $number) { id } } }",
    { owner: repo.owner, name: repo.name, number },
  );
  const id = data.repository?.issue?.id;
  if (!id) throw new IssueError(`issue #${number} not found in ${repo.owner}/${repo.name}`);
  return id;
}

function applyStatus(issue, status, duplicateIssueId) {
  const suffix = duplicateIssueId ? ", $duplicateIssueId: ID!" : "";
  const input = duplicateIssueId
    ? "issueId: $issueId, statusId: $statusId, duplicateIssueId: $duplicateIssueId"
    : "issueId: $issueId, statusId: $statusId";
  const variables = { issueId: issue.id, statusId: status.id };
  if (duplicateIssueId) variables.duplicateIssueId = duplicateIssueId;
  const data = graphql(
    `mutation($issueId: ID!, $statusId: ID!${suffix}) { setIssueStatus(input: { ${input} }) { issue { number title state status { name } } } }`,
    variables,
  );
  const updated = data.setIssueStatus?.issue;
  if (!updated) throw new IssueError("setIssueStatus returned no issue");
  return updated;
}

const STATUS = {
  duplicate: "Duplicate",
  inProgress: "In progress",
  done: "Done",
};
const CLOSED_STATUSES = new Set(["done", "not planned", "duplicate"]);

function sameStatus(issue, target) {
  return (issue.status?.name ?? "").toLowerCase() === target.name.toLowerCase();
}

function stateMatches(issue, target) {
  const issueClosed = String(issue.state ?? "").toUpperCase() === "CLOSED";
  return CLOSED_STATUSES.has(target.name.toLowerCase()) === issueClosed;
}

function report(issueBefore, issueAfter) {
  const from = issueBefore.status?.name ?? "none";
  const to = issueAfter.status?.name ?? "unknown";
  const state = issueAfter.state ? ` (${issueAfter.state.toLowerCase()})` : "";
  process.stdout.write(`issue #${issueAfter.number}: ${from} -> ${to}${state}\n`);
}

function parseNumber(raw, label) {
  if (!/^[1-9]\d*$/.test(raw ?? "")) throw new IssueError(`${label} must be a positive issue number, got "${raw ?? ""}"`);
  return Number(raw);
}

function parseFlags(argv) {
  const positional = [];
  let repo;
  let duplicateOf;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--repo") {
      repo = argv[++i];
      if (!repo) throw new IssueError("--repo requires owner/name");
    } else if (arg.startsWith("--repo=")) {
      repo = arg.slice("--repo=".length);
    } else if (arg === "--duplicate-of") {
      duplicateOf = parseNumber(argv[++i], "--duplicate-of");
    } else if (arg.startsWith("--duplicate-of=")) {
      duplicateOf = parseNumber(arg.slice("--duplicate-of=".length), "--duplicate-of");
    } else if (arg.startsWith("-")) {
      throw new IssueError(`unknown flag: ${arg}`);
    } else {
      positional.push(arg);
    }
  }
  return { positional, repo, duplicateOf };
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(USAGE);
    return;
  }
  const [command, ...rest] = argv;
  if (!command) throw new IssueError(USAGE.trim(), 2);
  if (!["status", "start", "finish"].includes(command)) throw new IssueError(`unknown command "${command}"`, 2);
  const flags = parseFlags(rest);
  const { positional, duplicateOf } = flags;

  if (command === "status") {
    if (positional.length !== 2) throw new IssueError('usage: issue.mjs status <number> "<status>" [--duplicate-of <number>]', 2);
    const number = parseNumber(positional[0], "issue number");
    const repo = resolveRepo(flags.repo);
    const { issue, statuses } = fetchIssue(repo, number);
    const target = findStatus(statuses, positional[1]);
    const isDuplicate = target.name.toLowerCase() === STATUS.duplicate.toLowerCase();
    if (isDuplicate && !duplicateOf) throw new IssueError('status "Duplicate" requires --duplicate-of <number>', 2);
    if (!isDuplicate && duplicateOf) throw new IssueError('--duplicate-of is only valid with status "Duplicate"', 2);
    if (sameStatus(issue, target) && !isDuplicate && stateMatches(issue, target)) {
      process.stdout.write(`issue #${issue.number}: unchanged (${issue.status.name})\n`);
      return;
    }
    const duplicateIssueId = isDuplicate ? fetchIssueId(repo, duplicateOf) : undefined;
    report(issue, applyStatus(issue, target, duplicateIssueId));
    return;
  }

  if (positional.length !== 1) throw new IssueError(`usage: issue.mjs ${command} <number>`, 2);
  if (duplicateOf) throw new IssueError('--duplicate-of is only valid with status "Duplicate"', 2);
  const number = parseNumber(positional[0], "issue number");
  const repo = resolveRepo(flags.repo);
  const { issue, statuses } = fetchIssue(repo, number);

  if (command === "start") {
    const target = findStatus(statuses, STATUS.inProgress);
    const labels = (issue.labels?.nodes ?? []).map((entry) => entry.name);
    runGh([
      "issue", "edit", String(number), "--repo", `${repo.owner}/${repo.name}`, "--add-assignee", "@me",
      ...(labels.includes("ready-for-agent") ? ["--remove-label", "ready-for-agent"] : []),
    ]);
    if (sameStatus(issue, target) && stateMatches(issue, target)) {
      process.stdout.write(`issue #${number}: already ${target.name}\n`);
      return;
    }
    report(issue, applyStatus(issue, target));
    return;
  }

  const target = findStatus(statuses, STATUS.done);
  if (sameStatus(issue, target) && stateMatches(issue, target)) {
    process.stdout.write(`issue #${number}: already ${target.name}\n`);
    return;
  }
  report(issue, applyStatus(issue, target));
}

try {
  main();
} catch (error) {
  process.stderr.write(`issue: ${error.message}\n`);
  process.exit(error instanceof IssueError ? error.exitCode : 1);
}
