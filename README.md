# agent-cockpit

A dev container for agent-driven work — published as a dev container template —
plus the skill library that environment offers.

This repository **runs in the container it publishes**: the root is the scaffold,
so the configuration used here is the configuration a project receives. There is
no second copy to drift.

- **Repository root** — the scaffold: `.devcontainer/`, `scripts/`, `mcp/`,
  `opencode.jsonc`, `AGENTS.md`, `justfile`, `tests/`.
- **`skills/`** — the skill library, installable with `npx skills add Th3Un1q3/agent-cockpit@v0.1.1 -s <name>`.
  The offered skills are listed in [`catalog.md`](catalog.md).
  `manage-skills` scaffolds per-repo policy via its own `init` — run it once
  per repo after installing the skill.
  Local skills sit directly under it. Third-party skills this repository uses
  are installed into `.agents/skills/` by `manage-skills` under the policy in
  `skills-policy.jsonc`, with provenance in `skills-lock.json`. The
  `skills` entry in `opencode.jsonc` makes OpenCode index the authored
  library; installed skills need no entry.
- **`src/agentic/`** — the publishable payload, **generated** by `just dist`
  from an explicit packing list in `tools/dist.mjs`. Committed, so the
  repository is publishable as-is and the artifact is visible in review;
  `just dist-check` fails when it drifts. Never hand-edit it.
- **`tools/`** — maintainer only: the payload build, schemas, dev recipes, and
  release decision. Never shipped; maintainer-tool tests live under `tests/`
  and are excluded from the payload too.
- **`.github/workflows/`** — maintainer only: verify on every change, publish
  on tag. Never shipped.

## Why the payload is generated

`devcontainer.json` has no inheritance field — the spec's schemas (`devContainer.base`,
`devContainer`) contain no `extends`, `include` or `inherit` — so a repository
cannot point at another config file. A template also packages every file in its
folder, so publishing from the root would ship `skills/` into every consumer.

Both constraints are satisfied by one move: the root is the source, and `dist`
copies the consumer-relevant files into `src/agentic/`. The packing list is the
only thing that decides what ships, and `just dist-check` fails when the payload
drifts.

## What a project receives

- `.devcontainer/` — Ubuntu noble base, the `git`, `github-cli`, `node` and
  `just` features pinned in `devcontainer-lock.json`, per-project volumes for
  OpenCode state and Browse pairing data (named after the workspace folder
  basename, so two projects with the same basename share them — and folder
  names that are not valid volume names, e.g. containing spaces or `@`, fail),
  the browse relay port `19988` forwarded to the host, `just setup` as the
  post-create command and a post-start doctor.
- `scripts/` — `provision` (the explicit software list and shared setup/repair
  helpers behind `just setup`), `doctor` (verify, repair and guide; fixes
  missing software through the shared provisioning step, and `just doctor
  --online` also reports upstream template drift), `mcp-sync` and `mcp-check`
  (one source of truth for MCP servers), `skills` (offer the library),
  `worktree-prune`.
- `mcp/servers.json` — Context7 and DeepWiki (remote) and Browse (local
  stdio). Linear is deliberately absent.
- **Browse** — `just setup` installs the
  [Browse](https://opencode.ai/product/browse) CLI (and doctor repairs it if
  missing), which gives OpenCode tools for your real browser. Add the Chrome
  extension, run `browse pair` in the container, and enter the code under
  **Extensions → browse → Options → advanced** with relay address
  `localhost:19988`; the relay runs inside the container on `127.0.0.1:19988`
  and the template forwards it. Pairings survive container rebuilds because
  the browser tokens live in the per-project `~/.local/share/browse` volume.
- `opencode.jsonc` — generated MCP section; the rest is yours to edit.
- `AGENTS.md` — the managed block holds the dev-container world model and this
  repository's agent rules: use `just` for tasks, write temporary files under
  `.tmp/`, install skills per repository, and pair Browse. `just setup` and
  `just doctor` rewrite the block; text below it is yours.
- `justfile`, `tests/`, `.env.example`, `.gitignore`.

## Using it

```sh
# new project
devcontainer templates apply -t ghcr.io/th3un1q3/agent-cockpit/agentic -w path/to/repo

# skills, from anywhere — name exactly one; a bare `add` inside an agent
# shell installs the whole library non-interactively
npx skills add Th3Un1q3/agent-cockpit@v0.1.1 -s <name>

# skills, inside a cockpit container
just skills                 # what is offered
just skills add <name>      # install exactly one
```

## Working on it

```sh
just test              # the harness and maintainer tool tests on Node 26
just test-coverage     # run tests with the coverage gate
just config-check      # devcontainer.json against the vendored spec schema
just dist              # rebuild src/agentic
just dist-check        # fail if it is stale
```

CI runs all of the above on every branch and pull request, and adds a real
`devcontainer up` smoke test (`.github/workflows/verify.yml`). Bumping the
template version on `master` releases autonomously — tag, GHCR publish and
GitHub release in one run (`.github/workflows/release.yml`, decision logic in
`tools/release-decision.mjs`); pushing a `v*` tag publishes manually
(`.github/workflows/publish.yml`). Bump the template version in its own
commit on `master` — landing the bump is the release act.

## Constraints that shape the design

- A template copies files **once**; `templates apply` overwrites an existing
  `.devcontainer/devcontainer.json` silently, so never re-apply into a working
  repository. `just doctor --online` compares maintainer-owned files
  (`scripts/`, `.devcontainer/`, `tests/`, `mcp/servers.json`, the `AGENTS.md`
  managed block, and `justfile` harness recipes) against the latest release tag
  and prints a non-failing drift notice. Consumer-owned files (`opencode.jsonc`
  hand-written sections, the `AGENTS.md` tail, `.env`, project notes) are never
  reported. There is no automatic rewrite: `devcontainer upgrade` moves
  **features only** (with the lockfile); merge harness changes manually.
- A feature cannot write the workspace: it is a build-time layer. Anything in
  the repository — scripts, `AGENTS.md`, `opencode.jsonc` — must come from the
  template.
- Template options are string substitution only, so a runtime choice needs a
  companion feature; see `docs/design-constraints.md` and issue #12.
- Skills are installed per repository and never pre-installed. `npx skills add`
  installs *everything* when it detects an agent session, so `scripts/skills.mjs`
  scrubs the agent variables and always passes `-s`.

## Status

Published: v0.1.1 is the latest release at
`ghcr.io/th3un1q3/agent-cockpit/agentic` (anonymously pullable). Landing a
template version bump on `master` releases autonomously (tag, GHCR publish
and GitHub release in one run); pushing a `v*` tag also publishes manually.
CI verifies every branch and pull request. Open work and priorities live
in GitHub Issues.
