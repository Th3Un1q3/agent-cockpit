# Remove an installed skill

Use to remove a lock-tracked installed skill and its patches, or to clean up
orphan patches whose skill folder is already gone.

Prerequisites: for installed removal, all managed paths are clean; for orphan
cleanup, the patch directory is clean. Authored skills are refused — remove
them with Git. Orphan cleanup only works when `.agents/skills/<id>` is also
gone; if the folder still exists without a lock entry, ownership derivation
treats it as authored and refuses it.

```sh
node <skill-dir>/scripts/remove.mjs <skill> [--root <path>]
```

Remove deletes the skill through the CLI and removes its patch directory and
registry entries. Installed-skill removal follows the shared managed-path
rollback rule on failure; orphan cleanup only removes patch store entries.

Completion: exit 0 with `removed <id> from <source>` or `cleaned orphan patches
for <id> (skill already absent)`; the folder, lock entry, and patches are gone
or cleaned; commit the managed changes; `verify` passes.
