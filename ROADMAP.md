# Roadmap

The work that turns this repository into a published dev container template and a
skills library other projects can install. Written for the agent that picks this
up; every claim below was checked against `@devcontainers/cli` 0.92.0 and
`skills` 1.10.1.

## State

Verified locally, without Docker:

- `bash tests/run.sh` — 242 assertions across 8 files, all passing. This runs
  *inside the repository's own container* in normal use: the root is the
  scaffold, so the cockpit dogfoods exactly what it publishes.
- `bash tools/dist.test.sh` — 20 assertions: the packing list, drift detection,
  and the payload's own suite run from a consumer-shaped tree.
- `.devcontainer/devcontainer.json` validates against the schema vendored in
  `tools/schemas/devContainer.base.schema.json` (draft 2019-09) via
  `just config-check`.
- `scripts/mcp-sync.mjs` is idempotent and preserves hand-written JSONC.
- `scripts/skills.mjs list` parses the real `npx skills add <path> -l` output
  (boxed TUI, wrapped descriptions, footer noise) and `add <name>` really
  installs into `.agents/skills` with `skills-lock.json`.
- `scripts/agents-block.mjs` rewrites the `AGENTS.md` block idempotently and
  keeps everything outside the markers.

Not verifiable here — there is no Docker daemon and no `devcontainer` binary in
the container:

- `devcontainer up` on the template.
- `devcontainer templates metadata` / `publish`. `metadata` only accepts a
  published identifier (`ghcr.io/<owner>/<repo>/<id>`), and local paths fail
  path validation.
- `devcontainer read-configuration` exits 1 without Docker.
- Both workflows. `.github/workflows/verify.yml` runs the harness, `just
  dist-check`, `just config-check` and the Docker template smoke test on every
  branch and pull request; `.github/workflows/publish.yml` verifies the tag and
  publishes with `devcontainers/action@v1` on `v*`. The first real run is their
  proof.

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
5. MCP servers: Context7 and DeepWiki. Linear is out.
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

### 1. Publish the template

```sh
just dist-check                        # fail fast if the payload is stale
devcontainer templates publish -r ghcr.io -n th3un1q3/agent-cockpit ./src
```

- Paths are lowercase: `ghcr.io/th3un1q3/agent-cockpit/agentic`.
- The package must be public, or consumers need a registry token.
- Keep `version` in `template/devcontainer-template.json` in step with the
  released tag; `just dist` copies it into the payload.

Acceptance:

```sh
devcontainer templates apply -t ghcr.io/th3un1q3/agent-cockpit/agentic -w /tmp/consumer
cd /tmp/consumer && devcontainer up --workspace-folder .
devcontainer exec --workspace-folder . just doctor --check
devcontainer exec --workspace-folder . just mcp-check
devcontainer exec --workspace-folder . just test
```

### 2. CI: verify on every change, publish on tag

In place: `.github/workflows/verify.yml` and `.github/workflows/publish.yml`.
The first run on a real branch is the proof; nothing below has run in this
container, which has no Docker daemon.

- **Verify** (`push` to any branch, `pull_request`): `just dist-check`,
  `just config-check` (ajv 2019-09 against the schema vendored in
  `tools/schemas/`), `bash tests/run.sh`, `bash tools/dist.test.sh`, then a
  template smoke test — `just dist`, copy `src/agentic` to a temp directory,
  `devcontainer up`, then run `just doctor --check`, `just mcp-check` and
  `just test` inside the container.
- **Publish** (`v*` tag): check that the tag matches the template `version`,
  re-run the harness, then `devcontainers/action@v1` with `publish-templates:
  true`, `oci-registry-for-templates: ghcr.io` and
  `templates-namespace: th3un1q3/agent-cockpit` (the action does not lowercase
  the owner, and OCI references are lowercase).

There is no published JSON schema for `devcontainer-template.json`
(`devcontainers/spec/schemas` holds only `devContainer.base`, `devContainer` and
`devContainerFeature`), so `templates publish` is the real validator. The smoke
test is what catches an unusable template.

### 3. First release

Tag `v0.1.0`, keep the template `version` at `0.1.0`, and record the applied
command in the release notes. After the first publish, re-run the acceptance
commands from task 1 from a clean directory.

### 4. Grow the library

`skills/environment-check` is a working sample. Replace it with the skills that
are actually yours, and record the upstream commit in any fork so it can be
rebased:

```markdown
---
name: <name>
description: <one sentence, no colon unless quoted>
metadata:
  forked-from: <owner>/<repo>@<commit>
---
```

Update `catalog.md` in the same commit. A skill without `name` and `description`
is skipped by the CLI.

### 5. Optional: a runtime option

`devcontainer-template.json` has no `options` because template options are plain
string substitution: `${templateOption:runtime}` can feed a feature *option*, but
it cannot select a different feature. A runtime choice therefore needs a
companion feature (published from its own repository, as the spec recommends)
that takes `runtime` as an option and installs the matching toolchain. Only then
add `runtime` to the template. Do not fake it with an unused placeholder: the CLI
skips a boolean default of `false`, leaving the placeholder unsubstituted.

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
