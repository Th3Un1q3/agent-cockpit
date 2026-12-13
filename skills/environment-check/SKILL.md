---
name: environment-check
description: Verify the dev container is healthy before starting work — tools, credentials, MCP configuration, the generated config and the test suite.
---

# Environment check

Run these in order, and stop at the first failure: each one names its own repair.

1. `just doctor` — tools, `~/.local` ownership, `.env`, the git include, the
   generated MCP section and the managed `AGENTS.md` block. It repairs what it
   owns and prints `action` lines for what needs a human.
2. `just mcp-check` — the committed `opencode.jsonc` matches `mcp/servers.json`,
   no credential-shaped literal is committed, and every referenced variable is
   documented in `.env.example`. Read-only, so it is safe to run at any time.
3. `just test` — the repository's own test suite.

## A healthy container

- `just doctor --check` exits 0.
- `just mcp-check` prints `mcp-check: ok`.
- `just skills` lists the offered skills; none are installed unless this
  repository asked for them.

## When something is wrong

| symptom | cause | repair |
| --- | --- | --- |
| `tool.opencode action` | the binary is missing | `just doctor` installs it user-locally |
| `credential.context7 action` | no `CONTEXT7_API_KEY` | create a key at context7.com and put it in `.env` |
| `config.mcp action` | `opencode.jsonc` drifted from `mcp/servers.json` | `just mcp-sync` |
| `agent.agents action` | the managed block is stale | `just doctor` rewrites it; text outside the markers is kept |

Never edit the generated `mcp` section of `opencode.jsonc` by hand: edit
`mcp/servers.json` and run `just mcp-sync`.
