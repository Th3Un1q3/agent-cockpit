# HTML review view and renderer contract

`review.html` is a generated projection of the Bundle — never a source of
truth and never hand-edited. Markdown records are canonical; the renderer
derives everything else.

## Inputs the renderer parses

- The Piece file (source of truth for the reading pane).
- `critique.md` — Comments, Alternatives, validation verdicts, in the
  field-block format of [`critic-rubric.md`](critic-rubric.md).
- `trace.md` — Reactions (shown for context) and session/checkpoint events.
- `versions/` snapshots — consecutive pairs produce the Diffs abstract and
  the versions timeline.

Guardian Comments are **Annotations**: each is anchored by its exact quoted
span, with file + heading + snapshot context. A quote that no longer exists
in the current Piece is not dropped — it renders in an **orphans** section,
linked to its origin version, until the Editor relinks it by a traced
action. Repeated quotes disambiguate by `anchor-occurrence` (default: first
unclaimed occurrence).

## Commands

```sh
node <skill-dir>/scripts/render-review.mjs serve \
  --piece <piece.md> --bundle <bundle-dir> [--port N]
node <skill-dir>/scripts/render-review.mjs render \
  --piece <piece.md> --bundle <bundle-dir> [--out <bundle-dir>/review.html] [--check]
node <skill-dir>/scripts/render-review.mjs import \
  --bundle <bundle-dir> --file <reactions-export.json>
```

- `render` — deterministic, offline, no dependencies. Writes **only** the
  output HTML. Hard-errors (exit 2, nothing written) on duplicate IDs or
  malformed/missing required fields; stale anchors are warnings, not
  failures. `--check` validates and reports orphans without writing.
- `serve` — the same page over loopback HTTP (Node built-ins only, fixed
  port 8765 by default, `127.0.0.1` bind; the agent starts it in the
  background and owns its lifecycle — see SKILL.md step 6). The page is regenerated per request
  from disk; a per-run token is embedded only in the served copy. Routes:
  `GET /` the page, `GET /healthz`, `POST /reactions` (token + JSON →
  the same fingerprinted import, autosaved by the page on every action),
  `POST /apply-suggestion` (applies one accepted Alternative's exact
  replacement to its anchored span in the Piece and traces it; idempotent
  per Alternative), `POST /complete-round` (imports the payload, applies
  every accepted suggestion not yet applied, snapshots the Piece to
  `versions/vNNN-complete-round.md`, and traces the completion). The agent
  stops it at final sign-off. Port 8765 ships in this template's
  `forwardPorts`, so the host browser reaches it directly; elsewhere,
  auto-forward or the Ports view provides the forward.
- `import` — appends the browser-exported entries to `trace.md` as new
  Reactions, Pass requests, and selection comments, each with a content
  fingerprint. It rewrites nothing else — status transitions *are* the new
  trace entries, and the Editor reflects them in `critique.md` when
  addressing. Idempotent: re-importing the same file adds nothing (exports
  in the pre-pin shape keep their original fingerprints). Never touches
  the Piece. A `pin: true` Reaction records the human's Pin intent; turning
  it into a Taste entry stays an Editor action at a Checkpoint.

## The HTML view

One offline file with inline CSS/JS. The leading word is **inline**: judge
the text where it sits, PR-review style.

- **Inline threads** — the rendered Piece with a collapsed thread directly
  under the block each quoted anchor belongs to. By default only the latest
  Round's actionable Comments (open/reopened) are shown; accepted/applied
  history from earlier Rounds is filtered out behind the header controls
  (Round selector + "Show accepted/applied") — filtered, never deleted.
  One-click actions
  (**Accept suggestion**, **Decline**, **Pin**, **Comment**) sit on the
  thread head; expanding shows Evidence, Suggested change, validation
  verdicts, each Alternative as a `-old/+new` diff with its trade-off, and
  fields for the human's own suggestion, reason, and comment. Clicking a
  highlighted span opens its thread(s).
- **Floating selection toolbar** — selecting text in the Piece floats a
  toolbar at the selection (always visible: docked when idle, and it never
  hides while its input is focused — a collapsed document selection keeps
  the last selection): a comment box (anchored by the exact quote),
  one button per Pass in the Brief's stack (`@unslop on selection`, …;
  with no Brief stack, `unslop` + `informational`), and a quick-action
  dropdown (*Review line*, *Find alternatives*, *Unslop*, *Rewrite*,
  *Shorten*, *Expand*, *Check grounding*) run via **Run on selection**.
  A Pass/quick-action request never edits on its own: it records a request
  the Editor answers with a focused Guardian Round returning diff
  suggestions.
- **Complete round** — the header button submits the review (served mode):
  accepted suggestions apply, a snapshot is taken, and the trace records
  the completion for the Editor to address the remaining findings and
  validate. Statically, the button explains the fallback instead.
- **Abstracts** — collapsed digests after the Piece: annotations (grouped
  counts/lists linking to threads), Diffs (per-version-pair changes),
  versions timeline, Trace Reactions.
- **Orphans** — stale-anchored Comments awaiting relink.

Presenting the page to the human completes only after it has been opened
in a browser and visually checked at the Piece's real comment count — a
structural `--check` validates records, not readability.

Export downloads one JSON sidecar, no server involved:

```json
{
  "schemaVersion": 1,
  "piece": "guide-x.md",
  "reactions": [
    { "target": "C-001", "decision": "accept", "alternativeId": "A-001",
      "pin": true, "reason": "readers hit this term cold", "comment": "",
      "suggestion": "" }
  ],
  "passRequests": [
    { "pass": "unslop", "quote": "exact selected text", "heading": "Usage" }
  ],
  "selectionComments": [
    { "quote": "exact selected text", "heading": "Usage",
      "comment": "section opening buries the takeaway" }
  ]
}
```

Served, every action autosaves by POST (same payload, idempotent import)
and **Accept suggestion** applies that exact replacement immediately;
statically, the human hands the exported file back in chat and the Editor
imports it. Chat Reactions are equally valid either way.
