# Patch an installed skill

Use to capture a local fix to a lock-tracked installed skill as a reasoned,
replayable patch, or to list or remove patches.

Prerequisites: the target is a lock-tracked installed skill; the CLI and
network are available for pristine restore. Dirty-path rules:

- `patch create`: the target skill tree and the patch store may be dirty; all
  other managed paths must be clean.
- `patch remove`: all managed paths must be clean.

## Create

1. Edit the installed skill in `.agents/skills/<id>/`.
2. Capture the edit:

   ```sh
   node <skill-dir>/scripts/patch.mjs create <id> --reason "one-line justification"
   ```

3. Capture diffs against pristine content plus already-registered patches, so
   each patch is incremental. Empty and binary diffs reject. If capture fails,
   the new patch file and registry write are removed while your edited target
   stays in place.
4. Completion: exit 0 with `created <file> for <id>`; the new patch file and
   registry entry exist and the reason says why; commit the installed edit, the
   patch file, and the registry, then run the sync workflow (`sync.md`) and it
   passes.

## List and remove

```sh
node <skill-dir>/scripts/patch.mjs list [<id>]
node <skill-dir>/scripts/patch.mjs remove <id> <file-or-index>
```

`list` is read-only; completion is exit 0 with registered patch lines
(`<id>  <file>  <reason>`) or `no patches registered`, with nothing to commit.

`remove` accepts a patch filename (or basename) or a 1-based index into that
skill's registry entries. It reverse-applies the patch, deletes the patch file,
and updates the registry. Remove patches in an order whose contexts still
apply, because later patches may depend on earlier context. Failure follows the
shared managed-path rollback rule.

Patch state is not stored as a flag or hash; whether a patch is applied is
answered by reverse-apply checks, not file hashes.

Completion for remove: exit 0 with `removed <file> from <id>`; patch file and
registry entry are gone; commit the managed changes; the sync workflow passes
afterward.
