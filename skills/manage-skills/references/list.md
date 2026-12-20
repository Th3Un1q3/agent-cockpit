# List skills

Use to list authored and installed skills derived from the lock and the tree.

```sh
node <skill-dir>/scripts/list.mjs [--markdown] [--json] [--root <path>]
```

`list` is read-only and needs no CLI or network. Installed rows include the
patch count from the registry. `--json` and `--markdown` cannot be combined.
`--markdown` prints catalogue rows to paste by hand (`catalog.md` is curated
prose, never generated).

Completion: exit 0 and the expected authored and installed rows are printed, or
the JSON arrays or markdown tables are printed when requested.
