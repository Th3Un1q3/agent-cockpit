# Update installed skills

Use to update installed skills from upstream and replay registered patches.

Prerequisites: targets are lock-tracked installed skills; all managed paths are
clean; the CLI and network are available. If installed skills may have
unregistered pre-existing edits, run `baseline.md` first: update overwrites
unregistered committed edits, and uncommitted dirty paths are refused.

```sh
node <skill-dir>/scripts/update.mjs [<skill>...] [--root <path>]
```

Update audits targeted skills first and aborts before the CLI runs on any
rejection, then updates through the CLI and replays registered patches in
registry order (no fuzz, no three-way merge). A conflicting patch stops the
operation, names the patch and hunks, and follows the shared managed-path
rollback rule.

Recovery from a conflicting patch: rework the named patch (edit it or recapture
it after resetting the skill), then rerun update; do not hand-merge patched
trees.

Completion: exit 0 with `updated <id> (N patches replayed)` for each target,
or `no installed skills to update`; upstream changes and registered patches are
both present; the lock commit moved when upstream changed. Commit the updated
managed paths (installed trees, lock, and any patch store changes), then run
the sync workflow (`sync.md`) and it exits 0.
