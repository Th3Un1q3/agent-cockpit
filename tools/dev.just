# Maintainer recipes. Not shipped: `tools/` is outside the packing list, and the
# import in the root justfile is optional, so a consuming repository never sees
# these recipes.

# Assemble the publishable payload in src/agentic from this repository.
dist:
    @node "{{justfile_directory()}}/tools/dist.mjs" "{{justfile_directory()}}"

# Fail when the payload in src/agentic is missing or out of date.
dist-check:
    @node "{{justfile_directory()}}/tools/dist.mjs" "{{justfile_directory()}}" --check
