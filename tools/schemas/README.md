# Vendored schemas

`devContainer.base.schema.json` is copied verbatim from the Dev Containers
specification so `just config-check` is reproducible offline and in CI.

| | |
| --- | --- |
| source | <https://github.com/devcontainers/spec/blob/c95ffeed1d059abfe9ffbe79762dc2fa4e7c2421/schemas/devContainer.base.schema.json> |
| commit | `c95ffeed1d059abfe9ffbe79762dc2fa4e7c2421` |
| fetched | 2026-12-13 |
| sha256 | `a0883c0405ff433db188849d458fb20b9c0d73e0ba1a6e44c1d83f3b485408dd` |
| draft | 2019-09 |

The schema is draft 2019-09, so the validator must be ajv with
`--spec=draft2019`; a draft-07 validator silently ignores the parts that matter
(for example, `unevaluatedProperties: false` that rejects `extends`).

Refresh it deliberately, then run `just config-check` and update the table:

```sh
curl -fsSL https://raw.githubusercontent.com/devcontainers/spec/<commit>/schemas/devContainer.base.schema.json \
  -o tools/schemas/devContainer.base.schema.json
```
