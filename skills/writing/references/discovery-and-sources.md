# Discovery, Sources, and the Brief

Discovery is first-class, not a fallback: it runs when the route is
source-first or idea-first (and re-enters at any Focus/Checkpoint when the
Piece is stuck). Its job is creative, not guardrail-only — find approaches
and hidden ideas for presenting the topic, *then* screen them.

## Flow

1. **Interview** (Editor ↔ human): surface what the human actually thinks —
   what surprised them, what the reader currently gets wrong, what they would
   say aloud. Fragments from this belong in `discovery.md`.
2. **Generate** (Explorers): temporary sub-agents, one assigned perspective
   each (contrarian, reader-first, narrative, plain-exposition, … —
   illustrative), blind to any draft and to Taste. In source-first entry
   they *mine the pile* for **Ideas** present in the sources; in idea-first
   entry they *propose* Angles. Raw generation stays Taste-blind.
3. **Skeptic screen**: a temporary Discovery critic reads every Idea/Angle
   before shortlisting (prompts in
   [`guardian-prompts.md`](guardian-prompts.md)). It marks anything that
   should not proceed as stated — a criterion named in free vocabulary, with
   evidence and a salvage route. Illustrative dimensions: support in
   sources, handling of complexity/objections, takeaway value for the
   audience, coherence, distinctness, feasibility, factual risk. The list
   is open; a mark without evidence is invalid.
4. **Shortlist**: the Editor clusters/refines survivors into 2–3 **Angles**.
   Voice and Message Guardians pre-screen the shortlist; Taste/Pin conflicts
   are shown as trade-offs, never used to filter raw generation.
5. **Human chooses**: pick, hybridise, or send it back. No Angle enters the
   Brief silently.

## Records (`discovery.md`)

Ideas and Angles are recorded verbatim (unchosen ones stay in the Trace):

```md
## I-001
- provenance: source pile
- source: notes/topic.md
- quote: "the exact supporting fragment"
- status: raw | shaped | dropped | speculative

## AN-001
- status: raw | shortlisted | chosen | hybridised | rejected | deferred
- thesis: one sentence
- structure: sketch of sections/beats
- voice-stance: how the author shows up
- from-ideas: I-001, I-004
- screening: Voice ✓ · Message ✓ · Taste conflicts: none | named items
```

Every Idea either quotes its supporting fragment or is marked
`speculative` — a legitimate creative input the human knowingly adopts, never
a silent invention. Skeptic marks are recorded against the Idea/Angle ID:
criterion (open vocabulary), evidence, suggested severity, salvage
(source-hunt it · narrow it · merge it · drop it).

## Source hunt

When an Angle or draft needs material the pile lacks, record a *source
want*: the claim/question it would ground, why it is needed, the ideal
source type. Lookup happens only in pools the Brief authorises (the human's
dropped files/links, this repo, the web). Present candidates with
provenance (path or URL); the human's own dropped source jumps the queue.
Only **approved** Sources enter the Brief's source list, and only approved
Sources may ground claims — the Message Guardian flags any claim resting on
missing or unapproved material. Source wants, candidates, and approvals are
trace events.

## The Brief (`brief.md`)

Written before drafting; the Critic's rubric anchor. Contents:

- route, preset guidance actually used, resolved config paths
- chosen Angle (+ hybrid components, if any)
- purpose, audience (+ prerequisites), takeaway
- type guidance (tutorial/how-to/reference/explanation/persuasive/spec…)
- constraints: length/format, voice notes, preserve-list (spans/sections
  the Editor must not change without a human Reaction)
- approved Sources with provenance
- the ordered Pass stack, and any Pin this Brief explicitly names/overrides
- stage/Round notes: explicit skips (`skip reader test — internal memo`)

The Brief is the contract every later Round judges against. Changing it
mid-Piece is a human decision recorded as a trace event, never a silent
Editor edit.
