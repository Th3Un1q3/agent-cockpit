# Init policy and patch registry

Use when root `skills-policy.jsonc` is missing or the user asks to set up or
verify manage-skills configuration.

```sh
node <skill-dir>/scripts/init.mjs [--root <path>]
```

Init scaffolds root `skills-policy.jsonc` from the shipped defaults and an
empty patch registry in the configured patch directory (default
`.skills/patches/registry.json`). It validates existing files and never
overwrites them: existing policy and registry are skipped after validation, so
rerunning is safe. If patch files exist without a registry, follow the printed
error before retrying.

To change configuration, edit root `skills-policy.jsonc`.

Completion: exit 0 with `manage-skills init: initialized`; root
`skills-policy.jsonc` and the patch registry exist and validate; commit both
files with the project's changes.
