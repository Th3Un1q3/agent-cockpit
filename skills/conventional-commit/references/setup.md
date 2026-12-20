# Conventional commit setup

Read this reference when the quick gate exits 1 with `action` lines, or when
the user explicitly asks to initialize or verify commit-message checks.

## Initialize or verify

```sh
node <skill-dir>/scripts/init.mjs [--root <path>]
```

Add `--check` for a read-only status check; it never writes. Without
`--check`, init creates missing files and configures missing wiring, while
validating existing files and never overwriting them.

Init manages:

- `commit-policy.jsonc` — copied from the skill's `policy.default.jsonc` when
  missing; an existing policy is validated, never overwritten. Edit the root
  policy to change allowed types, scopes, or `failureMessage`.
- `scripts/commit-check.mjs` and `scripts/jsonc.mjs` — copied when missing;
  existing copies are checked for syntax and exact parity, and differences are
  reported as actions.
- `.githooks/commit-msg` — created executable when missing (delegates to the
  `just commit-check` recipe when a `justfile` exists, otherwise directly to
  `scripts/commit-check.mjs`); existing hooks are never overwritten.
- `justfile` — when a `justfile` exists, missing `set positional-arguments`
  and the `commit-check` recipe are appended.
- `core.hooksPath=.githooks` — set repo-locally when unset and unobstructed.

## Resolve action lines

Init prints one line per checked item (`ok`, `fixed`, or `action`) and exits 1
while any action remains.

- Safe to complete directly: rerun init without `--check` to create missing
  files and append missing justfile entries; run the printed
  `chmod +x .githooks/commit-msg` when the hook exists but is not executable;
  resolve a reported policy validation error and rerun.
- Ask the user before changing existing configuration: a checker or hook that
  differs from the shipped version, a `core.hooksPath` already set or inherited
  from global/system config, or an existing `.git/hooks/commit-msg`. These
  need a deliberate merge, not an overwrite. A valid existing policy that was
  edited is `ok`; init never overwrites it.

## Exit codes and completion

- `0` — all checks are `ok` (prints `conventional-commit init: ok` or
  `conventional-commit check: ok`).
- `1` — setup actions remain (prints the `action` lines and an action count),
  including missing or invalid policy, checker, hook, recipe, or hooks path.
- `2` — usage, Git, or I/O error; fix the printed error before retrying.

Completion: `node <skill-dir>/scripts/init.mjs --check` exits 0, after which
return to the commit path in the main skill.
