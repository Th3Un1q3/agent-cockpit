# Install a skill

Use to install named skills from a pinned GitHub source under project policy.

Prerequisites:

- Managed paths are clean.
- An explicit pin is known and confirmed with the user. If the user named only
  a source, resolve a tag or commit first and confirm the choice:

  ```sh
  git ls-remote --tags --refs https://github.com/<owner>/<repo>.git
  git ls-remote https://github.com/<owner>/<repo>.git HEAD
  ```

  With the default `sources.requirePin`, the wrapper rejects an unpinned source
  rather than guessing.
- The CLI and network are available for listing and audit.

```sh
node <skill-dir>/scripts/install.mjs <owner/repo>@<tag-or-commit> [--skill <name>...] [--root <path>]
```

Always pass `--skill` unless the user intends to install every skill the source
ships. Translate a find result `<owner/repo>@<skill>` by splitting source and
slug: a trailing `@<ref>` on install means tag or commit, not a skill name.

Before the CLI writes anything, the wrapper checks in order: the pin
requirement, source allowlist, skill existence in the listed source, collisions
(against authored skills, different-source lock entries, and built-in IDs), and
the audit gate. Reinstalling the same ID from the same source is allowed and
replays its registered patches.

Completion: exit 0 with `installed <id> from <source>@<ref>`; the lock gained
entries; each `.agents/skills/<id>/SKILL.md` exists; registered patches replay;
`list` shows the skills as installed; commit the managed changes
(`.agents/skills/` and `skills-lock.json`).
