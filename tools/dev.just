# Maintainer recipes. Not shipped: `tools/` is outside the packing list, and the
# import in the root justfile is optional, so a consuming repository never sees
# these recipes.

# Assemble the publishable payload in src/agentic from this repository.
dist:
    @node "{{justfile_directory()}}/tools/dist.mjs" "{{justfile_directory()}}"

# Fail when the payload in src/agentic is missing or out of date.
dist-check:
    @node "{{justfile_directory()}}/tools/dist.mjs" "{{justfile_directory()}}" --check

# Validate .devcontainer/devcontainer.json against the vendored spec schema.
config-check:
    @mkdir -p "{{justfile_directory()}}/.tmp"
    @node "{{justfile_directory()}}/tests/jsonc-cat.mjs" "{{justfile_directory()}}/.devcontainer/devcontainer.json" > "{{justfile_directory()}}/.tmp/devcontainer.json"
    @npx --yes -p ajv-cli@5.0.0 -p ajv-formats@3.0.1 ajv validate --spec=draft2019 --strict=false --errors=text -c ajv-formats -s "{{justfile_directory()}}/tools/schemas/devContainer.base.schema.json" -d "{{justfile_directory()}}/.tmp/devcontainer.json"

# Set a GitHub issue's native planning status (Draft, Backlog, Todo, In progress, In review, Done, Not planned, Duplicate).
issue-status number status *args:
    @node "{{justfile_directory()}}/tools/issue.mjs" status "{{number}}" "{{status}}" {{args}}

# Claim an issue: assign yourself, remove ready-for-agent, and set status In progress.
issue-start number:
    @node "{{justfile_directory()}}/tools/issue.mjs" start "{{number}}"

# Mark an issue Done (closes it).
issue-finish number:
    @node "{{justfile_directory()}}/tools/issue.mjs" finish "{{number}}"

# Run the test suite with the coverage gate (maintainer-only; Node 26 baseline 2026-12-20: 278 tests, lines 93.43%, branches 80.34%, functions 96.10%).
test-coverage:
    @cd "{{justfile_directory()}}" && node --test --test-reporter=spec --test-forbid-only --experimental-test-coverage --test-coverage-include='scripts/**' --test-coverage-include='tools/**' --test-coverage-include-all --test-coverage-lines=93.43 --test-coverage-branches=80.34 --test-coverage-functions=96.10 tests/*.test.mjs
