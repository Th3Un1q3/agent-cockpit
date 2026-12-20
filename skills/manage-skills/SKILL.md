---
name: manage-skills
description: Policy-gated lifecycle for third-party skills through the pinned `skills` CLI. Use when the user asks to initialize skills policy, find a skill or inspect a GitHub source, audit or install a skill, patch an installed skill, baseline pre-existing edits, sync or update installed skills, remove a skill, list or verify authored versus installed skills, or convert an installed skill into an authored one.
---

# Manage third-party skills

Third-party skills are installed, updated, patched, and removed by the `skills`
CLI together with the wrapper scripts beside this file. The CLI owns
installation and the lock file; this skill owns policy, auditing, and patches.
Route every CLI action through the wrapper scripts: they pin the CLI version,
scrub agent-detection variables, and enforce policy checks.

Run scripts from the target repository root, or pass `--root <path>` from
anywhere. Requirements: Node 22.20+ and Git.

## Policy gate

Root `skills-policy.jsonc` is the project override of the shipped default. If
it is missing, read [`references/init.md`](references/init.md) and run init
first. If it is present, go straight to the requested workflow and let the
scripts validate policy and registry.

## Ownership: derived, never registered

- **Installed** = entries in root `skills-lock.json`. The lock is authoritative
  for source, commit, skill path, and install mode; never hand-edit it.
- **Authored** = skills under `skills/`, `.opencode/skills/`, or
  `.claude/skills/`, plus folders in `.agents/skills/` absent from the lock. In
  the shared `.agents/skills/` directory, lock membership decides ownership:
  tracked is installed, untracked is authored.
- Installed skills live in `.agents/skills/<id>/`. Authored skills in a
  `skills/` library root need `"skills": ["./skills"]` in `opencode.jsonc` to be
  discoverable; the entry is harmless where no such root exists.
- Convert an installed skill into an authored one with ordinary Git/filesystem
  work: copy the tree into authored space, remove the installed copy, and
  commit; there is no promote command.
- Deleting `skills-lock.json` reclassifies every `.agents/skills/` folder as
  authored; treat lock loss as a deliberate ownership change.
- Two skills cannot share one folder in `.agents/skills/`; a same-ID authored
  folder there blocks installation by collision.

## Policy

Root `skills-policy.jsonc` objects merge over the shipped defaults, arrays
replace them, and unknown keys are fatal. Shipped defaults and key comments
live in the skill's `policy.default.jsonc`; read that file for configurable keys
and defaults.

## Shared rules

- Managed paths are `.agents/skills`, `skills-lock.json`, and the configured
  patch directory. Mutating workflows require them clean except for the
  branch-specific allowances in their references. On failure, clean-tree
  workflows restore tracked paths to `HEAD` and remove untracked files created
  inside managed paths; dirty-allowed workflows (`patch create`, `baseline`)
  describe their narrower rollback in their references.
- Each workflow reference owns its exact commands, prerequisites, ordering,
  failure recovery, completion criteria, and what to commit. Commit managed
  changes as the reference requires; `sync` and other mutating commands refuse
  dirty managed paths.

## Workflows

| Task | Reference |
| --- | --- |
| Initialize policy and patch registry | [`references/init.md`](references/init.md) |
| Find a skill: local, known source, or CLI search | [`references/find.md`](references/find.md) |
| Preview audit or list a source's skills | [`references/audit.md`](references/audit.md) |
| Install from a pinned GitHub source | [`references/install.md`](references/install.md) |
| Capture, list, or remove a patch | [`references/patch.md`](references/patch.md) |
| Baseline pre-existing local edits | [`references/baseline.md`](references/baseline.md) |
| Reconstruct installed skills and detect drift | [`references/sync.md`](references/sync.md) |
| Update installed skills from upstream | [`references/update.md`](references/update.md) |
| Remove an installed skill | [`references/remove.md`](references/remove.md) |
| List authored and installed skills | [`references/list.md`](references/list.md) |
| Verify the skills arrangement | [`references/verify.md`](references/verify.md) |
