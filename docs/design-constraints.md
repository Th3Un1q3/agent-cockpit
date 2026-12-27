# Design decisions and constraints

Durable design decisions, rejected alternatives, and constraints that shape this
repository. Open work and priority live in GitHub Issues; this file is not a
task list. The rejected alternatives and constraints were verified against
`@devcontainers/cli` 0.92.0, the extension VSIX, the spec schemas, and
`skills` 1.10.1. Dated architecture decisions live in `docs/adr/`.

## Do not relitigate

These were decided deliberately; changing one is a new conversation.

1. One repository, `Th3Un1q3/agent-cockpit`, public, MIT.
2. The repository root is the scaffold; `src/agentic/` is a generated payload
   built by `just dist` from an explicit inventory, **committed** so the
   repository publishes as-is. The library stays at `skills/` and is therefore
   never packaged. Never hand-edit `src/`; `just dist-check` fails on drift.
3. Skills are offered, never pre-installed in the published template.
   Containers print the catalogue once per container and point at
   `just skills` afterwards. This repository itself is the dogfooding
   exception: it commits the third-party skills it uses under
   `.agents/skills/` with `skills-lock.json`, but the `dist` inventory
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
8. No `knowledge/`, no shipped `GLOSSARY.md`, no Linear MCP. The template is
   the harness, not a project. This repository itself may carry a root
   `GLOSSARY.md` for its authored skills' domain language (e.g. `writing`),
   explicitly excluded from the payload in `tools/dist.mjs`; consuming
   projects create their own lazily.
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

Two related decisions were settled by grilling on 2026-12-13: the fixed
OpenCode volume name implied by #3's "per-container" rule is parameterised per
project (#4, before first publish, because there is no upgrade path), and the
frozen-copy consequences of #2/#3 for existing consumers get a read-only drift
report (#11).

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
