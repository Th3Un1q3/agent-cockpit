# Test module on Node's built-in runner

Repository tests become Node 26 test modules using `node:test` and
`node:assert`, with one shared `tests/harness.mjs` owning temporary
consumer-shaped workspaces, executable stub commands, environment setup, and
command capture. Shell test entry points (`tests/lib.sh`, `tests/run.sh`, and
`tools/*.test.sh`) are retired; maintainer-tool tests join the same suite as
payload-excluded tests. Tests import exported library functions directly where
that is the interface and keep CLI flows black-box through real command
boundaries; `jq` and `python3` are removed from the suite. `just test` stays
fast and coverage-free, while `just test-coverage` and CI gate lines, branches,
and functions at `max(80%, measured baseline)` over authored code excluding
`skills/**`, using Node 26 coverage features (`--test-coverage-include-all`,
`--test-forbid-only`). CI verification runs on Node 26 inside the devcontainer
(#19), with no parallel host or Node 22 compatibility implementation.

## Considered Options

- Keep bash tests with a shared helper: rejected because per-test copy lists
  and prologues keep drifting, exported logic stays tested only through
  subprocesses, and the suite depends on undeclared `jq`/`python3`.
- Keep the suite Node 22-compatible for the host CI harness: rejected after
  deciding CI moves to Node 26 inside the devcontainer; a compatibility branch
  would be a parallel implementation with no remaining consumer.
