---
description: Verify and repair the dev container, then report what still needs a human
---

Run `just doctor`, then `just doctor --check`, and report the result.

- `ok` lines need nothing.
- `fixed` lines were repaired; say what changed in one sentence each.
- `action` lines need a human. Report the exact command or value required, and do
  not guess at a credential.

If the run changed `opencode.jsonc` or `AGENTS.md`, show the diff and let the
user decide before committing.
