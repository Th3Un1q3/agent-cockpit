# Critic rubric, record formats, and Taste

## What a Comment is

A Guardian's diagnosis, never a rewrite. Every Comment needs: **location**
(exact quoted span), **dimension**, **severity**, and **evidence**. Generic
praise or complaints are invalid. Dimensions are an open vocabulary —
illustrative axes (support in Sources, Brief conformance, structure,
audience fit, terms grounded before use, voice, clarity, slop) may be
extended by any evidence-backed observation; a Pass may add its own.
No aggregate score is ever computed from severities.

Severities are advisory labels, in the usual order: `P0` blocks the
takeaway or states something false · `P1` material harm to purpose/audience ·
`P2` worth fixing when touched · `P3` taste-level. P0/P1 always reach the
human; lower severities the Editor may disposition with the human's standing
pattern (recorded either way).

## Record formats

`critique.md` holds Comments, Alternatives, and validation verdicts in
exactly the field-block format below — the renderer parses these fields, so
keep keys verbatim. IDs are permanent and never reused.

```md
## C-001
- guardian: Message
- pass: core
- round: 1
- severity: P1
- dimension: grounding
- status: open
- anchor-file: guide-x.md
- anchor-heading: Usage
- anchor-quote: "exact text from the Piece"
- anchor-occurrence: 1

### Evidence
Why this fails, citing the Brief/Source/reader effect.

### Suggested change
A fix class ("ground term T before use"), not a rewrite. Candidate wording
belongs in an Alternative.

### A-001 for C-001
- kind: rewrite
- status: offered
- tradeoff: shorter, but drops the caveat

> Candidate replacement text.

### V-001 for C-001
- guardian: Message
- verdict: correctly-applied
- checked-version: versions/v002-round1.md

Evidence the application is (or is not) right.
```

Field notes: `round` is the Round that produced the Comment (recorded by
the Editor on every new Comment; legacy Comments without it fall back to
status-only filtering). The review page defaults to the latest round's
actionable Comments (open/reopened) — accepted/applied history stays in
the trace and behind the page's filter controls, never deleted.
`anchor-quote` is a JSON string (the renderer's parser
JSON-decodes a quoted value, else uses the raw text). `anchor-occurrence`
is optional (1-based; default: first unclaimed occurrence). Standalone
Focus Alternatives skip the Comment heading and carry `focus: <label>`
plus their own `anchor-quote`. `kind` is open vocabulary (`rewrite`,
`order-variant`, `angle`, …). An Alternative's candidate text is either a
blockquote (legacy) or a fenced ```diff suggestion block — prefer the diff
form; the renderer reconstructs the candidate from its `+`/context lines
and renders every suggestion as a unified diff.

`trace.md` is append-only. Reactions and events look like:

```md
## R-001
- actor: human
- target: C-001
- decision: accept
- reason: readers hit this term cold in testing
- source: chat

## R-002
- actor: Editor
- target: C-001
- decision: applied
- diff: versions/v001-outline.md → versions/v002-round1.md
```

## Lifecycles

- **Comment:** `open → accepted | modified | rejected | deferred` (Reaction)
  `→ applied` (Diff) `→ validated | reopened` (validation verdict);
  `orphaned` is a side-state when its quote vanishes (Editor relinks by a
  traced action or the human closes it). No Comment disappears: every one
  ends dispositioned, validated, or explicitly handed to the human open.
- **Alternative:** `offered → chosen | mixed | edited | rejected`.
- **Angle:** `raw → shortlisted → chosen | hybridised | rejected | deferred`.
- **Validation:** `correctly-applied | partially | misapplied | worse`.
  Misapplied/worse reopens its Comment; a brand-new issue is a new Comment.

## Taste and Pins

Taste is a visible Markdown file at the configured Taste path — never hidden
agent memory. Strengths, weakest to strongest: **episode** (a single
motivated Reaction, kept only in its Bundle trace) < **confirmed** (a
generalization the human confirmed) < **Pin** (explicitly human-owned).

Learning rule: a silent accept teaches nothing. Only a motivated Reaction —
a reason given, or "remember this" — may become Taste, and only as a
candidate generalization the Editor drafts at a Checkpoint ("rejects
throat-clearing openings *because* they bury the takeaway") that the human
confirms, edits, or rejects. Entry shape:

```md
## T-001
- strength: confirmed | pinned
- scope: this-piece | genre | project | everywhere
- reaction: R-001 (bundle/guide-x.writing/trace.md)
- because: the reason the human gave
- since: 2026-12-27
Rejects throat-clearing openings.
```

Guardrails against overfitting: Taste is advisory — watch-fors to flag
repeats, not bans; the current Brief overrides unpinned Taste; a deliberate
deviation with a recorded reason is allowed and may itself become a
candidate generalization; contradictory motivated Reactions are flagged for
clarification, never silently overwritten; Pins never decay or expire, are
deviated from only by a Reaction naming them, and are pinned/unpinned/edited
only by the human. Explorers generate Taste-blind; Taste and Pins surface
only when screening shortlists or reviewing drafts.
