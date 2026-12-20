# Baseline pre-existing local edits

Use when adopting manage-skills in a repository whose installed skills were
already edited. Capture every pre-existing edit as registered patches once.

Prerequisites:

- Targets are lock-tracked installed skills; defaults to every installed skill;
  unknown or authored IDs reject.
- Selected target trees and the patch store may be dirty; the lock and
  out-of-scope managed paths must be clean.
- The CLI and network are available for pristine restore.
- The patch store and registry are valid with no orphan patch files; invalid
  state aborts with no writes.

```sh
node <skill-dir>/scripts/baseline.mjs [<skill>...] [--reason "..."] [--root <path>]
```

Run baseline before `sync` or `update` whenever installed skills may have
unregistered edits: `sync` fails closed on drift and `update` overwrites
unregistered committed edits. Re-running baseline is a no-op for unchanged
skills.

Baseline validates and diffs all selected targets before any write. Each skill
is diffed against pristine content at its locked commit plus already-registered
patches, so only residual changes are captured, at most one new numbered patch
per skill with the given reason (default `pre-existing local changes
(baseline)`). Unchanged skills are skipped; partial write failures roll back.
Authored skills, the lock, installed trees, and the catalogue are never
modified.

Completion: exit 0 with `baseline: N captured, M unchanged`; `verify` passes;
commit the edited installed trees (if they are not already committed), new
patch files, and the registry before running the sync or update workflows.
