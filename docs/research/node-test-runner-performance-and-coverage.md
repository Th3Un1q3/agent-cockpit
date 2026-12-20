# Node.js built-in test runner: performance and coverage for issue #15

Research date: 2026-12-20. Targets: CI harness Node 22
(`.github/actions/verify/action.yml`, `.github/workflows/verify.yml`), template
devcontainer Node 26 (`.devcontainer/devcontainer.json`), and the current
container runtime Node v26.14.0. Official 26.x docs fetched on this date were
v26.15.1; 26.14 additions cited below were also checked against local Node
v26.14.0 CLI help.

`D22-*` and `D26-*` citation keys link to official Node documentation in
[Primary sources](#primary-sources); `L*` refer to rows in the
[Local experiment log](#local-experiment-log) with exact commands and outputs.
Repository files are cited by path.

## Decision addendum (2026-12-20)

After this research, grilling settled the repository direction: target Node 26
only (no Node 22 compatibility branch), move CI verification into the
devcontainer on Node 26 (#19), and gate coverage in `just test-coverage`/CI at
`max(80%, measured baseline)` for lines, branches, and functions over authored
code excluding `skills/**` (specifically `scripts/**` and `tools/**`). Keep
`just test` coverage-free and use Node 26-only runner features
(`--test-coverage-include-all`, `--test-forbid-only`). See ADR-0002 and issue
#15. The Node 22 comparison below remains as the primary-source feature matrix
and local experiment record; the recommendations section is superseded where
it suggests a Node 22-compatible port.

## Verdict

- **Both target versions are sufficient for the migration.** `node:test`,
  `node:assert`, filtering, subtests, hooks, timeouts, process isolation,
  concurrency, sharding, reporters, mocking, snapshots, and watch mode all work
  in Node 22.24.0 and Node 26.14.0. [D22-test] [D26-test] [L1] [L2]
- **Write to the Node 22 intersection.** Node 26 has newer flags and APIs
  (`--test-forbid-only`, random ordering, rerun failures, global setup, tags,
  `--test-coverage-include-all`, extra context/assert helpers) that Node 22
  rejects or lacks. CI on Node 22 is the compatibility gate.
- **Built-in coverage does cover spawned Node CLI scripts, including scripts
  launched through a shell or `just` recipe**, because the runner sets
  `NODE_V8_COVERAGE` and Node propagates it to descendant subprocesses. It does
  **not** cover shell scripts or non-Node tools themselves. [D22-cli] [D26-cli]
  [L3] [L4]
- **Coverage scope differs by version unless you pin it.** Node 22 includes test
  files in the coverage report by default; Node 26 excludes matching test files
  by default. Use `--test-coverage-include='scripts/**'` on both, and avoid
  `--test-coverage-include-all` (Node 26.7+ only). [D26-test] [L2] [L6]
- **Coverage is still experimental-flagged in both versions.** The CLI option
  is `--experimental-test-coverage`, and `--test-coverage-include`/`exclude`,
  thresholds, and `include-all` are Stability 1 Experimental. [D22-cli]
  [D26-cli] [D22-test] [D26-test]
- **The old suite is already fast enough that runner overhead is not the main
  cost**: locally it runs 350 checks in ~8.0 s (three runs: 7.9398, 8.0184,
  8.0039 s) on 10 logical CPUs. In the new suite, spawned CLI processes and
  process-per-file startup will dominate; measure before tuning concurrency.
  [L7]
- **Recommendation:** port to Node 22-compatible `node:test` modules, run an
  explicit test-file glob in both `just test` and CI, and pin the `spec`
  reporter. Keep normal `just test` coverage-free; add optional CI/opt-in
  coverage scoped with `--test-coverage-include='scripts/**'`. Do not add a
  dependency.

## 1. Runner capabilities and Node 22 vs 26 matrix

The `node:test` module is stable in both versions, and `node --test` was
stabilized in v20.0.0. [D22-test] [D26-test] [D22-cli] [D26-cli]

| Area | Node 22.24.0 | Node 26.14.0 / 26.x docs | Notes for the migration |
| --- | --- | --- | --- |
| CLI entry, file args/globs | `node --test`; default patterns for `.js/.cjs/.mjs` and `.ts` variants; explicit file/glob arguments supported | Same; Node 26 docs use `--no-strip-types` instead of `--no-experimental-strip-types` in the TS discovery note | Pass an explicit glob/files rather than relying on defaults; default patterns include `**/test/**/*` and would discover `.tmp` fixtures too. [D22-test] [D26-test] |
| `node:test` API | `test`, `suite`, `describe`/`it` aliases, subtests via `t.test`, `before`/`after`/`beforeEach`/`afterEach` on module and context; `t.plan`, `t.skip`, `t.todo`, `t.only`/`runOnly`, `t.signal`, `t.diagnostic`, `t.filePath` (22.6), `t.fullName` (22.3), `t.waitFor` (22.14) | All of the above; adds `getTestContext` (26.1), `t.log` (26.6), `t.workerId` (25.8), extra `SuiteContext` helpers, tags (26.2) | Node 22 surface is complete for these tests. Use `t.test(...)` with `await` so parent cancellation does not race. [D22-test] [D26-test] |
| Assertions | `node:assert` is built-in, Stability 2 Stable; `context.assert` / `t.assert` exposes assert methods plus snapshots; methods tracked by `t.plan` only when using `t.assert` | Same; adds mock-specific assert helpers (`t.assert.called`, `callCount`, etc.) in 26.12+ | Use `node:assert/strict` directly or `t.assert`; `t.plan` will not count raw `node:assert` calls. [D22-assert] [D26-assert] [D22-test] [D26-test] |
| Mocking | `mock.fn`, `mock.method`, `mock.getter`, `mock.setter`, `mock.property` (22.20), `mock.module` behind `--experimental-test-module-mocks` (Early development); `MockTimers` Experimental | Same core API; `MockTimers` declared stable in 26 docs (change in 23.1); adds return/reject/throw mock helpers (26.14) and extra assert helpers | Most CLI tests should stub via PATH/fixture files; module mocks need an experimental flag and worker permission if Permission Model is enabled. [D22-test] [D26-test] [D22-cli] [D26-cli] |
| Snapshots | `t.assert.snapshot` added 22.3; `fileSnapshot` added 22.14; `--test-update-snapshots`; `.snapshot` file per test file; snapshot testing no longer experimental from 22.13 | Same, with docs pointing to same 22.3 origin | Available, but avoid snapshots of human CLI output; prefer explicit content assertions because reporter/CLI wording can change. [D22-test] [D22-cli] [D26-test] |
| Filtering | `--test-name-pattern` (18.11) and `--test-skip-pattern` (22.1); regex patterns, repeatable; name filters do not reduce files executed | Same, plus `--experimental-test-tag-filter` and `tags` option (26.2, Experimental) | Name patterns work in both for focused local runs. Avoid tag filters if CI stays on 22. [D22-test] [D22-cli] [D26-cli] [D26-test] |
| Watch mode | `node --test --watch` supported since 19.2/18.13; CLI `--watch` stable in 22.0 | Watch mode documented as stable in 26.14; same command | Local iteration only. Watches test files and their dependencies; spawned CLI scripts that are not imported may not be dependencies. [D22-cli] [D22-test] [D26-test] |
| Isolation | Process isolation is the default: one child per test file; `--experimental-test-isolation=mode` added 22.8 (Early development), no `--test-isolation` alias | Process isolation default; flag renamed `--test-isolation=mode` in 23.6 (docs); local help still lists the old alias | Do not pass an isolation flag in cross-version scripts. Default process isolation is appropriate for tests that mutate env/cwd or temp dirs. [D22-cli] [D26-cli] [L11] |
| Concurrency | `--test-concurrency`; default `os.availableParallelism() - 1`; ignored when isolation is `none` | Same | Tests within one file run on one application thread regardless of `test()` concurrency option. File-level parallelism only helps if tests are split across files. [D22-cli] [D26-cli] [D22-test] [D26-test] |
| Timeouts | `--test-timeout` (default `Infinity`); per-test/hook `timeout` (default `Infinity`, inherited) | Same | Docs warn timeout is not reliable for cancelling a test that blocks the application thread; enforce CLI subprocess timeouts with `child_process` options/async spawn. [D22-cli] [D22-test] [D26-test] |
| Reporters | Built-in `tap`, `spec`, `dot`, `junit`, `lcov`; `--test-reporter` and `--test-reporter-destination`; custom reporters via `node:test/reporters`; default `spec` on TTY, `tap` on non-TTY | Same reporters; default is `spec` everywhere since 23.0 | Pin `--test-reporter=spec` (or `tap`) for consistent output across Node 22/26. Exact reporter output is explicitly subject to change; use `TestsStream` events for programmatic data. [D22-test] [D26-test] [L8] |
| Sharding | `--test-shard=<index>/<total>` since 20.5/18.19 | Same | Available in both; unnecessary for 11 files unless CI later needs horizontal splitting. [D22-cli] [D26-cli] |
| Force exit / exclusive tests | `--test-force-exit` (22.0); `--test-only`; no `--test-forbid-only` | `--test-force-exit`; `--test-only`; `--test-forbid-only` added 26.14; local Node 22 errors `bad option: --test-forbid-only` (exit 9) | Avoid `--test-forbid-only` in CI until Node 22 is dropped. Force exit can mask leaked handles; prefer cleanup hooks. [D22-cli] [D26-cli] [L6] |
| Node 26-only extras | Not available: random ordering/seed (26.1), rerun failures (24.7), global setup (24.0), `expectFailure` (25.5/24.14), tags (26.2), context mock assert helpers (26.12), `--test-coverage-include-all` (26.7), `--test-forbid-only` (26.14) | Available per cited versions | Keep out of the ported suite while CI uses Node 22. [D26-cli] [D26-test] |

## 2. Coverage analysis

### 2.1 Flags, stability, and reporters on Node 22 vs 26

| Capability | Node 22.24.0 | Node 26.14.0 / 26.x docs | Source |
| --- | --- | --- | --- |
| Built-in coverage switch | `--experimental-test-coverage` (exists since 19.7/18.15; usable with `--test`) | Same `--experimental-test-coverage` name | [D22-cli] [D26-cli] |
| Collecting coverage stability | Stability 1 Experimental (`Collecting code coverage`) | Stability 1 Experimental | [D22-test] [D26-test] |
| Include/exclude globs | `--test-coverage-include`, `--test-coverage-exclude`; added 22.5; Stability 1 Experimental; repeatable; both must match when combined | Same flags and behavior; default also excludes matching test files unless overridden | [D22-cli] [D26-cli] |
| Line/branch/function thresholds | `--test-coverage-lines/branches/functions`; added 22.8; Stability 1 Experimental; process exits 1 when unmet | Same | [D22-cli] [D26-cli] [L6] |
| Include unloaded files | Not available; Node 22 errors `bad option: --test-coverage-include-all` (exit 9) | `--test-coverage-include-all` added 26.7, Stability 1 Experimental; unloaded candidates under cwd reported at 0% | [D26-cli] [L6] |
| Coverage in `test.run()` | `coverage`, `coverageIncludeGlobs`, `coverageExcludeGlobs`, `lineCoverage`, `branchCoverage`, `functionCoverage` added 22.10 | Same plus `coverageIncludeAll` (26.7) | [D22-test] [D26-test] |
| Built-in reporters | `spec` and `tap` print coverage summary; `lcov` writes LCOV file with `--test-reporter=lcov --test-reporter-destination=<file>` (no test results in lcov output; pair with another reporter) | Same | [D22-test] [D26-test] |
| Coverage comments | `/* node:coverage disable */`, `/* node:coverage enable */`, `/* node:coverage ignore next [n] */` | Same | [D22-test] [D26-test] |
| Raw V8 coverage | `NODE_V8_COVERAGE=dir` writes `ScriptCoverage` JSON (`result` array, `coverage`-prefixed files); includes experimental `source-map-cache` when source maps found | Same | [D22-cli] [D26-cli] |
| Propagation | `NODE_V8_COVERAGE` automatically propagates to subprocesses; setting it to empty string prevents propagation | Same | [D22-cli] [D26-cli] |

### 2.2 What built-in coverage actually captures (critical for this CLI-bound suite)

Local fixture summarized in [L2]–[L6]: one test imports `lib/direct.mjs`;
another spawns a Node CLI (`cli.mjs` -> `lib/shared.mjs`) directly and through a
bash script (`shell-runner.sh`).

- **Test files:** Node 22.24.0's coverage report included
  `test/child.test.mjs` and `test/direct.test.mjs` at 100%. Node 26.14.0's
  report omitted both test files; Node 26 docs state "By default all the
  matching test files are excluded from the coverage report." Scope with
  `--test-coverage-include='scripts/**'` for identical scope on both. [D26-test]
  [L2] [L5]
- **Spawned Node CLI processes are captured, including through shell wrappers
  and `just` recipes.** With coverage enabled, `cli.mjs` (launched via
  `node cli.mjs`, via `bash shell-runner.sh` -> `node cli.mjs`, and via
  `just run` -> `node cli.mjs`) appeared at 100% lines on both Node 22 and
  Node 26. [L3]
- **Shell scripts and non-Node tools are not covered.** `shell-runner.sh`,
  `jq`, `python3`, and other external commands have no V8 coverage entries;
  only JavaScript executed in Node processes contributes. [L3] (and
  `NODE_V8_COVERAGE` outputs V8 JavaScript coverage [D22-cli] [D26-cli]).
- **Mechanism and pitfall — environment propagation:** under test coverage,
  the test child process sees a temporary directory in `NODE_V8_COVERAGE` (local:
  `NODE_V8_COVERAGE=/tmp/node-coverage-...`, `NODE_TEST_CONTEXT=child-v8` on both
  versions). The runner merges the raw files produced by descendants. Local
  probe: a Node child spawned with `env: {}` still received
  `NODE_V8_COVERAGE=/tmp/v8prop-test`; setting `NODE_V8_COVERAGE=''` in a
  spawned CLI resulted in an empty coverage report on Node 26 and only the test
  file on Node 22 (no `cli.mjs`). Therefore: do not explicitly clear
  `NODE_V8_COVERAGE` when building a test CLI environment if you want CLI
  coverage; only set it empty to opt out. Docs confirm auto-propagation and
  empty-string opt-out. [D22-cli] [D26-cli] [L4]
- **Temp workspace copies are separate files.** Executing
  `/tmp/covcopy-exp/cli.mjs` produced its own report tree (`..` relative paths)
  on both versions; `--test-coverage-include='lib/**'` excluded it. Because this
  suite copies scripts into `mktemp` workspaces for black-box CLI tests, pin
  coverage with repo-relative include patterns (for example
  `--test-coverage-include='scripts/**'`) so only the repo sources count, and
  rely on direct-import tests for source coverage. [L5] (and current test
  pattern in `tests/*.test.sh` copying `scripts/`).
- **Unloaded source files are invisible to thresholds unless
  `--test-coverage-include-all` is used**; that flag exists only on Node 26.7+
  and Node 22 rejects it. On Node 22, ensure every intended source file is
  loaded by at least one test, or accept omitted unloaded files. [D26-cli] [L6]
- **Thresholds work on both:** local Node 26 with
  `--test-coverage-include='lib/**' --test-coverage-lines=100` exited 1 with
  `Error: 71.43% line coverage does not meet threshold of 100%.` Node 22 docs
  specify the same exit-1 behavior. [D22-cli] [D26-cli] [L6]
- **Raw `NODE_V8_COVERAGE` alone does not merge processes for you.** It writes
  one JSON file per Node process; the built-in `--test` coverage path handles
  merging and reporting. Use built-in coverage rather than writing a custom V8
  merger unless raw profiles are specifically needed. [D22-cli] [D26-cli] [L3]

### 2.3 Coverage overhead

Local micro-fixture (`test/direct.test.mjs`, 1 test, 7 runs per mode, first run
discarded, Node v26.14.0, 10 logical CPUs): plain `node --test` warm runs ranged
50.5–56.2 ms (middle value 53.8 ms); with `--experimental-test-coverage`,
72.5–80.3 ms (middle value 77.4 ms), about **+23.6 ms / +44%** for this tiny
run. The raw-coverage run with 3 tests produced 4 JSON files of ~73–259 KB.
Treat this as a directional local result, not a general benchmark; measure on
the real suite and keep coverage out of the fastest local feedback loop. [L9]
[L3] [D22-cli] [D26-cli]

## 3. Performance evaluation

### 3.1 Runner timing and slow-test visibility

- `--test-reporter=spec` prints per-test durations and a total `duration_ms`
  summary on both 22.24.0 and 26.14.0; TAP prints `duration_ms` per test and
  summary counts. Node 22's default non-TTY reporter is TAP, Node 26's default
  is `spec`. Pin `--test-reporter=spec` if relying on visual timing. [L8]
  [D22-test] [D26-test]
- `TestsStream` events carry timing for custom reporting: local probe showed
  `test:complete`/`test:pass` with `details.duration_ms` and `test:summary` with
  `{ success, counts, duration_ms }` (per-file summaries are emitted in process
  isolation). Node docs warn not to parse reporter text programmatically; use
  events. [D22-test] [D26-test] [L8]
- **No slow-test threshold flag exists** in either version's CLI help/docs; use
  the durations printed by `spec` or a small `run()` event listener to log tests
  over a chosen threshold. No test-runner-specific profiling flag exists either;
  use general Node profiling flags below. [D22-cli] [D26-cli] [L2]

### 3.2 Concurrency, isolation, and default parallelism

- Default isolation is `process`: one child process per matching test file, up
  to `--test-concurrency` at once. Default concurrency is
  `os.availableParallelism() - 1`; on a 2-CPU host that is 1, so concurrency
  gives no speedup there unless set higher (with its own contention cost). The
  local container reports 10 logical CPUs and `availableParallelism() == 10`.
  [D22-cli] [D26-cli] [L1]
- Within a test file, tests execute in one application thread regardless of the
  `concurrency` option of `test()`; file-level parallelism comes from splitting
  tests into multiple files. [D22-test] [D26-test]
- `isolation: 'none'` (Node 22 flag `--experimental-test-isolation=none`, Node 26
  `--test-isolation=none`) runs all files in one process with top-level test
  concurrency 1 and ignores `--test-concurrency`; files share globals and can
  interact. Not recommended for a CLI suite that mutates `process.env`, cwd,
  PATH, or cleanup state unless tests are strictly isolated. [D22-cli]
  [D26-cli] [D22-test] [D26-test]
- The old shell harness loops over 11 `.test.sh` files sequentially
  (`tests/run.sh`) and produced 350 checks locally in 7.94–8.02 s across three
  runs on 10 CPUs. Use this as the baseline when comparing the ported suite on
  the same host/Node version. [L7]

### 3.3 Profiling and optional levers

- `--cpu-prof` and `--heap-prof` (with `--cpu-prof-dir`/`--heap-prof-dir`,
  interval/name options) are stable in Node 22.4+ and 26 docs; `--prof` /
  `--prof-process` also exist. `perf_hooks` is Stability 2 Stable in both
  versions. [D22-cli] [D26-cli] [D22-perf] [D26-perf]
- **Profiling the runner does not profile each test child.** Local:
  `node --test --cpu-prof --cpu-prof-dir=... test/direct.test.mjs` produced one
  profile whose nodes had no test-file URL (runner parent only) on both
  versions; wrapping with `NODE_OPTIONS="--cpu-prof ..."` still produced one
  profile. Running the test file directly with
  `node --cpu-prof --cpu-prof-dir=... test/direct.test.mjs` produced a profile
  containing `file:///.../test/direct.test.mjs`. Profile one test file or one
  CLI script directly (`node --cpu-prof scripts/foo.mjs`); use `perf_hooks` /
  `performance.now()` or stream durations for wall-clock timing. [L10]
- `NODE_COMPILE_CACHE` exists in both (Node 22 docs Stability 1.1 Active
  Development; Node 26 docs note it is no longer experimental as of 25.4). It
  propagates through the environment and may reduce repeated CLI child startup;
  measure before adopting because the migration already has no new
  dependency budget. [D22-cli] [D26-cli]

### 3.4 Practical measurement approach (no new dependencies)

1. Fix host, Node version, CPU availability, concurrency, and cache state. Run
   old and new suites under the same Node major; do not mix Node 22 CI numbers
   with Node 26 local numbers.
2. Use a small Node driver with `child_process.spawnSync` +
   `process.hrtime.bigint()` (or bash's built-in `time`; `/usr/bin/time` is not
   installed in this container) to run each command several times, discard
   warm-up, and record all runs plus middle value/min/max. [L7] [L9]
3. Compare serial execution (`--test-concurrency=1`) for apples-to-apples work,
   then default/higher concurrency to see scaling. Note default concurrency is
   `availableParallelism() - 1`. [D22-cli] [D26-cli]
4. Verify work equivalence: old suite has 350 `check` calls and 350 `ok` lines
   locally; record new suite counts from `test:summary` counts (`tests`,
   `passed`, `failed`, `skipped`, etc.) or reporter summaries. [L7] [L8]
5. Use per-test `duration_ms` to find slow tests; run `--cpu-prof` on the slow
   test file directly (not only the parent runner), and compare coverage off/on
   separately so coverage overhead does not look like a test regression. [L8]
   [L9] [L10]
6. Measure coverage overhead and, if CI has fewer CPUs, re-run concurrency
   scaling there; do not treat local 10-CPU numbers as CI numbers. [L1]

## 4. Recommendations for issue #15

1. **Port to Node 22-compatible `node:test` only.** Use `node:assert/strict`
   (or `t.assert` where `t.plan` is desired), subtests/hooks, `spawn`/`execFile`
   with timeout/`AbortSignal`, and direct imports for module behavior plus
   black-box CLI tests. No test framework dependency is needed. [D22-test]
   [D22-assert] [D26-test]
2. **Run the same explicit command locally and in CI:**
   `node --test --test-reporter=spec "tests/**/*.test.mjs"` (or an explicit
   `tests/*.test.mjs` file list). Do not rely on bare `node --test` discovery,
   because default patterns include `**/test/**/*` and can pick up `.tmp` or
   fixture files; do not rely on the default reporter because Node 22 picks TAP
   on non-TTY while Node 26 picks `spec`. [D22-test] [D26-test] [L8]
3. **Keep CI on Node 22 as the compatibility gate** (`.github/actions/verify/action.yml`,
   `.github/workflows/verify.yml`). Avoid the Node 26-only flags/APIs in the
   matrix above; in particular do not use `--test-forbid-only`,
   `--test-coverage-include-all`, tag filters, random ordering, rerun failures,
   global setup, or newer `t.assert` mock helpers. Local Node 26 will run the
   same portable subset. `.devcontainer/devcontainer.json` supplies Node 26.
4. **CI vs local:**
   - Local `just test`: plain `node --test` with pinned `spec`, no coverage, no
     watch in CI. Use `--watch` only for local iteration and
     `--test-name-pattern` for focused runs; both exist in Node 22/26.
   - CI: same test command, plus optionally a separate coverage command (or
     `just` recipe) using:
     `node --test --experimental-test-coverage --test-reporter=spec --test-coverage-include='scripts/**'`.
     This works on both 22.24 and 26.14, excludes test files and temp workspace
     copies consistently, and avoids `include-all`. Keep thresholds optional at
     first; once baselines are measured on CI Node 22, add
     `--test-coverage-lines=...` etc. if they add signal. Coverage flags are
     experimental; treat failures as a scope/threshold issue first. [D22-cli]
     [D26-cli] [L2] [L5] [L6]
5. **Preserve CLI coverage propagation.** Let spawned CLI/test helpers inherit
   `NODE_V8_COVERAGE` (Node's child process layer propagates it by default);
   only set `NODE_V8_COVERAGE=''` when intentionally excluding a subprocess.
   Do not invoke `env -i`/full environment scrubbing in a way that drops it
   during coverage runs. Remember shell stubs and `jq`/`python3` are outside
   coverage. [D22-cli] [D26-cli] [L4] [L3]
6. **Performance hygiene for CLI tests:** keep default process isolation; use a
   unique temp workspace per test (already the shell suite pattern) so file
   concurrency is safe; do not use `isolation: 'none'` for env/cwd-mutating
   tests. Use async `spawn`/`execFile` with explicit timeout rather than
   synchronous blocking calls inside one test, because `--test-timeout` cannot
   interrupt a blocked event loop. Clean up in `after`/`t.after`, and use
   `--test-force-exit` only if a real leak remains. [D22-cli] [D22-test]
   [D26-test]
7. **Pitfalls to verify during the port:** check count must stay at least 350
   (existing 11 files; issue acceptance counts); assert on stable substrings or
   structured outputs rather than full CLI prose; avoid snapshots of reporter
   or human CLI output; if a snapshot is used, check in the `.snapshot` file and
   remember first run fails until generated with `--test-update-snapshots`;
   sharding/concurrency should not be added until measured on CI hardware.
   [L7] [D22-test] [D26-test]

## Local experiment log

All commands were run from `/workspaces/agent-cockpit` unless noted. Runtime:
`node --version` -> `v26.14.0`; V8 `14.6.202.34-node.58`; official Node
22 binary from `https://nodejs.org/dist/v22.24.0/node-v22.24.0-linux-arm64.tar.xz`
reported `v22.24.0`; host `nproc` -> `10`, `availableParallelism()` -> `10`.
The coverage fixture lived under `.tmp/research/exp` with `test/direct.test.mjs`
and `test/child.test.mjs`; `child.test.mjs` spawned `node cli.mjs` directly and
via `bash shell-runner.sh` (which runs `node cli.mjs`). A later `justfile`/
`test/just.test.mjs` fixture spawned `just run` (whose recipe runs
`node cli.mjs`) to verify the `just` path.

| ID | Command / observation | Result |
| --- | --- | --- |
| L1 | `node --version`; `.tmp/research/node22/bin/node --version`; `nproc`; `node -p "require('os').availableParallelism()"` | `v26.14.0`; `v22.24.0`; `10`; `10` |
| L2 | From fixture: `node --test --experimental-test-coverage --test-reporter=spec` (Node 26, then Node 22 with `PATH` prefixed to downloaded bin) | Both ran 3 tests. Node 26 report: `cli.mjs` 100%, `lib/direct.mjs` 71.43% (lines 6–7 uncovered), `lib/shared.mjs` 71.43%; test files omitted; `all files 80.95%`. Node 22 same plus `test/child.test.mjs` 100% and `test/direct.test.mjs` 100%; `all files 91.30%`. |
| L3 | Same fixture with `NODE_V8_COVERAGE=$PWD/../cov26` (and `cov22`) without `--experimental-test-coverage`; inspect file URLs. Also `node --test --experimental-test-coverage --test-reporter=spec test/just.test.mjs` on both versions (`just run` -> `node cli.mjs`) | 4 JSON files per version (73,181–258,736 bytes); URLs included `cli.mjs`, `lib/direct.mjs`, `lib/shared.mjs`, both test files. `shell-runner.sh` had no coverage entry; `cli.mjs` did. The `just` fixture reported `cli.mjs` 100% and `lib/shared.mjs` 71.43% on both versions. |
| L4 | Probe test writes env under `--experimental-test-coverage`; direct propagation check: `NODE_V8_COVERAGE=/tmp/v8prop-test node -e "...execFileSync('/usr/bin/env', {env:{}})..."`; fixture `test/emptycov.test.mjs` spawns CLI with `NODE_V8_COVERAGE: ''` | Probe: `NODE_V8_COVERAGE=/tmp/node-coverage-...` and `NODE_TEST_CONTEXT=child-v8` on both versions. With parent coverage env set, child with `env:{}` still saw `NODE_V8_COVERAGE=/tmp/v8prop-test`; parent env `''` -> no variable. Fixture with child `NODE_V8_COVERAGE:''`: Node 26 empty report (no files), Node 22 only `test/emptycov.test.mjs` 100%; `cli.mjs` absent. |
| L5 | Fixture `test/extcopy.test.mjs` spawns `/tmp/covcopy-exp/cli.mjs`; run coverage and `--test-coverage-include='lib/**'` | Both report `/tmp/covcopy-exp/cli.mjs` and `lib/shared.mjs` under a `..` tree; with include `lib/**`, report is empty (no files). |
| L6 | Node 26: `node --test --experimental-test-coverage --test-coverage-include='lib/**' --test-coverage-lines=100 --test-reporter=spec test/direct.test.mjs`; Node 26 `--test-coverage-include-all` with extra unloaded `lib/unloaded.mjs`; Node 22: same flags plus `--test-coverage-include-all` and separately `--test-forbid-only` | Node 26 threshold: exit 1, `Error: 71.43% line coverage does not meet threshold of 100%.`; include-all: `unloaded.mjs` 0.00%, exit 0. Node 22: `node: bad option: --test-coverage-include-all` exit 9 and `node: bad option: --test-forbid-only` exit 9. |
| L7 | `grep -hE '^\s*check ' tests/*.test.sh \| wc -l`; Node driver spawning `bash tests/run.sh` 3 times; check for `/usr/bin/time` | 350 check calls. Runs: 7939.8 ms, 8018.4 ms, 8003.9 ms; each status 0 with 350 `ok   ` lines. `/usr/bin/time` is absent (`No such file or directory`); Node `hrtime`/bash built-in `time` were used. |
| L8 | `node --test --test-reporter=spec test/direct.test.mjs`, `--test-reporter=tap`, and `run(...)` stream listener; default `node --test` on non-TTY stdout both versions | `spec` printed `(0.537789ms)`-style per-test durations and `duration_ms`; TAP included `duration_ms`; stream `test:complete`/`test:pass` had `details.duration_ms`, `test:summary` had `success/counts/duration_ms`; Node 26 default non-TTY was `spec`, Node 22 was TAP. |
| L9 | Node driver running `node --test --test-reporter=dot test/direct.test.mjs` vs with `--experimental-test-coverage`, 7 iterations each, first discarded | Plain warm runs 50.5–56.2 ms (middle 53.8 ms); coverage 72.5–80.3 ms (middle 77.4 ms). |
| L10 | `node --test --cpu-prof --cpu-prof-dir=../prof26 --test-reporter=dot test/direct.test.mjs`; same with Node 22; same with `NODE_OPTIONS="--cpu-prof --cpu-prof-dir=..."`; `node --cpu-prof --cpu-prof-dir=../profsingle26 test/direct.test.mjs` | First four variants: 1 `.cpuprofile`, no test-file URL in profile nodes. Direct test-file invocation: 1 `.cpuprofile` containing `file:///.../test/direct.test.mjs`. |
| L11 | `node --help` (Node 26) and `.tmp/research/node22/bin/node --help` filtered for test/isolation/coverage flags | Node 26 lists `--experimental-test-isolation, --test-isolation=...`, `--test-forbid-only`, `--test-coverage-include-all`; Node 22 lists only `--experimental-test-isolation=...` and lacks the other two (invoking them returns exit 9 in L6). |

## Primary sources

- [D22-test] — Node.js v22.24.0 Test runner (https://nodejs.org/docs/latest-v22.x/api/test.html)
- [D22-cli] — Node.js v22.24.0 Command-line API (https://nodejs.org/docs/latest-v22.x/api/cli.html)
- [D22-assert] — Node.js v22.24.0 Assertion testing (https://nodejs.org/docs/latest-v22.x/api/assert.html)
- [D22-perf] — Node.js v22.24.0 Performance measurement APIs (https://nodejs.org/docs/latest-v22.x/api/perf_hooks.html)
- [D26-test] — Node.js v26.x (docs v26.15.1) Test runner (https://nodejs.org/docs/latest-v26.x/api/test.html)
- [D26-cli] — Node.js v26.x (docs v26.15.1) Command-line API (https://nodejs.org/docs/latest-v26.x/api/cli.html)
- [D26-assert] — Node.js v26.x Assertion testing (https://nodejs.org/docs/latest-v26.x/api/assert.html)
- [D26-perf] — Node.js v26.x Performance measurement APIs (https://nodejs.org/docs/latest-v26.x/api/perf_hooks.html)
- Local Node 22 binary: https://nodejs.org/dist/v22.24.0/node-v22.24.0-linux-arm64.tar.xz
- Repository files: `tests/run.sh`, `tests/lib.sh`, `.github/actions/verify/action.yml`, `.github/workflows/verify.yml`, `.devcontainer/devcontainer.json`, `justfile`.

[D22-test]: https://nodejs.org/docs/latest-v22.x/api/test.html
[D22-cli]: https://nodejs.org/docs/latest-v22.x/api/cli.html
[D22-assert]: https://nodejs.org/docs/latest-v22.x/api/assert.html
[D22-perf]: https://nodejs.org/docs/latest-v22.x/api/perf_hooks.html
[D26-test]: https://nodejs.org/docs/latest-v26.x/api/test.html
[D26-cli]: https://nodejs.org/docs/latest-v26.x/api/cli.html
[D26-assert]: https://nodejs.org/docs/latest-v26.x/api/assert.html
[D26-perf]: https://nodejs.org/docs/latest-v26.x/api/perf_hooks.html
