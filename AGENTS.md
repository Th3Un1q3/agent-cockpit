# AGENTS.md

<!-- agent-cockpit:begin -->
## You are an agent in a dev container

This repository is developed inside a dev container. The container is the
environment: there is no bootstrap step to perform before working, and a missing
tool is a `just doctor` away.

## Use `just` for everything

Run tasks through `just`, and read `just --list` before inventing a command. If a
repeatable action has no recipe, add one instead of running shell by hand.

| recipe | purpose |
| --- | --- |
| `just doctor` | verify and repair this container |
| `just test` | run the repository test suite |
| `just mcp-check` | verify MCP definitions match the generated config |
| `just mcp-sync` | regenerate the OpenCode MCP config |
| `just skills` | list the skills this environment offers |
| `just worktree-prune` | remove worktrees whose work has landed |

## Temporary files

Write every temporary file — drafts, logs, downloads, handoffs, throwaway
scripts — under `.tmp/`. It is gitignored, it sits next to the work it
describes, and it survives the session. Do not use `/tmp` for work you may need
to read again.

## Skills

Skills are installed per repository, never baked into the image. `just skills`
lists what this environment offers; `just skills add <name>` installs one.

## Browser

Browse is installed for OpenCode. Its relay listens on `127.0.0.1:19988`
inside the container and is forwarded to `localhost:19988` on the host. Add the
Chrome extension, then run `browse pair` in the container and enter the code in
Extensions → browse → Options → advanced with relay address `localhost:19988`.
Pairings persist across container rebuilds in the per-project
`~/.local/share/browse` volume.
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
- **Proof before commit:** `bash tests/run.sh` proves the harness and
  `just dist-check` proves the payload is current.
- Open work lives in GitHub Issues; durable design decisions and constraints
  are in `docs/design-constraints.md` and `docs/adr/`. Read them before changing
  the container config, the feature set or the skills policy.

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues for `Th3Un1q3/agent-cockpit`, using the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default canonical vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
