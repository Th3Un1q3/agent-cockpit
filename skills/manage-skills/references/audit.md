# Preview audit or list a source

Use to fetch current audit verdicts or list what a GitHub source ships. Audit
is read-only and installs nothing.

```sh
node <skill-dir>/scripts/audit.mjs <source> [--skill <name>...] [--json] [--root <path>]
```

`<source>` accepts `owner/repo`, a `github.com` URL, or the SSH form. An
optional `@ref` is accepted, but verdicts describe the source and slug at query
time, not provably the bytes at a pinned commit.

Without `--skill`, audit lists the source through the pinned CLI first, then
audits every listed slug. It prints the complete listing and verdicts either
way: exit 0 means every candidate passed, exit 1 means at least one rejected.
Treat exit 1 as a verdict on a candidate, not a failure of the listing. With
`--skill`, audit checks only the named slugs. `--json` prints machine-readable
results with the same exit-code rule.

The install gate runs this same audit internally before writing, and update
audits its targets before writing; a standalone audit is a preview or source
listing, never required before install. Policy determines the rejection
threshold, unknown-verdict handling, and exclusions; excluded skills pass with
the exclusion reported.

Completion: every requested slug shows `pass`, or the command exits 1 naming
the rejecting findings; for a source listing, the desired candidate is named
whether the exit is 0 or 1.
