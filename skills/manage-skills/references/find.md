# Find a skill

Use to name a candidate as a source-plus-slug pair. Finding installs nothing,
audits nothing, and pins nothing.

1. **Already in this repository.** Run
   `node <skill-dir>/scripts/list.mjs` (see `list.md`). If the skill ID is
   installed, update or reinstall from the same source through the install or
   update workflows, or patch it; if authored, edit it in place. Do not install
   an authored skill over itself.
2. **Known GitHub source.** List what it ships by auditing without `--skill`:

   ```sh
   node <skill-dir>/scripts/audit.mjs <owner/repo>[@<tag-or-commit>]
   ```

   This prints every listed skill with its verdicts. Exit 1 means at least one
   candidate rejected; the complete listing is still valid and usable. Pick
   the slug(s). See `audit.md` for verdict semantics.
3. **Search by name or capability.** Search only through the pinned CLI
   wrapper:

   ```sh
   node <skill-dir>/scripts/find.mjs <query...> [--owner <owner>] [--json]
   ```

   A query is required (the CLI's no-query form is an interactive tip). Never
   substitute generic web/agent search. Results print as
   `<owner/repo>@<skill>` with install counts and the skills.sh URL; `@<skill>`
   is a skill slug, not a ref, so split source and slug and resolve a pin
   before install. Exit 1 with `no skills found ...`: broaden the query or drop
   `--owner` and retry.

Completion: a candidate is named as a source-plus-slug pair from `find`
output, a source listing, or an existing local row.
