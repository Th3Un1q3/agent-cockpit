# Sync installed skills

Use to reconstruct installed skills as pristine locked content plus registered
patches and to detect drift.

Prerequisites: all managed paths are clean; commit managed changes first. Run
`baseline.md` first if installed skills may have unregistered pre-existing
edits, otherwise restore the committed tree. The CLI and network are available
to fetch pristine content at the locked commit.

```sh
node <skill-dir>/scripts/sync.mjs [<skill>...] [--root <path>]
```

For each target, sync reverse-checks registered patches in reverse order,
restores pristine content at the locked commit through the CLI, compares the
resulting tree exactly, and reapplies registered patches in registry order. Any
drift — including committed edits outside patch hunks — fails closed and names
the differing paths. A failed patch reverse check names the patch and says to
capture edits with `patch create` or restore the committed tree. Failure
follows the shared managed-path rollback rule.

Completion: exit 0 with `synced <id> (N patches)` for each target; the tree
equals pristine content plus registered patches; the lock commit is unchanged.
