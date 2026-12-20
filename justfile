set dotenv-load
set positional-arguments

# Prepare .env, software and agentic setup for this repository.
setup *args:
    @node "{{justfile_directory()}}/scripts/provision.mjs" "{{justfile_directory()}}" "$@"

# Verify this container and repair every safe local defect.
doctor *args:
    @node "{{justfile_directory()}}/scripts/doctor.mjs" "{{justfile_directory()}}" "$@"

# Run the test suite.
test:
    @cd "{{justfile_directory()}}" && node --test --test-reporter=spec tests/*.test.mjs

# Validate commit messages against commit-policy.jsonc; no args checks HEAD.
commit-check *args:
    @node "{{justfile_directory()}}/scripts/commit-check.mjs" {{args}}

# Verify the OpenCode MCP config matches mcp/servers.json and carries no credential.
mcp-check:
    @node "{{justfile_directory()}}/scripts/mcp-check.mjs" "{{justfile_directory()}}"

# Regenerate the OpenCode MCP config from mcp/servers.json.
mcp-sync:
    @node "{{justfile_directory()}}/scripts/mcp-sync.mjs" "{{justfile_directory()}}"

# List the skills this environment offers; `just skills add <name>` installs one.
skills *args:
    @node "{{justfile_directory()}}/scripts/skills.mjs" "{{justfile_directory()}}" {{args}}

# Launch OpenCode after syncing the MCP config.
opencode *args: mcp-sync
    @exec opencode "$@"

# Remove worktrees whose branch is merged, clean and idle. --dry-run previews.
worktree-prune *args:
    @node "{{justfile_directory()}}/scripts/worktree-prune.mjs" "{{justfile_directory()}}" "$@"

import? "tools/dev.just"
