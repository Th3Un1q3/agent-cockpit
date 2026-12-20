---
name: manage-skills
description: Manage third-party skills through their full lifecycle with the `skills` CLI (`npx skills`) — initialize project policy, find skills by searching the CLI catalogue or listing a known repository, audit a source before installing, install or update skills under that policy, capture local fixes as replayable patches, baseline pre-existing edits on already-installed skills, resync after updates, remove skills, and verify authored versus installed separation. Use when the user asks to find or search for a skill, install skills from a third-party Git repository, by name, or from search results, add a downloaded skill to OpenCode, vendor upstream skills into a project, patch an installed skill so a fix survives updates, baseline already-installed skills that were edited before manage-skills was installed, or update, restore, remove, or audit installed skills.
---

# Manage third-party skills

Third-party skills are installed, updated, patched, and removed by the
`skills` CLI together with the wrapper scripts shipped beside this file.
The CLI owns installation and the lock file; this skill owns policy,
auditing, and patches. Run every script from this skill's own directory
(the directory containing this `SKILL.md`):

```sh
node <skill-dir>/scripts/init.mjs
node <skill-dir>/scripts/find.mjs <query...> [--owner <owner>] [--json]
node <skill-dir>/scripts/install.mjs <owner/repo@<ref>> [--skill <name>...]
node <skill-dir>/scripts/audit.mjs <owner/repo> [--skill <name>...]
node <skill-dir>/scripts/update.mjs [<skill>...]
node <skill-dir>/scripts/sync.mjs [<skill>...]
node <skill-dir>/scripts/patch.mjs create <skill> --reason "..."
node <skill-dir>/scripts/patch.mjs list [<skill>]
node <skill-dir>/scripts/patch.mjs remove <skill> <file-or-index>
node <skill-dir>/scripts/baseline.mjs [<skill>...] [--reason "..."]
node <skill-dir>/scripts/remove.mjs <skill>
node <skill-dir>/scripts/list.mjs [--markdown] [--json]
node <skill-dir>/scripts/verify.mjs [--online] [--json]
```

Completion: the named script exits 0 and prints its result line
(`found …` candidates as `<owner/repo>@<skill>`, `installed …`,
`created …patch`, `synced …`, `verify: ok …`).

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

### Find a skill

Finding has three entry points, in this order. The first two need no
search at all; the third is the only search this skill uses.

1. **Already in this repository.** `list.mjs` shows authored and
   installed skills derived from the lock and the tree. If the skill (or
   its ID) is already there, stop: reinstalling the same ID from a
   different source collides, and an authored skill is edited, not
   installed over.
2. **A known third-party Git repository.** The user names the source
   (the wrapper accepts `owner/repo`, a `github.com` URL, or the SSH
   form). List what it ships by auditing without `--skill` — the wrapper
   lists the source through the CLI (`add <source> -l`) first, then
   audits every listed skill:

   ```sh
   node <skill-dir>/scripts/audit.mjs <owner/repo>[@<tag-or-commit>]
   ```

   Pick the slug(s) from that listing. Naming a source is not naming a
   skill: installing without `--skill` installs everything the source
   ships, so only do that when the whole repository is intended.
3. **Search by name or capability.** Search only through the pinned CLI
   — never through generic web/agent search. Web results go stale, may
   not be in the CLI catalogue, and name pages instead of installable
   `source@slug` pairs:

   ```sh
   node <skill-dir>/scripts/find.mjs <query...>
   node <skill-dir>/scripts/find.mjs code review --owner <owner>
   node <skill-dir>/scripts/find.mjs <query...> --json
   ```

   `find.mjs` calls `find <query> [--owner <owner>]` on the pinned CLI
   with agent variables scrubbed. A query is required (the CLI's
   no-query form is an interactive tip, useless to an agent);
   `--owner` restricts results to one GitHub owner. Results print as
   `<owner/repo>@<skill>` with install counts and the skills.sh URL.

Search is discovery only: it installs nothing, audits nothing, and pins
nothing. Its `@<skill>` is the skill's slug in that source, **not** a
ref — do not pass a find result verbatim to `install.mjs`, whose trailing
`@<ref>` means a tag or commit (see Install).

Completion: a candidate is named as a source-plus-slug pair — from
`find` output, from the source listing, or already present per `list`.
No candidate exits 1 (`no skills found …`); broaden the query or drop
`--owner` and retry rather than falling back to generic search.

### Audit before you install

`audit.mjs` fetches verdicts itself from the public skills.sh audit
endpoint (the wrapper does not trust the CLI's fail-open audit, which in
`--json` mode is reported only after files are written). Providers are
Gen Agent Trust Hub, Socket, and Snyk. A skill rejects when any provider
reports risk at or above `audit.maxSeverity`, a `warn`/`fail` status, or
positive alerts. Unknown verdicts follow `onUnknown`. Excluded skills
pass with the exclusion reported.

Without `--skill`, the command lists the source through the CLI first.
`install.mjs` runs this same gate internally before writing, so a
stand-alone audit is a preview (or the source listing above), never a
required step before installing.

Completion: every named skill shows `pass`, or the command exits 1 naming
the rejecting findings (the `details` URL per provider is
`https://skills.sh/<owner>/<repo>/<skill>/security/<provider>`).

### Install

Two entry points feed the same gate — a pinned GitHub source plus named
skill slug(s):

- **From a known third-party Git repository** (Find, path 2): the user
  already named the source. Install the chosen slug(s) directly —
  `install.mjs` runs the audit gate itself before writing anything, so
  a separate audit run is a preview, not a required step (the
  standalone `audit.mjs` earns its keep only for listing a source).
- **From search** (Find, path 3): translate the find result. The CLI
  prints its own hint (`npx skills add <owner/repo@skill>`); never run
  that verbatim inside an agent — it bypasses this wrapper's pin,
  allowlist, collision, and audit checks. Instead split the result,
  resolve a pin, and install through the wrapper:

  ```sh
  node <skill-dir>/scripts/find.mjs <query...>            # discovery only
  node <skill-dir>/scripts/install.mjs <owner/repo>@<tag-or-commit> --skill <skill>
  ```

  Find results carry no ref, so pinning needs one extra step: use the
  tag or commit the user names, or resolve the source's current
  tag/HEAD commit and confirm it with the user before installing. With
  `sources.requirePin` at its default the wrapper rejects an unpinned
  source rather than guessing. If discovery happened elsewhere (a
  skills.sh page, a web search the user ran), it only nominates a
  candidate: confirm it through the CLI — the source listing and the
  install-time existence check — before trusting it.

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
`skills-lock.json`, and any patches. There are no license-notice steps:
the lock is the provenance record.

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

### Baseline pre-existing patches

When the skill is adopted in a repository whose installed skills were already
edited, capture every pre-existing edit as a registered patch once:

```sh
node <skill-dir>/scripts/baseline.mjs [<skill>...] [--reason "..."]
```

Defaults to every lock-tracked installed skill; named IDs restrict the run and
unknown or authored IDs reject. Each skill is diffed against pristine content
at its locked commit plus already-registered patches, so only residual changes
are captured. At most one new numbered patch per skill is appended to the
registry with the given reason (default `pre-existing local changes
(baseline)`); unchanged skills are skipped and re-running is a no-op. Target
installed trees and the patch store may be dirty; the lock and out-of-scope
managed paths must be clean. All targets are validated and diffed before any
write: missing pins or folders, binary edits, and malformed, missing, orphan,
or inapplicable patch-store content abort with no writes, and partial write
failures roll back. Authored skills, the lock, installed trees, and the
catalogue are never modified.

Completion: `baseline: …` summary with `created …patch` and `unchanged …` lines,
exit 0, and `verify` passes afterwards.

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

Completion: folder, lock entry, and patches are gone; `verify` passes.

### List and verify

`list` derives authored and installed rows from the lock and the tree;
`--markdown` prints catalogue rows to paste by hand (the catalogue itself
is curated prose, never generated).

`verify` checks, all from derived sources: lock entries match the
installed tree; pins (lock commits) are present; duplicate authored IDs
fail; patch registry entries belong to installed skills, files match
registration exactly with no orphans, every patch is text and reverse-
applies cleanly; a catalogue file, when present, mentions every skill
ID; and a temporary authored-only tree offers exactly the authored IDs
through the pinned CLI. `--online` additionally re-checks current audit
verdicts against policy. Cross-root installed/authored collisions are
not verified — they are prevented at install time.

Completion: `verify: ok` with no errors.

## Gotchas

- A bare `skills add` inside an agent shell installs the whole source
  non-interactively. The wrapper always pins `-s`, `-a opencode`, `--copy`,
  and `-y`, and scrubs agent variables.
- `find` output ends with “Install with `npx skills add
  <owner/repo@skill>`”. That is the CLI talking to a human at a terminal;
  inside an agent it would skip the pin, allowlist, collision, and audit
  gates. Translate every find result into `install.mjs` (split
  source/slug, resolve a pin) instead — and never substitute generic
  web/agent search for `find` when looking for a skill.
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
- When adopting `manage-skills` in a repository with already-edited installed
  skills, run `baseline` before `sync` or `update`: `sync` fails closed on
  drift and `update` could conflict with unregistered local edits. Re-running
  `baseline` afterwards is a no-op.
