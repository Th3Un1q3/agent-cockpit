---
name: conventional-commit
description: Shape commit content and Conventional Commit messages from a repository's commit-policy.jsonc, and initialize or verify the policy, checker, git hook, and just recipe. Use when staging or creating a commit, fixing a rejected commit message, or setting up commit message checks in a repository.
---

# Conventional commits

Use this skill whenever you are about to commit: it owns both what belongs in a
commit and how its message is shaped. Run scripts from this skill's own
directory (the directory containing this `SKILL.md`).

## Initialize or verify a repository

```sh
node <skill-dir>/scripts/init.mjs [--check] [--root <path>]
```

`init` creates missing `commit-policy.jsonc`, `scripts/commit-check.mjs`,
`.githooks/commit-msg`, and a `commit-check` recipe in an existing `justfile`
(without a justfile the hook calls the repo-local checker directly). It then
sets repo-local `core.hooksPath=.githooks`. Existing files are validated and
never overwritten: conflicting hooks, a different `core.hooksPath`, or an
existing `.git/hooks/commit-msg` report an action instead. `--check` is
read-only.

Completion: exits 0 with `conventional-commit init: ok` (or
`conventional-commit check: ok` with `--check`); otherwise resolve the printed
`action` lines before committing.

## Read the policy before committing

Every repository keeps its policy in root `commit-policy.jsonc`:

- `types` — allowed Conventional Commit types.
- `scopes` — optional scope; a non-empty list restricts scope values, while an
  empty list permits any scope. Scope is always optional.
- `failureMessage` — printed after a validation failure; it names this skill.

Read the file before writing the message. Use only configured types and scopes;
if the file is missing, run `init` or ask instead of guessing.

## Shape the commit content

- One logical change per commit. Do not mix unrelated features, fixes or
  refactors; keep tests and documentation with the change they describe.
- Stage only intended files deliberately; do not commit secrets, generated
  artifacts, temporary files or unrelated dirty work.
- Split work that needs a different type or scope into separate commits rather
  than hiding it under a vague message.

## Shape the message

Follow the Conventional Commits header:

```text
<type>(<scope>)!?: <description>
```

- Use a configured `type`; add an optional configured `scope` in parentheses.
- Write an imperative, concise description with no trailing period.
- Mark breaking changes with `!` before the colon and/or a footer
  `BREAKING CHANGE: <description>` (or `BREAKING-CHANGE: <description>`).
- Separate an optional body with a blank line and explain what changed and
  why, not a line-by-line restatement of the diff.
- Reference issues deliberately: include a GitHub closing keyword such as
  `Closes #<n>` in the body/footer **only when this commit completes the
  issue**. For partial or related work use `Refs #<n>` or omit the reference;
  never close an issue prematurely.
- Merge commits and Git-generated `Revert "..."` messages are exempt; use
  `revert: ...` for a normal revert. `fixup!` and `squash!` autosquash prefixes
  pass through for rebase workflows.

## Validate before committing

The installed hook runs the checker on every commit. To check manually:

```sh
just commit-check                 # validates HEAD
just commit-check <rev-range>     # validates a range
just commit-check --message-file <path>
node scripts/commit-check.mjs --message-file <path> --root <repo>
```

Completion: the check exits 0. On failure it names the offending commit or
message file, quotes the subject, lists the violations and expected format, and
prints `failureMessage`; revise the message (or split the commit if the content
does not fit one type/scope) and rerun until it passes.
