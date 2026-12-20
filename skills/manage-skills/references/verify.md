# Verify the skills arrangement

Use to check the derived skills state and patch consistency.

```sh
node <skill-dir>/scripts/verify.mjs [--online] [--json] [--root <path>]
```

Verify checks, all from derived sources:

- Node 22.20+ and Git are available.
- Every lock entry has an installed folder in `.agents/skills` and a non-empty
  commit pin.
- Duplicate authored IDs fail.
- Patch registry entries belong to installed skills; registered patch files
  exist, are text diffs, and have no orphan files; for skills with patches,
  the patches reverse-apply cleanly.
- When root `catalog.md` exists, every derived skill ID appears in backticks.
- A temporary authored-only tree offers exactly the authored IDs through the
  pinned CLI.
- With `--online`, current audit verdicts for installed skills pass policy.

Verify does not compare unpatched installed file content with lock hashes or
pristine content. Unregistered drift is caught by `sync` and patch
reverse-apply checks, not by `verify`.

Completion: exit 0 with `verify: ok (N authored, M installed, P patches)` (or
JSON with `"ok": true`) and no errors; exit 1 prints `verify: FAIL` and the
error list.
