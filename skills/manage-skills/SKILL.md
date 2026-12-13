---
name: manage-skills
description: Manage third-party skills through their full lifecycle with the `skills` CLI (`npx skills`) — initialize project policy, audit a source before installing, install or update skills under that policy, capture local fixes as replayable patches, resync after updates, remove skills, and verify authored versus installed separation. Use when the user asks to install skills from a repository or by name, add a downloaded skill to OpenCode, vendor upstream skills into a project, patch an installed skill so a fix survives updates, or update, restore, remove, or audit installed skills.
---

# Manage third-party skills

Third-party skills are installed, updated, patched, and removed by the
`skills` CLI together with the wrapper scripts shipped beside this file.
The CLI owns installation and the lock file; this skill owns policy,
auditing, and patches. Run every script from this skill's own directory
(the directory containing this `SKILL.md`):

```sh
node <skill-dir>/scripts/init.mjs
node <skill-dir>/scripts/install.mjs <owner/repo@<ref>> [--skill <name>...]
node <skill-dir>/scripts/audit.mjs <owner/repo> [--skill <name>...]
node <skill-dir>/scripts/update.mjs [<skill>...]
node <skill-dir>/scripts/sync.mjs [<skill>...]
node <skill-dir>/scripts/patch.mjs create <skill> --reason "..."
node <skill-dir>/scripts/patch.mjs list [<skill>]
node <skill-dir>/scripts/patch.mjs remove <skill> <file-or-index>
node <skill-dir>/scripts/remove.mjs <skill>
node <skill-dir>/scripts/list.mjs [--markdown] [--json]
node <skill-dir>/scripts/verify.mjs [--online] [--json]
```

Completion: the named script exits 0 and prints its result line
(`installed …`, `created …patch`, `synced …`, `verify: ok …`).

Requirements: Node 22.20+ and Git. The CLI is always invoked pinned to the
exact version in policy (default `skills@1.10.1`) with agent-detection
variables scrubbed — a bare invocation inside an agent shell installs
everything non-interactively.

## Ownership: derived, never registered

There is no skills registry to maintain.

- **Installed** = entries in `skills-lock.json`. The lock is authoritative
  for source, commit, and upstream path; never hand-edit it.
- **Authored** = skills found under `skills/`, `.opencode/skills/`, or
  `.claude/skills/`, **plus** folders in `.agents/skills/` that are absent
  from the lock. In the shared `.agents/skills/` directory, lock membership
  alone decides ownership: tracked is installed, untracked is authored.
- The CLI's catalogue uses the same rule: when another project installs
  skills from this repository, tracked installed skills are skipped and
  untracked authored ones are offered. Keep it that way.
- Installed skills live in `.agents/skills/<id>/`, which OpenCode scans by
  default. Authored skills in a `skills/` library root need an explicit
  `"skills": ["./skills"]` entry in `opencode.jsonc` to be discoverable in
  that repository; the entry is harmless where no such root exists.
- Convert an installed skill into an owned one by ordinary filesystem/Git
  work (copy the tree into authored space, then remove the installed copy).
  There is deliberately no promote command.

## Policy

`init` scaffolds project configuration once: it writes the root
`skills-policy.jsonc` from the shipped default and creates an empty patch
registry, never overwriting existing files. Edit the root file to change
behavior — objects merge over the defaults, arrays replace, unknown keys
are fatal.

| Key | Default | Meaning |
| --- | --- | --- |
| `patchDir` | `.skills/patches` | Where patches and their registry live. |
| `audit.maxSeverity` | `medium` | Findings at or above this risk reject. |
| `audit.onUnknown` | `reject` | What an unobtainable verdict does. |
| `audit.exclude` | `[]` | `owner/repo` or `owner/repo@skill` exceptions. |
| `sources.allow` | `[]` | Empty allows any GitHub source. |
| `sources.requirePin` | `true` | Installs must name a tag or commit. |
| `cli.version` | `1.10.1` | Exact CLI version invoked via `npx -y`. |

## Workflows

### Init

Run `init.mjs` once per repository (or whenever the policy file is
deleted). Completion: `skills-policy.jsonc` exists at the project root and
the patch registry exists, both valid.

### Audit before you install

`audit.mjs` fetches verdicts itself from the public skills.sh audit
endpoint (the wrapper does not trust the CLI's fail-open audit, which in
`--json` mode is reported only after files are written). Providers are
Gen Agent Trust Hub, Socket, and Snyk. A skill rejects when any provider
reports risk at or above `audit.maxSeverity`, a `warn`/`fail` status, or
positive alerts. Unknown verdicts follow `onUnknown`. Excluded skills
pass with the exclusion reported.

Without `--skill`, the command lists the source through the CLI first.

Completion: every named skill shows `pass`, or the command exits 1 naming
the rejecting findings (the `details` URL per provider is
`https://skills.sh/<owner>/<repo>/<skill>/security/<provider>`).

### Install

```sh
node <skill-dir>/scripts/install.mjs <owner/repo>[@<tag-or-commit>] [--skill <name>...]
```

Version one supports GitHub project sources only. Before the CLI writes
anything the wrapper checks, in order: the pin requirement, the source
allowlist, skill existence in the listed source, collisions (against
authored skills, different-source lock entries, and built-in IDs), and the
audit gate. Reinstalling the same ID from the same source is allowed and
replays its patches.

Completion: the lock gained the entries, each `.agents/skills/<id>/SKILL.md`
exists, and `list` shows the skills as installed. Commit `.agents/skills/`,
`skills-lock.json`, any patches, and the license notice (see Licenses).

### Patch an installed skill

Edit the installed skill in place, then capture the edit:

```sh
node <skill-dir>/scripts/patch.mjs create <skill> --reason "one-line justification"
```

Capture diffs against pristine content plus already-registered patches, so
each patch is incremental. Empty and binary diffs reject. `patch list`
prints registered patches with reasons; `patch remove <skill> <n>` reverse-
applies and deletes one patch — remove patches in an order whose contexts
still apply (later patches may depend on earlier context).

Completion: the new `.patch` file and registry entry exist, `sync` passes,
and the reason says why the change exists.

### Sync and update

`sync.mjs` reconstructs each skill as pristine-plus-patches: every patch
must reverse-check, the reversed tree must exactly equal the pristine lock
content restored through the CLI, then all patches are reapplied. Drift —
including committed edits outside patch hunks — fails closed; capture the
edit as a patch or restore the committed tree. Capturing pristine content
fetches the locked commit, so sync needs the CLI (and network) available.

`update.mjs` audits targeted skills first and aborts before the CLI runs
on any rejection, then updates through the CLI and replays patches
strictly (`git apply`, exact context — no fuzz, no three-way merge). A
conflicting patch stops the operation, names the patch and hunks, and
rolls managed paths back to `HEAD`.

Mutating commands refuse dirty managed paths (installed tree, lock file,
patch store) except patch creation, where the target skill is dirty by
definition. On failure they restore `HEAD` state and remove anything newly
created.

Completion: upstream changes and local patches are both present, the lock
commit moved, and `sync` passes afterwards.

### Remove

`remove.mjs <skill>` removes a lock-tracked skill through the CLI and
deletes its patch directory and registry entries. Authored skills are
refused (remove them with Git). If a skill was manually removed from the
lock leaving patches behind, `remove` cleans up the orphan patches.

Completion: folder, lock entry, and patches are gone; `verify` passes
after any license-notice cleanup it reports.

### List and verify

`list` derives authored and installed rows from the lock and the tree;
`--markdown` prints catalogue rows to paste by hand (the catalogue itself
is curated prose, never generated).

`verify` checks, all from derived sources: lock entries match the
installed tree; pins (lock commits) are present; duplicate authored IDs
fail; patch registry entries belong to installed skills, files match
registration exactly with no orphans, every patch is text and reverse-
applies cleanly; license notices cover exactly the lock's sources; a
catalogue file, when present, mentions every skill ID; and a temporary
authored-only tree offers exactly the authored IDs through the pinned
CLI. `--online` additionally re-checks current audit verdicts against
policy. Cross-root installed/authored collisions are not verified — they
are prevented at install time.

Completion: `verify: ok` with no errors.

## Licenses

When a source is first installed, add its license text under the project
`licenses/` directory (named `<owner>-<repo>.txt`) and list the source in
the root `THIRD-PARTY.md`. Never place license files inside installed
skill folders — the CLI hash covers folder contents, so anything added
there reads as local modification forever.

## Gotchas

- A bare `skills add` inside an agent shell installs the whole source
  non-interactively. The wrapper always pins `-s`, `-a opencode`, `--copy`,
  and `-y`, and scrubs agent variables.
- The pinned CLI version has sharp edges the wrapper exists to absorb:
  no `--exclude` on `add`, `--json` cannot combine with `--list`, audit is
  advisory and post-install in JSON mode, and `update -y` installs flagged
  updates with a warning instead of prompting. Do not “fix” these by
  calling the CLI directly.
- Audit verdicts are per source-and-slug at query time; they cannot be
  fetched for a pinned commit. `requirePin` makes installs reproducible,
  but the audit describes the upstream skill, not provably the exact bytes
  at that commit.
- Patch state is never stored. Patched skills always differ from the
  lock's content hash; that is expected. Whether a patch is applied is
  answered by reverse-apply checks, not hashes.
- The lock is the ownership boundary in the shared directory. Deleting
  the lock reclassifies every `.agents/skills/` folder as authored — that
  is the convention, so treat lock loss as a deliberate ownership change.
- Two skills cannot share one folder in `.agents/skills/`; a same-ID
  authored folder there blocks installation by collision, which is the
  intended protection.
- `sync` and `update` replay patches in registry order and refuse on the
  first mismatch. Rework the named patch (edit it or recapture after
  resetting the skill), then rerun — do not hand-merge patched trees.
