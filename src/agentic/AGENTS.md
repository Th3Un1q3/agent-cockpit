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

Write project-specific guidance here: what this repository is for, how it is
laid out, and the conventions an agent must follow. Everything above the marker
pair is maintained by `just doctor`; everything below it is yours.
