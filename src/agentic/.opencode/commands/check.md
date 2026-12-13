---
description: Verify the MCP configuration and run the test suite without changing anything
---

Run `just mcp-check`, then `just test`.

Report the first failure with the file and line it names, and the smallest repair
that would fix it. Both commands are read-only: if either fails, do not repair it
silently, and do not regenerate `opencode.jsonc` unless the user asks.
