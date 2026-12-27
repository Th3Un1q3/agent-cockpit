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
node <skill-dir>/scripts/render-review.mjs render \
  --piece <piece.md> --bundle <bundle-dir> [--out <bundle-dir>/review.html] [--check]
node <skill-dir>/scripts/render-review.mjs import \
  --bundle <bundle-dir> --file <reactions-export.json>
```

- `render` — deterministic, offline, no dependencies. Writes **only** the
  output HTML. Hard-errors (exit 2, nothing written) on duplicate IDs or
  malformed/missing required fields; stale anchors are warnings, not
  failures. `--check` validates and reports orphans without writing.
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
- **Selection bar** — selecting text in the Piece enables a comment box
  (anchored by the exact quote) and one button per Pass in the Brief's
  stack (`@unslop on selection`, …); with no Brief stack, the buttons
  default to `unslop` + `informational`. A Pass request never edits: it
  exports a request the Editor answers with a focused Guardian Round whose
  output is suggested Alternatives.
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

The human hands the file back in chat; chat Reactions are equally valid and
enter the trace the same way. Browser state never writes back to the Piece
or Bundle directly.
