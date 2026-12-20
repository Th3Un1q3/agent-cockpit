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

Write project-specific guidance here: what this repository is for, how it is
laid out, and the conventions an agent must follow. Everything above the marker
pair is maintained by `just doctor`; everything below it is yours.
