# Roadmap

The work that turns this repository into a published dev container template and a
skills library other projects can install. Written for the agent that picks this
up; every claim below was checked against `@devcontainers/cli` 0.92.0 and
`skills` 1.10.1.

## State

Verified locally, without Docker:

- `bash tests/run.sh` — 350 assertions across 11 files, all passing. This runs
  *inside the repository's own container* in normal use: the root is the
  scaffold, so the cockpit dogfoods exactly what it publishes.
- `bash tools/dist.test.sh` — 37 assertions: the full root inventory (shipped vs
  explicitly excluded with reasons), content/mode drift detection, and the
  payload's own suite run from a consumer-shaped tree.
- `bash tools/release-decision.test.sh` — 21 assertions: the autonomous
  release verdicts (release / resume / noop / refuse) over fixture repos.
- `.devcontainer/devcontainer.json` validates against the schema vendored in
  `tools/schemas/devContainer.base.schema.json` (draft 2019-09) via
  `just config-check`.
- `scripts/mcp-sync.mjs` is idempotent and preserves hand-written JSONC.
- `scripts/skills.mjs list` parses the real `npx skills add <path> -l` output
  (boxed TUI, wrapped descriptions, footer noise) and `add <name>` really
  installs into `.agents/skills` with `skills-lock.json`.
- `scripts/agents-block.mjs` rewrites the `AGENTS.md` block idempotently and
  keeps everything outside the markers.

Verified in CI on `master` (run 49128554608, 2026-12-13; both jobs green):

- `.github/workflows/verify.yml` — harness (`just dist-check`, `just
  config-check`, `bash tests/run.sh`, `bash tools/dist.test.sh`,
  `bash tools/release-decision.test.sh`) **and** the
  Docker template smoke test: `src/agentic/` copied to a clean workspace,
  `devcontainer up`, then `just doctor --check`, `just mcp-check`, `just test`
  inside. This proves a *local copy* of the payload works.
- There is still no Docker daemon and no `devcontainer` binary in this
  container, so `devcontainer templates metadata` / `publish` and
  `read-configuration` remain unverifiable here. `metadata` only accepts a
  published identifier (`ghcr.io/<owner>/<repo>/<id>`); local paths fail path
  validation.
- `.github/workflows/publish.yml` has still never run: it verifies the tag and
  publishes with `devcontainers/action@v1` on `v*`, and no `v*` tag exists.

Verified externally (2026-12-13) — the gaps that remain are distribution, not
machinery:

| Desired | Current | Issue |
| --- | --- | --- |
| Template installable by anybody | Published: v0.1.0 (manual dispatch) and v0.1.1 (autonomous bump) on GHCR, anonymously pullable | #5 |
| Published-OCI flow (`templates apply` from GHCR) proven | Clean-room apply + container-up from the published artifact proven (post-publish run; nightly guard) | #7 |
| Skills findable in a directory | `skills.sh/Th3Un1q3/agent-cockpit` → 404 (indexing pending #8); GitHub topics/homepage set (#3) | #8 |
| Skills installable | Works: `npx skills add Th3Un1q3/agent-cockpit@v0.1.1 -l` finds 1 skill (`manage-skills`); `just skills` lists it | — |
| Catalogue matches what consumers get | `catalog.md` lists ~44; consumers are offered only the authored skills (the rest are dogfooded installs in `.agents/skills/`) | #9 |
| Template metadata correct | `licenseURL` targeted the wrong branch and 404'd; fixed to the `master` LICENSE URL (#3, keeping `master`) | #3 |
| Reproducible consumer installs | Shipped `scripts/skills.mjs` defaults to the tagged source (`@v0.1.1`) and the pinned CLI (`1.10.1`, = manage-skills policy); env overrides retained | #6 |
| Per-project container isolation | Volume name embeds `${localWorkspaceFolderBasename}` (#4); same-basename folders still share one | #4 |
| Consumer upgrade path | Copied files are frozen at apply time; no story beyond feature upgrades | #11 |
| Project runtime choice | Node 26 harness only; no companion feature yet | #12 |

Epic tracking all of the above: #2. Decisions were recorded by grilling on
2026-12-13 (see each issue's "Decisions recorded" section): #3/#4/#9 are
`ready-for-agent`, #5 is `ready-for-human`, and the rest remain draft features
to be refined before labelling.

## Do not relitigate

These were decided deliberately; changing one is a new conversation.

1. One repository, `Th3Un1q3/agent-cockpit`, public, MIT.
2. The repository root is the scaffold; `src/agentic/` is a generated payload
   built by `just dist` from an explicit packing list, **committed** so the
   repository publishes as-is. The library stays at `skills/` and is therefore
   never packaged. Never hand-edit `src/`; `just dist-check` fails on drift.
3. Skills are offered, never pre-installed in the published template.
   Containers print the catalogue once per container and point at
   `just skills` afterwards. This repository itself is the dogfooding
   exception: it commits the third-party skills it uses under
   `.agents/skills/` with `skills-lock.json`, but the `dist` packing list
   excludes them, so consumers never receive them by applying the template.
4. Install is always `npx skills add <source> -s <name>` with the agent
   variables (`OPENCODE`, `AI_AGENT`, `CLAUDE*`, `GEMINI_CLI`, …) scrubbed.
   Bare `add` installs the whole library when it detects an agent session.
5. MCP servers: Context7 and DeepWiki (remote) and Browse (local stdio). Linear
   is out.
6. No pinned model in `opencode.jsonc`; OpenCode tracks latest unless
   `OPENCODE_VERSION` is set.
7. `AGENTS.md` ships with a static, idempotent, marker-delimited block. No
   dynamic generation.
8. No `knowledge/`, no `GLOSSARY.md`, no Linear MCP. The template is the
   harness, not a project.
9. `opencode.jsonc` registers `"skills": ["./skills"]` so this repository's
   authored library is discoverable here. Installed skills need no entry:
   `manage-skills` installs into `.agents/skills/`, which OpenCode scans by
   default. The entry ships to consumers and is harmless there: a source
   path that does not exist is ignored.
10. Third-party skill lifecycle is owned by the `manage-skills` skill
    (scripts inside the skill, no `just` wrappers). Ownership is derived —
    the lock file inventories installed skills, authored skills are scanned
    from the tree — with no general registry and no promotion workflow.
    The only hand-maintained registry is the patch registry; local fixes
    to installed skills are captured as reasoned, strictly replayed diffs
    and reapplied after updates. Installs and updates are gated by the
    wrapper against the root `skills-policy.jsonc` (audit threshold,
    unknown-verdict handling, exclusions, source allowlist, pin
    requirement, exact CLI version); the CLI's own fail-open audit is not
    the enforcement point. Finding skills goes through the pinned CLI
    (`find` search, or listing a named source), never generic web/agent
    search; search results are discovery only and are installed, pinned,
    through the wrapper (which audits internally, so a stand-alone audit
    is a preview or listing, not a required step). License notices are
    not maintained or verified by the skill — `skills-lock.json` is the
    provenance record.

Two decisions were flagged for review and settled by grilling on 2026-12-13:
the fixed OpenCode volume name implied by #3's "per-container" rule is
parameterised per project (#4, before first publish, because there is no
upgrade path), and the frozen-copy consequences of #2/#3 for existing
consumers get a read-only drift report (#11).

## Alternatives that were checked and rejected

Do not re-litigate these either; each was verified against `@devcontainers/cli`
0.92.0, the extension VSIX and the spec schemas.

| Mechanism | Verdict |
| --- | --- |
| `extends` / `include` in `devcontainer.json` | **Does not exist.** Absent from both schemas, and `unevaluatedProperties: false` rejects it; Codespaces docs say configs cannot be inherited. |
| `--config` / `--override-config` | Works, **CLI only**. No `dev.containers.*` setting persists it; `--override-config` replaces rather than merges. |
| Symlinked `.devcontainer/devcontainer.json` | **Works in CLI and VS Code** (file-level only; symlinked `.devcontainer.json` does not work in VS Code). A symlinked `.devcontainer` *directory* is unverified in VS Code. |
| `dev.containers.repositoryConfigurationPaths` | VS Code only, keyed off `git remote` (`<folder>/github.com/<owner>/<repo>/…`), unusable in Codespaces or CI. |
| Referencing the published template from the repo | Impossible: no property, and `templates apply` copies files. |
| `devcontainer.metadata` label | Cannot carry `image`, `features`, `build` or any file reference — only the tag set (`mounts`, `remoteEnv`, lifecycle commands, …). |
| Multiple configs via `.devcontainer/<folder>/` | VS Code shows a QuickPick; the **CLI needs `--config`**. |

A symlinked config would not be enough anyway: the cockpit's harness (`scripts/`,
`justfile`, `mcp/`, `opencode.jsonc`) has to live at the workspace root for
`doctor`, the MCP config and the session to resolve, so the root is the source
regardless and `dist` is what keeps the two views identical.

## Tasks

The work below is filed as draft issues under epic #2. Each issue is a feature
draft with provisional acceptance criteria and open questions; refine it and
re-label (`ready-for-agent` / `ready-for-human`) before implementing. Native
blocking edges encode the sequence.

### Phase 0 — decide before first publish (no upgrade path afterwards)

- **#3 Fix template metadata / default branch.** `licenseURL` targeted the
  wrong branch while the default branch is `master`. Decided: keep `master`
  (skills.sh indexing is telemetry-driven and branch-agnostic), fix the URLs,
  and audit every `main` reference — first Phase-0 change, URL-only
  (picker-copy polish rides with #5 if at all). Bundle
  GitHub topics/homepage/description in the same batch for human
  discoverability.
- **#4 Parameterise the per-project OpenCode volume.** Every consumer gets
  `agent-cockpit-opencode-data`; two projects on one host would share sessions
  and credentials. Decided: `${localWorkspaceFolderBasename}` substitution
  (`agent-cockpit-${localWorkspaceFolderBasename}-opencode-data`, proven in CLI
  0.92.0/VS Code), landing before v0.1.0 freezes the name into consumers.
  Same-basename collisions and invalid-character folder names are documented
  where consumers see them before first start; this repo's own volume rename
  is accepted.

### Phase 1 — first publish and proof

- **#5 Publish v0.1.0 to GHCR and prove the OCI flow** (blocked by #3, #4).
  `just dist-check` first; paths are lowercase
  (`ghcr.io/th3un1q3/agent-cockpit/agentic`); the package must be public.
  Keep `version` in `template/devcontainer-template.json` (= `0.1.0`) in step
  with the tag; `just dist` copies it into the payload. Acceptance, from a
  clean directory and via the OCI identifier (not a local copy):

  ```sh
  devcontainer templates apply -t ghcr.io/th3un1q3/agent-cockpit/agentic -w /tmp/consumer
  cd /tmp/consumer && devcontainer up --workspace-folder .
  devcontainer exec --workspace-folder . just doctor --check
  devcontainer exec --workspace-folder . just mcp-check
  devcontainer exec --workspace-folder . just test
  ```

  Record the applied command in the release notes and update README Status.
  Tags are immutable: a failed publish fixes forward with a patch bump, never
  a moved tag. The tag/release mechanics are now autonomous per #18
  (`.github/workflows/release.yml`: version change on `master` or manual
  dispatch — dry-run first — tags, publishes and releases in one run; the
  `v*` tag path in `publish.yml` remains as the manual fallback). #5 now
  reduces to running that first dispatch and the clean-room acceptance above.
- **#7 Post-publish acceptance CI.** Report-only for v1: `.github/workflows/
  post-publish.yml` (manual dispatch + nightly) applies the latest GHCR
  release into a clean workspace and boots it (`devcontainer up`, then
  `just doctor --check`, `just mcp-check`, `just test` inside) — carrying
  #5's remaining acceptance item. `verify.yml` already runs
  `just dist-check`, `just config-check` (ajv 2019-09 against
  `tools/schemas/`), `bash tests/run.sh`, `bash tools/dist.test.sh` and the
  local-copy smoke test on every push/PR — proven green, see State. Note there is no
  published schema for `devcontainer-template.json` (`devcontainers/spec/
  schemas` holds only `devContainer.base`, `devContainer`,
  `devContainerFeature`), so `templates publish` remains the real validator;
  the smoke tests catch an unusable template, the OCI job catches an
  unpublishable one.

### Phase 2 — the skills directory

- **#6 Pin consumer versions.** `scripts/skills.mjs` defaults to the tagged
  skills source (`Th3Un1q3/agent-cockpit@<template-version>`) and the exact
  CLI version `manage-skills` pins (`1.10.1`); env overrides still win for
  maintainers. The release bump commit moves template version, the
  `DEFAULT_SOURCE` pin, the README pinned example and the `skills.test.sh`
  literal together; `tools/dist.test.sh` asserts source-pin == template
  version and CLI pin == policy default, so a missed spot fails CI.
- **#8 List on skills.sh + repo discoverability** (blocked by #6). Indexing is
  telemetry-triggered only (no submission, `-l` doesn't count, branch name
  irrelevant): maintainer runs one real interactive install of the pinned ref
  after #6, listing verified after the lag; escalation is a comment on
  `vercel-labs/skills` with the exact command if still missing after a few
  days. No `skills.sh.json` for v1. Topics/homepage/description are under #3.
- **#9 Honest catalogue.** Split `catalog.md` into "offered to consumers"
  (exactly what `just skills` lists; headline count = offered count) vs
  "installed in this repo only" (the ~42 dogfooded third-party skills).
  Markdown only for v1 — curated prose, never generated, per `manage-skills`;
  a hosted page is revisited only once the offered library outgrows a screen.
  No promotion workflow: third-party skills become offerable only via
  deliberate, provenance-recorded copies (see #10).
- **#10 Authored library: remove the placeholder, grow by nomination.** The
  placeholder sample skill is **deleted** — skill dir, catalogue row, this
  file's mention, test fixture retargeted to `manage-skills`, payload
  regenerated — before #8's install.
  `manage-skills` is unchanged (its per-repo `init` prerequisite gets
  documented), so the library launches thin with that one skill.
  Replacement skills are maintainer-nominated (open on #10; audit →
  nominate → write). Forks record their upstream commit so they can be
  rebased, and `catalog.md` updates in the same commit:

  ```markdown
  ---
  name: <name>
  description: <one sentence, no colon unless quoted>
  metadata:
    forked-from: <owner>/<repo>@<commit>
  ---
  ```

  A skill without `name` and `description` is skipped by the CLI.

### Phase 3 — consumer lifecycle (designs to refine)

- **#11 Consumer upgrade story.** Copied files are frozen at birth and
  `templates apply` overwrites `devcontainer.json` silently; only
  `devcontainer upgrade` + lockfile move features. Decided v1: a read-only,
  non-failing drift notice in `just doctor` comparing maintainer-owned files
  (`scripts/`, `.devcontainer/`, `tests/`, `mcp/servers.json`, the `AGENTS.md`
  managed block, `justfile` harness recipes) against the latest release tag
  when online; everything else consumer-owned by default. Any rewriting
  command is a later, separate decision.
- **#12 Optional: runtime choice.** `devcontainer-template.json` has no
  `options` because template options are plain string substitution:
  `${templateOption:runtime}` can feed a feature *option*, but it cannot
  select a different feature. A runtime choice therefore needs a companion
  feature (published from its own repository, as the spec recommends) that
  takes `runtime` as an option and installs the matching toolchain. Only then
  add `runtime` to the template. Do not fake it with an unused placeholder:
  the CLI skips a boolean default of `false`, leaving the placeholder
  unsubstituted.

## Constraints worth keeping in view

| Fact | Consequence |
| --- | --- |
| `templates apply` overwrites `.devcontainer/devcontainer.json` silently | never re-apply into a working repo; corrections are the repo's job |
| No template upgrade path exists | copied files are frozen at birth |
| `devcontainer upgrade` + lockfile cover **features only** | pin features; that is the only thing that moves |
| A feature cannot write the workspace | repo files always come from the template |
| Features may declare `onCreate`, `updateContent`, `postCreate`, `postStart`, `postAttach` | a companion feature can still install into `$HOME` and add lifecycle commands |
| Template `README.md`/`NOTES.md` are not extracted | document in the repo, not in the template root |
| `devcontainer.json` has no `extends`/`include` (absent from both spec schemas) | a local definition cannot be referenced; `just dist` assembles the payload instead |
| `add --dry-run` installs anyway | never use it as a preview |
| `add` without `-s` installs everything in an agent shell | always pass `-s`, always scrub the agent variables |
| `~/.local/share/opencode/opencode.db` holds sessions **and** credentials | the volume is per-container; never share it |
