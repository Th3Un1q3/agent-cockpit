# Modular authored skills by progressive disclosure

Authored skills ship a small model-invoked `SKILL.md` entrypoint that carries
the path every invocation needs and routes branch-only workflows to sibling
`references/*.md` files; scripts and shipped policy defaults remain the single
sources of truth for behavior and configuration. `conventional-commit` stays
commit-path-first, uses the read-only `init.mjs --check` as its quick gate, and
discloses setup and conflict handling only when the gate reports actions; its
default message validation is the commit attempt through the hook, with
`--message-file` kept for explicit checks. `manage-skills` keeps ownership,
policy merge semantics, shared prerequisites and a task router in `SKILL.md`,
with one reference per command family and init gated on policy presence rather
than loaded on every use. Documentation and scripts state the same contract:
confirmed mismatches are fixed in docs or behavior, while speculative behavior
changes stay out.

## Considered Options

- Keep each skill as one long `SKILL.md`: rejected because every branch loads
  every workflow's rules, buries ordering and completion criteria, and
  duplicates facts across sections and Gotchas.
- Split into multiple model-invoked skills: rejected because every additional
  description is always-loaded context and the extra entrypoints change
  invocation without adding independent capabilities.
- Use a user-invoked router of subskills: rejected because these skills need
  model invocation — a commit must trigger `conventional-commit` on its own.
