# Writing

The language for collaborative prose writing in which a **Critic**, an **Editor**, and a human jointly carry a **Piece** from **Brief** to completion, with a complete **Trace** of how it got there.

## Language

**Piece**:
A substantive prose document being written, revised, or critiqued, carrying one **Brief** and one **Bundle**. A **Piece** has successive versions; *draft* names a version, not the whole.
_Avoid_: Document, article, draft

**Bundle**:
The set of artefacts that record a **Piece**'s making — its **Brief**, **Comments**, **Reactions**, **Diffs**, versions, and generated views — kept for the **Piece**. The **Bundle** is the record, never the **Piece** itself.
_Avoid_: Folder, workspace, project

**Brief**:
The agreed record of a **Piece**'s purpose, audience, takeaway, constraints, and **Passes**, settled before drafting. The **Critic** judges the **Piece** against the **Brief**.
_Avoid_: Spec, prompt

**Critic**:
The role that diagnoses a **Piece** against its **Brief** and rubric, independently of the drafting conversation, and emits **Comments** without rewriting it.
_Avoid_: Reviewer, judge

**Editor**:
The role that revises a **Piece** by applying dispositioned **Comments**, with minimal changes and the author's voice intact in the **Trace**.
_Avoid_: Author, reviser

**Guardian**:
A **Critic** embodying one responsibility for a **Piece** — such as anti-slop, style, voice, or key-message fidelity — commenting from that perspective and validating its own **Comments**' application, without editing the **Piece**.
_Avoid_: Agent, checker

**Swarm**:
The set of **Guardians** convened for one round of work on a **Piece**, each asked independently for its perspective before the **Editor** decides what to apply.
_Avoid_: Panel, crowd, team

**Comment**:
An anchored observation on a **Piece** — a quoted location, a dimension, and evidence — awaiting a **Reaction**. **Comments** come from the **Critic** and from the human.
_Avoid_: Finding, note

**Thread**:
A **Comment** together with its **Alternatives**, **Reactions**, and validation verdicts, presented inline at the **Annotation**'s quoted span.
_Avoid_: Card, panel

**Annotation**:
A **Comment** as presented in a review view, pointed at the exact quoted span of the **Piece** it concerns.
_Avoid_: Highlight, note

**Reaction**:
The recorded response to a **Comment** or **Alternative**: accept, reject, modify, or defer, by the human or the **Editor**, with its reason where one was given.
_Avoid_: Disposition, verdict

**Diff**:
The recorded change between two versions of a **Piece**, linked to the **Comment**, **Alternative**, or human instruction that caused it.
_Avoid_: Patch, edit

**Trace**:
The complete auditable record of a **Piece**'s making: **Brief** decisions, versions and their **Diffs**, all **Comments**, **Reactions** and Guardian validations, **Alternatives** offered, **Passes** applied, and checkpoint outcomes.
_Avoid_: Transcript, audit log, history

**Alternative**:
One of several offered rewrites or variants for a **Focus**, each with its trade-off stated. Unchosen **Alternatives** remain in the **Trace**.
_Avoid_: Option, variant

**Focus**:
The span or aspect of a **Piece** singled out for concentrated attention, from a phrase to the outline's ordering.
_Avoid_: Selection, scope

**Source**:
Material approved into a **Piece**'s **Brief** source list, with its provenance recorded, that may ground claims in the **Piece**.
_Avoid_: Reference, material

**Discovery**:
The stage that generates and refines **Angles** and the material they need, before the **Brief** locks or when a **Piece** is stuck.
_Avoid_: Brainstorming, exploration

**Idea**:
A raw candidate proposition found in **Sources** or raised in discussion, before it is shaped into an **Angle**. An **Idea** quotes the fragment it came from, or is marked speculative.
_Avoid_: Concept, theme

**Angle**:
A candidate presentation approach for a **Piece** — its working thesis, structure, and voice stance — offered for the human to pick, hybridise, or reject.
_Avoid_: Option, variant, outline

**Explorer**:
A temporary subagent convened for **Discovery** to generate **Ideas** and **Angles** from one assigned perspective, blind to any draft and to **Taste**.
_Avoid_: Brainstormer, muse

**Skeptic**:
A temporary **Critic** convened for **Discovery** that marks **Ideas** and **Angles** which should not proceed as stated, naming a material defect with evidence; its criteria are illustrative, never a closed list.
_Avoid_: Devil's advocate, challenger

**Pass**:
A reusable declarative instruction pack — a transform, a lens, or a style profile — composed into a **Brief** and embodied by a **Guardian** in the **Swarm**.
_Avoid_: Plugin, preset

**Taste**:
Durable writing preferences distilled from motivated **Reactions**, confirmed by the human, and applied advisedly to future **Pieces**; a **Pin** within it binds until the human names a deviation.
_Avoid_: Style, memory

**Round**:
One pass in which an artefact is criticised, the **Comments** are addressed, and the **Guardians** double-check their own **Comments**' application. Another **Round** happens only while material **Comments** remain or the human asks for one.
_Avoid_: Loop, gate, iteration

**Pin**:
The strengthening of a **Taste** item that marks it human-owned and permanent: it does not decay or get overwritten, and deviating from it requires an explicit **Reaction** naming it.
_Avoid_: Lock, bookmark

**Checkpoint**:
A point where the human decides: the **Brief**, major **Comment** adjudication, or final sign-off.
_Avoid_: Gate, approval step
