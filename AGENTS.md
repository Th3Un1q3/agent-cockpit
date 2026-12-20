# AGENTS.md

<!-- agent-cockpit:begin -->
## Dev container

This repository runs inside the dev container defined by `.devcontainer/devcontainer.json`. The container is your environment: commands run in it, its toolchain and services are already provisioned, and the repository root is your workspace. `just doctor` checks and repairs local tools and configuration; if it reports a container-owned tool missing, ask the user to rebuild the dev container.

## Tasks

Run project tasks with `just`. Check `just --list` for existing recipes, and add one for any repeatable action.

## Temporary files

Write temporary files under `.tmp/`.

## Skills

Install skills into this repository with `just skills add <name>`; `just skills` lists them.

## Browser

The Browse MCP server drives the user's Chrome browser. To pair the Chrome extension, run `browse pair` and have the user enter the code under Extensions → browse → Options → advanced with relay `localhost:19988`.
<!-- agent-cockpit:end -->

## Project notes

This repository is the cockpit itself: the dev container it publishes, and the
library of skills it offers.

- **The repository root is the scaffold.** A project that adopts this template
  receives these files. `just dist` assembles the publishable payload in
  `src/agentic/`; never edit that directory by hand, it is generated and
  `just dist-check` fails when it drifts.
- **`skills/` is the library, never the payload.** It is installed by the
  projects that need it; the packing list in `tools/dist.mjs` excludes it.
- **Third-party skills live in `.agents/skills/`**, installed and maintained
  by `skills/manage-skills` under `skills-policy.jsonc`. Never edit an
  installed skill in place — capture fixes as patches; authored skills are
  the ones under `skills/`.
- **Publish from a built payload**, never from the root:
  `just dist` then
  `devcontainer templates publish -r ghcr.io -n th3un1q3/agent-cockpit ./src`.
- **Proof before commit:** `just test` proves the harness and
  `just dist-check` proves the payload is current.
- Open work lives in GitHub Issues; durable design decisions and constraints
  are in `docs/design-constraints.md` and `docs/adr/`. Read them before changing
  the container config, the feature set or the skills policy.

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues for `Th3Un1q3/agent-cockpit`, using the `gh` CLI. Use both triage labels and native issue statuses; before starting a ticket, claim it and set its status to `In progress` with `just issue-start <number>`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default canonical vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
