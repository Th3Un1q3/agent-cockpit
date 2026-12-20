---
name: conventional-commit
description: Shape commit content and Conventional Commit messages from a repository's commit-policy.jsonc, and maintain the policy, checker, git hook, and just recipe. Use when staging or creating a commit, fixing a rejected commit message, or setting up commit message checks.
---

# Conventional commits

Use this skill for every commit: it owns what belongs in a commit, how its
message is shaped, and the validation path; setup is a conditional branch. Run
skill-shipped scripts from the target repository root, or pass `--root <path>`
from anywhere.

## Quick gate

Run the read-only setup check before the commit path:

```sh
node <skill-dir>/scripts/init.mjs --check
```

- Exit 0 with `conventional-commit check: ok`: setup is ready; continue.
- Exit 1 with `action` lines: read [`references/setup.md`](references/setup.md),
  resolve the reported actions, then continue.
- Exit 2: surface the printed usage, Git, or I/O error and stop until it is
  fixed.

## Read the policy before committing

Read root `commit-policy.jsonc` before writing the message. Use only its
configured `types` and `scopes`; scope is always optional, and an empty
`scopes` list permits any scope. If the policy is missing or invalid, follow
the quick gate into setup instead of guessing.

## Shape the commit content

Completion: the staged diff is one logical change, contains only intended
files, and mixed type/scope work is split into separate commits.

- Keep one logical change per commit, with tests and documentation alongside
  the change they describe.
- Stage only intended files deliberately.
- Split work that needs a different type or scope into separate commits rather
  than hiding it under a vague message.

## Shape the message

Completion: the message uses a configured type and permitted scope, has a
concise imperative description with no trailing period, marks breaking
changes, and closes an issue only when this commit completes it.

```text
<type>(<scope>)!?: <description>
```

- Use a configured `type`; add an optional, permitted `scope` in parentheses.
- Mark breaking changes with `!` before the colon and/or a footer
  `BREAKING CHANGE: <description>` (or `BREAKING-CHANGE: <description>`).
- Separate an optional body with a blank line; explain what changed and why,
  not a line-by-line restatement of the diff.
- Reference issues deliberately: include a GitHub closing keyword such as
  `Closes #<n>` only when this commit completes the issue. For partial or
  related work use `Refs #<n>` or omit the reference.
- Merge commits and Git-generated `Revert "..."` messages are exempt;
  `revert: ...` headers are exempt from type/scope validation even when
  `revert` is not in `types`. `fixup!` and `squash!` prefixes pass through for
  autosquash.
- The checker enforces header shape, configured type/scope, and
  breaking-footer syntax. Imperative description, trailing-period, issue-closing
  keyword, and content rules are authoring rules that a passing check does not
  prove.

## Validate before committing

Default: attempt the commit. The installed hook runs the checker on the pending
message and rejects invalid messages; no separate pre-check is required. On
rejection, revise the message and retry the commit.

Separate validation is available when you want to check a message before
attempting the commit or diagnose one afterward. Run from the repository root,
or use the skill-shipped checker with `--root <repo>` from anywhere:

```sh
# Pending message, when the justfile recipe is installed:
just commit-check --message-file <path>

# Skill-shipped checker, works without a justfile:
node <skill-dir>/scripts/commit-check.mjs --message-file <path> --root <repo>

# Committed history, when the justfile recipe is installed:
just commit-check                 # HEAD
just commit-check <rev-range>     # range

# Committed history without a justfile (works from anywhere):
node <skill-dir>/scripts/commit-check.mjs --root <repo>
node <skill-dir>/scripts/commit-check.mjs <rev-range> --root <repo>
```

Recovery:

- Hook rejection: the commit was not created; edit the message and retry.
- Committed `HEAD` failure: amend `HEAD` with the corrected message.
- Range failure naming older commits: reword those commits with interactive
  rebase rather than rerunning the check.

Exit codes: `0` valid; `1` message violations (prints the offending commit or
message file, subject, violations, expected format, and `failureMessage`);
`2` configuration, usage, Git, or I/O error (prints one error line; fix the
setup or invocation, not the message).

Completion: the commit attempt passes the hook, or manual validation exits 0;
any failed history check is resolved by editing, amending, or rewording.
