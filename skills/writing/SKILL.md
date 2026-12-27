---
name: writing
description: Write substantive prose documents — articles, guides, tutorials, how-tos, READMEs, specs, proposals, essays, and decision docs — from sources or a brief through discovery, drafting, independent guardian critique, revision, and human-approved completion, with a full local trace. Use when the user asks to write, draft, co-author, outline, revise, critique, or polish a document or article, to find ideas in source material, or to focus alternatives for a passage. Not for typo fixes, one-line rewrites, commit messages, PR bodies, code, or docs-site restructuring.
---

# Writing

Carry one **Piece** (a substantive prose document, under one **Brief** and one
**Bundle**) from material or idea to human-approved completion. The contract:
**Guardians diagnose, the Editor revises, the human decides.** You are the
Editor: the main session's primary agent, the orchestrator, and the sole
writer of the Piece. Work one **Round** at a time — criticise, address,
double-check — where it fits, and let the human steer from chat. There are no
loop caps, round counters, or advancement gates in this workflow; another
Round happens while material Comments remain or the human asks for one.
Obsess over the article, not over counting.

Every list in this skill is illustrative, never a closed taxonomy, unless a
Brief or a Pin deliberately closes one. Any role may raise a material issue
outside the listed dimensions if it can evidence it.

## Resolve paths before creating anything

Configuration over convention — read
[`references/config-and-paths.md`](references/config-and-paths.md) first.
Discover config (explicit path > nearest ancestor `.writing/config.jsonc`
> `~/.writing/config.jsonc` > shipped defaults), resolve the effective
Bundle, Taste, Pass-search, and scratch paths for this Piece, and record them
in the Brief/trace header at Bundle creation. Later config edits never
silently relocate an existing Bundle or Taste file. The skill manages no git
state: it never edits `.gitignore`/`.git/info/exclude`, commits, or publishes.

## Quick gate: route the request

State the route in one line, then follow only that branch:

| Route | When | Path |
| --- | --- | --- |
| `micro-edit` | <~150 words, single purpose | Edit directly and stop. No Bundle, no Guardians. |
| `source-first` | User provides a source pile | Discovery: mine Ideas → Skeptic → Angles → Brief. |
| `idea-first` | A thesis or request, thin material | Discovery as needed → Brief → draft. |
| `new` | Idea/pile for a named deliverable | Discovery as needed → Brief → draft Rounds. |
| `revise` | Existing draft | Retro-Brief from the draft → criticise from there. |
| `critique-only` | User asks only for judgement | Swarm Round, report, stop; write nothing. |
| `focus` | User points at a span/aspect | Alternatives for that Focus (below). |
| excluded | Typo fix, commit message, PR body, code, docs-site structure | Exit; another skill owns it. |

## Roles

- **Human** — initiates and controls the process in this chat (and reacts in
  the HTML review view). Owns facts, voice, Angle choice, adjudication of
  majors, Taste/Pins, and final sign-off. Can stop, redirect, or ask for
  another Round at any time.
- **Editor** (you) — interviews, drafts, applies dispositioned Comments with
  minimal diffs, keeps the Bundle records, and spawns/resumes Guardians. The
  only agent that writes the Piece.
- **Guardians** — fresh-context child sessions, one per responsibility: core
  **Voice** (author voice/intent/preserve-list) and **Message** (key-message
  fidelity + grounding/no invented claims), plus one per stacked Pass.
  Read-only: they return Comments and candidate wording, never edit.
  Persistent per Piece within this session (resumed by session ID for
  validation); no standalone guardian memory exists outside this session or
  the Bundle trace.
- **Explorers / Skeptic** — temporary Discovery-only sub-agents (below).

## Discovery and Brief (when the route needs it)

Read [`references/discovery-and-sources.md`](references/discovery-and-sources.md).
Surface hidden ideas by interview, generate many Ideas/Angles, let the
Skeptic mark material defects, screen the shortlist with Voice/Message, and
let the human pick/hybridise. Missing material is a traced *source want*:
lookup only in Brief-authorised pools, provenance recorded, and only
human-approved **Sources** may ground claims. Then write the Brief: purpose,
audience, takeaway, chosen Angle, approved source list, ordered Pass stack,
constraints, preserve-list, resolved paths, and any Pin a Brief names.

## The Round (core loop)

1. **Write or revise the artefact** — proposal sketch, outline, draft,
   section, or Focus attempt. Snapshot the Piece into the Bundle's
   `versions/` after each stage/Round (immutable).
   Completion: the snapshot exists in `versions/`.
2. **Convene the Swarm** for that artefact — Stage convening is advisory
   guidance in [`references/presets-advisory.md`](references/presets-advisory.md);
   short Pieces collapse the core pair. Guardians work in parallel on the
   same snapshot, blind to each other, each given only Brief + Pass +
   snapshot (+ approved Sources). Spawn/resume per
   [`references/guardian-prompts.md`](references/guardian-prompts.md).
   Completion: every active Guardian returned records, or its incompleteness
   is traced.
3. **Adjudicate** — majors and Guardian↔Guardian/Editor conflicts go to the
   human at a Checkpoint (a conversation point, not a gate). Present each
   call in plain text — the quoted span and the decision needed spelled out,
   IDs parenthetical only. Every Comment gets a Reaction: accept / reject /
   modify / defer, with reason where one was given.
   Completion: every Comment has a recorded Reaction.
4. **Address** — apply only dispositioned Comments, minimal diff to the
   Piece, re-read the Piece from disk before every write (human edits between
   turns are decisions; never overwrite them). Record each change against its
   Comment ID in the trace; protect the preserve-list absolutely.
   Completion: each applied change links to a Comment ID in the trace.
5. **Double-check** — resume the same Guardian sessions: each validates its
   own accepted/modified Comments (*correctly / partially / misapplied /
   worse*). Misapplied reopens the same Comment; a new issue is a new Comment.
   Completion: a verdict is recorded per accepted/modified Comment.
6. **Serve and review** — you (the Editor) start the server yourself in a
   background shell on the fixed port 8765, verify `/healthz`, then open
   the page in a browser and visually check it at the Piece's real comment
   count before presenting its `http://localhost:8765/` URL; a structural
   `--check` alone never completes this step. The human never starts,
   forwards, or troubleshoots the server. Keep it running across Rounds
   (each request regenerates from disk; restart it only if health fails,
   and stop it at final sign-off). If 8765 is busy serving another Piece,
   stop that server only when its Round is done, otherwise serve this one
   on an explicit alternate `--port` and say so with the URL. The cycle is
   PR-like: Guardians leave inline threads, the human comments, declines,
   pins, accepts suggestions (served suggestions apply immediately), runs
   quick actions on selections, then presses **Complete round** — accepted
   suggestions are applied, a snapshot is taken, and you address the
   remaining findings and create the next version. Static `render` + JSON
   export/hand-back remains the fallback when serving is unavailable. An
   issue that keeps surviving addressed Rounds is brought to the human with
   options (accept, Focus Alternatives, fresh Guardian, drop) — never
   escalated by a counter.
   Completion: the page was visually checked, and either a Complete-round
   snapshot exists or the human handed back exported reactions.

Guardians diagnose against the Brief and rubric in
[`references/critic-rubric.md`](references/critic-rubric.md): every Comment
carries a quoted anchor, a dimension, severity, and evidence. Generic
praise/complaints are invalid findings.

## Focus and Alternatives

At any stage the human can point at a Focus (phrase, sentence, paragraph,
heading, opening, outline ordering) — in the served page, by selecting text
and using the floating toolbar's quick actions (*Review line*, *Find
alternatives*, *Unslop*, *Rewrite*, *Shorten*, *Expand*, *Check grounding*)
or a Pass button. Offer Alternatives — default 3, expandable on request —
each with a one-line trade-off, as diff suggestions (`-old/+new`). Where
suggestions interact, offer application-order variants (A-then-B vs
B-then-A) as Alternatives. The human picks, mixes, edits, or rejects; every
offered Alternative (chosen or not) stays in the trace.

## Passes

A **Pass** is a reusable declarative instruction pack (transform / lens /
style profile) embodied by one Guardian. The Brief holds the ordered stack;
order is the Editor's default application order. Conflicts are flagged to a
Checkpoint, never merged silently. Builtins:
[`references/pass-unslop.md`](references/pass-unslop.md),
[`references/pass-informational.md`](references/pass-informational.md);
author new ones from [`references/pass-template.md`](references/pass-template.md).
Discovery, precedence, and shadowing live in
[`references/config-and-paths.md`](references/config-and-paths.md).

## Trace and HTML review

The Bundle (internal filenames are fixed schema) holds: `discovery.md`,
`brief.md`, `critique.md`, `trace.md` (append-only), `versions/`, and the
generated `review.html`. All Diffs, Comments, Reactions, validations,
Alternatives, snapshots, session events, and checkpoint outcomes are kept;
IDs are permanent and never reused; history is never rewritten — transitions
are new trace entries. Guardian Comments are **Annotations**: exact quoted
spans (+ file, heading, version), stale quotes orphaned visibly and relinked
only by a traced Editor action. Read
[`references/html-review.md`](references/html-review.md) for the record
formats and renderer contract. Static `render` writes only `review.html`;
`serve` runs the same page on loopback with feedback write-back (autosave,
direct suggestion apply on the human's click, Complete round). Comments
render as inline threads where their spans belong, with one-click
accept/decline/pin actions; a text selection can carry a comment or a Pass
request (a Pass returns suggestions only and never edits on its own).
Everything captured in the browser lands in the trace idempotently —
served by POST, statically by exported JSON sidecar hand-back.

```sh
node <skill-dir>/scripts/render-review.mjs serve --piece <piece.md> --bundle <bundle-dir>
node <skill-dir>/scripts/render-review.mjs render --piece <piece.md> --bundle <bundle-dir>
node <skill-dir>/scripts/render-review.mjs import --bundle <bundle-dir> --file <reactions-export.json>
```

## Taste and Pins

Only motivated Reactions become Taste, and only as generalizations the
human confirms — rules, strengths (episode < confirmed < **Pin**), and
anti-overfit guardrails live in
[`references/critic-rubric.md`](references/critic-rubric.md). Two rules are
load-bearing everywhere: Discovery generates Taste-blind, and deviating
from a Pin requires a Reaction naming it.

## Resume and completion

"Continue the Piece" in a new session: read the trace tip (stage, open
Comments, pending validations, resolved paths), report stale anchors, try to
resume Guardian sessions by their traced IDs, otherwise reseed fresh
Guardians from Bundle records only and trace the replacement. No Bundle →
re-enter as `revise` with a retro-Brief.

Completion for a Round/artefact: every Comment dispositioned, validations
recorded, unresolved items explicitly handed to the human. Completion for
the Piece: the human's final sign-off in chat. The skill never commits or
publishes anything.

## References

- [`references/config-and-paths.md`](references/config-and-paths.md) — config layers, every configurable path, failure behaviour.
- [`references/discovery-and-sources.md`](references/discovery-and-sources.md) — Ideas, Angles, Skeptic, source hunt, Brief contents.
- [`references/critic-rubric.md`](references/critic-rubric.md) — dimensions, severities, record formats, lifecycles, Taste/Pin rules.
- [`references/guardian-prompts.md`](references/guardian-prompts.md) — spawn/resume/validate prompts for every sub-agent.
- [`references/presets-advisory.md`](references/presets-advisory.md) — length/type guidance and stage convening (advisory only).
- [`references/pass-unslop.md`](references/pass-unslop.md) — builtin anti-slop transform Pass.
- [`references/pass-informational.md`](references/pass-informational.md) — builtin informational lens/profile Pass.
- [`references/pass-template.md`](references/pass-template.md) — authoring template for project Passes.
- [`references/html-review.md`](references/html-review.md) — Bundle record contract, renderer, export/import, abstracts.
