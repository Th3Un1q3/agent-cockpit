# A writing skill with critic–editor–human loops

Research date: 2026-12-27. Targets: a future authored prose-writing skill
(`skills/<name>/SKILL.md` local conventions in this repo), the Agent Skills
specification and Anthropic/OpenCode skill and subagent documentation,
first-party prior-art writing skills, and peer-reviewed/arXiv research on
LLM self-refinement, self-correction, multi-agent debate, and LLM-as-judge.
Repository files are cited by path; installed third-party skills under
`.agents/skills/` were read as prior art and are not edited by this research.

Citation keys (`[SKILL-SPEC]`, `[SELF-REFINE]`, …) link to
[Primary sources](#primary-sources), which appears before the final proposed
design so the design can be handed to its author as the last section. Items
marked **unverified** were not checked against a primary source in this
session and are not load-bearing.

## Verdict

- **Build one model-invoked skill, not a suite.** Name it `writing`; one
  entrypoint that routes internally by mode/length/type. This matches this
  repo's settled shape: ADR 0003 rejects splitting one capability into
  multiple model-invoked skills (each new `description` is permanent context
  load) and rejected user-invoked routers for skills that must fire on their
  own (`docs/adr/0003-modular-authored-skills.md`). The easy interface is:
  the human says "write / draft / revise this" in normal language; the skill
  infers the mode and asks only what it cannot infer.
- **Process shape: brief → (explore) → outline → draft → critic → adjudicate
  → revise → polish → reader test → final human sign-off**, with the
  critic–revise loop capped (default: 1 loop for short pieces, 2 for standard,
  per-section-lite for long). This is Anthropic's official `doc-coauthoring`
  flow (context gathering → section-by-section refinement → fresh-reader
  testing) [DOC-COAUTHOR] hardened with the stop rules the self-correction
  literature demands (below).
- **Roles must be separated by context, not just by prompt labels.** The
  critic is a *fresh subagent* (read-only) given only brief + draft +
  sources + rubric — not the drafting conversation, not the editor's
  intentions. OpenCode and Claude Code both run subagents in fresh child
  contexts, and both document read-only reviewer subagents as the pattern
  [OC-AGENTS] [CC-SUBAGENTS]. A same-context "now critique yourself" turn is
  the weakest form and the one the evidence warns against [HUANG].
- **The critic diagnoses against a written constitution, it does not rewrite.**
  The brief (purpose, audience, takeaway, grounded concepts, tone/length
  constraints, source list) is written *before* drafting and becomes the
  critic's rubric anchor — the analogue of Constitutional AI's principle
  list driving self-critique [CAI]. Every finding needs a location, a rubric
  dimension, severity, and evidence; generic praise/complaints are invalid
  findings. The editor (primary agent) then applies the memo with minimal
  diffs and records a disposition per finding; the human adjudicates majors
  and disagreements and owns final sign-off.
- **Evidence is mixed — design for the failure modes, not the headline.**
  Self-Refine reports ~20% average absolute gains from iterative
  self-feedback across seven tasks [SELF-REFINE], but intrinsic
  self-correction without external feedback *degrades* reasoning performance
  and flips correct answers to wrong ones [HUANG]. LLM judges match human
  preference surprisingly well (>80% agreement for GPT-4-class judges) yet
  carry position, verbosity, and self-enhancement biases [MT-BENCH], and
  rubric/chain-of-thought judging (G-Eval) still shows bias toward
  LLM-generated text [GEVAL]. Net: use the critic as a *diagnostic memo*, a
  deterministic brief-checklist and a fresh-reader test as external signals,
  cap iterations, and keep a human deciding majors. Do not build a
  multi-agent debating panel by default (see §3).
- **Human interaction budget: at most three checkpoints by default.**
  (1) brief+outline approval, (2) adjudicate the critic memo's major
  findings, (3) final sign-off on a diff/unresolved-issues list. Questions
  are asked in small frontier-style rounds with a recommended default each,
  so "yes" (or silence after stated defaults) accepts the recommendation —
  the pattern of the local `grilling` skill (`.agents/skills/grilling/SKILL.md`).
- **Say what `writing` is not.** It is for substantive prose documents
  (articles, guides/tutorials/how-tos, READMEs, specs, proposals, essays,
  decision docs). It must not fire for typo fixes, one-line rewrites,
  commit messages (owned by `conventional-commit`), PR bodies (owned
  locally by the installed `pr` skill), code, or docs-site architecture
  (owned locally by the installed `perfect-docs`). The `description` field
  carries both the "use when" branches and these exclusions.
- **Author it lean and test it like other authored skills here:** small
  `SKILL.md` (<500 lines, every invocation needs the state machine + gates),
  branch-only detail in `references/*.md` linked one level deep (enforced by
  `tests/conformance.test.mjs`), no scripts in v1, a `catalog.md` row, and a
  2–3-case with/without-skill eval before trusting it. The full blueprint is
  the [final section](#final-section-concrete-proposed-design-for-this-repo).

## Repository constraints this skill must obey

- Authored skills live at `skills/<name>/SKILL.md`; `opencode.jsonc` registers
  `"skills": ["./skills"]` so they are discoverable in this repo, they are
  offered to consumers via `just skills add <name>`, and they are *excluded*
  from the `just dist` payload (`docs/design-constraints.md` decisions 2–3,
  9). A new authored skill therefore needs: the skill tree, one row in the
  "Offered to consumers" table of `catalog.md` (the test in
  `tests/skills.test.mjs` pins the two current names there; a new skill
  should extend that pin), and nothing in `src/` (generated, never hand-edited).
- ADR 0003: "a small model-invoked `SKILL.md` entrypoint that carries the
  path every invocation needs and routes branch-only workflows to sibling
  `references/*.md` files; scripts and shipped policy defaults remain the
  single sources of truth" (`docs/adr/0003-modular-authored-skills.md`).
  `tests/conformance.test.mjs` mechanically enforces two halves of this:
  every `references/*.md` file must be linked from `SKILL.md`, and every
  link in `SKILL.md` must resolve. References must be one level deep
  [SKILL-SPEC] [ANTH-BEST].
- Local exemplars: `conventional-commit` is commit-path-first with a read-only
  quick gate and disclosed setup only when the gate reports actions
  (`skills/conventional-commit/SKILL.md`); `manage-skills` keeps ownership and
  a task router in `SKILL.md` with one reference per command family
  (`skills/manage-skills/SKILL.md`). The writing skill should copy that split:
  router + gates inline, rubric/presets/prompt-templates disclosed.
- The repo's own research convention (this file's shape) is the one used by
  `docs/research/skill-evaluations-issue-23.md` and
  `docs/research/node-test-runner-performance-and-coverage.md`: header with
  date and targets, verdict, detailed sections, keyed primary sources.
- No model is pinned in `opencode.jsonc` (`docs/design-constraints.md`
  decision 6), so the skill must not name a specific critic model; it runs
  in whatever harness/model the session has, and evals must record the model
  actually used.

## 1. Scope: which writing this process serves

### 1.1 Document range

The full draft → critique → revise process pays for itself only when the
piece is long enough or consequential enough that structure, grounding, or
factual risk can go wrong. Recommended range, by preset (§6.3):

| Preset | Length / shape | Examples | Process weight |
| --- | --- | --- | --- |
| short | < ~800 words, linear | memo, announcement, README section, short blog post, release-notes prose | brief defaults inline; outline = 3–5 bullets shown once; one critic pass; one human final look |
| standard | ~800–3,000 words, multi-section | article, guide, spec, proposal, essay, decision doc | full state machine; section-by-section drafting optional; fresh critic; reader test for factual/high-stakes pieces |
| long | > ~3,000 words or multi-file | book chapter, docs section, large spec/RFC, course material | section-by-section (never "write ahead"); per-section critic-lite; whole-doc critic + reader test at the end; resumable brief |

### 1.2 Where it should not apply (hard exclusions)

- **Micro-edits**: typo/grammar/one-sentence rewrites, formatting. The loop's
  fixed cost (brief, memo, checkpoints) exceeds the value; a direct edit is
  the process. Trigger guard belongs in the `description` and in a quick
  gate inside `SKILL.md` ("if the change is < ~150 words and single-purpose,
  edit directly and stop").
- **Commit messages** — owned by `skills/conventional-commit/SKILL.md`.
- **Code comments/docstrings as code changes** — drafting prose *about* code
  is in scope; editing code is not this skill's job.
- **Docs-site architecture** (information architecture, coverage of every
  export, redirects) — locally owned by the installed `perfect-docs`
  (`.agents/skills/perfect-docs/SKILL.md`); this skill may *write a page*
  within such a site but must not restructure the site.
- **Drafting for publication/send**: the skill ends at human sign-off. No
  committing, publishing, or sending unless the human separately asks;
  completion of the loop is not authorization to ship.

### 1.3 Explore before exploit

Two installed local skills frame the front of the process and should be
absorbed as *modes*, not duplicated as separate authored skills:

- `writing-fragments` (`.agents/skills/writing-fragments/SKILL.md`) is pure
  *explore*: mine fragments with no structure yet; committing is a separate
  step. Its valuable fragment is the "leading word" a whole piece can hang on.
- `writing-shape` and `writing-beats` (`.agents/skills/writing-shape/SKILL.md`,
  `.agents/skills/writing-beats/SKILL.md`) are *exploit*: the pile is fixed;
  shape it paragraph-by-paragraph / beat-by-beat, choosing among 2–3 candidate
  openings/next beats at each step, appending to the article file immediately,
  re-reading the file from disk before every write, and preserving user edits
  absolutely.

So the authored skill's first routing decision is: *is there a pile and a
thesis?* If not, run a short explore mode (fragments + grilling-lite, §6.1)
before any outline exists. If yes, skip straight to shaping. Forcing an
outline onto an unexplored idea is a named failure mode in both local skills.

## 2. Critic–editor–human loops: what the evidence supports

### 2.1 Self-refinement helps sometimes, from structured feedback

Self-Refine [SELF-REFINE] generates an initial output, then has the *same*
LLM produce feedback and refine iteratively, with no training. Across seven
tasks (dialogue, math, code, etc.) with GPT-3.5/ChatGPT/GPT-4, outputs were
preferred by humans and automatic metrics over one-step generation, improving
~20% absolute on average. Two transferable lessons: (a) *explicit feedback
about specific weaknesses* is the active ingredient — refinement without a
diagnosis step is just regeneration; (b) gains were demonstrated with the
feedback grounded in task criteria, not free-floating "make it better".

Reflexion [REFLEXION] shows the same principle with an external signal:
agents that verbally reflect on task feedback (test results, environment
outcomes) and keep the reflection in episodic memory improve substantially
(e.g. 91% vs 80% pass@1 on HumanEval). For prose, the equivalent external
signals are not vibes: they are the brief checklist, source verification,
link/example checks, and fresh-reader questions (§2.5). A critic loop with
no external signal is Reflexion with the feedback wire cut.

### 2.2 Intrinsic self-correction can make things worse

Huang et al., *Large Language Models Cannot Self-Correct Reasoning Yet*
(ICLR 2024) [HUANG], examined intrinsic self-correction — an LLM fixing its
own response from its own capabilities alone, no external feedback — and
found that for reasoning tasks LLMs struggle to self-correct and at times
*degrade* after correction, including overturning initially correct answers.
Design consequences for a writing skill, all load-bearing:

1. **The critic must be anchored outside the draft's own framing**: the
   brief, the source material, a style reference, and reader questions. A
   critic prompt that only says "review this draft" invites the model to
   re-derive the same blind spots and confidently "fix" correct passages.
2. **Preserve-list requirement**: every critique memo must name what must
   *not* change (correct claims, voice-carrying sentences, deliberate
   choices), so the editor's diff is constrained and correct text is not
   churned. This directly counters the correct→wrong flip failure.
3. **Severity discipline**: only findings tied to the brief/rubric/source
   evidence may be P0/P1 (must-fix). Taste preferences are P2 and the editor
   may reject them with a one-line reason recorded in the disposition table.
4. **Loop cap + human adjudication on disagreement** (§2.6): if the critic
   and editor disagree on a major, that is an external-signal problem, so it
   escalates to the human instead of iterating until someone capitulates.

### 2.3 Fresh context cuts anchoring; it does not create independence

The strongest available separation in both harnesses here is a fresh
subagent: OpenCode subagents "run with fresh context in their own child
sessions" and its documentation's canonical example is a read-only reviewer
agent with `edit` and `shell` denied [OC-AGENTS]; Claude Code subagents
likewise start with a fresh, isolated context that does not see conversation
history, and a custom subagent can be restricted to read-only tools
[CC-SUBAGENTS]. Anthropic's `doc-coauthoring` uses exactly this for its
Reader Testing stage: test with a fresh instance with "no context bleed"
[DOC-COAUTHOR], and the `code-review` skill installed locally runs its two
review axes as parallel sub-agents "so they don't pollute each other's
context" (`.agents/skills/code-review/SKILL.md`).

Honest limits:

- A fresh subagent on the *same model* shares the drafting model's blind
  spots. Freshness removes conversation anchoring (the drafter's stated
  intentions, sunk reasoning, "I wrote it this way because…"), not model
  priors. This session could not verify any primary-source measurement of
  how much same-model vs different-model critics differ for prose —
  **unverified**; the design must not promise independence it cannot show.
- A skill cannot itself ship a portable subagent *definition*: in both
  harnesses, agent definitions live in agent config locations
  (`.opencode/agents/`, `~/.config/opencode/agents/`) [OC-AGENTS]
  [CC-SUBAGENTS], not inside a skill folder. The portable mechanism —
  verified in both docs — is the parent spawning a fresh general/explore
  subagent with an explicit task prompt. The skill therefore ships a
  critic-prompt template (`references/critic-prompt.md`, §6.2) and forbids
  file edits in that prompt, rather than assuming a custom agent exists.
- **Forked/shared-context runs are not critics.** Claude Code's
  `context: fork` skills inherit the parent conversation [CC-SKILLS];
  a forked critic would inherit the drafter's framing and defeat the point.

### 2.4 Multi-agent debate and voting: narrow applicability

Du et al. [DEBATE] had multiple model instances propose and debate answers
over rounds, improving mathematical/strategic reasoning and reducing
hallucinations on their tasks. Wang et al. [SELF-CONSISTENCY] and
Li et al. [AGENT-FOREST] show sampling many paths and voting/majority-selecting
helps when there is a single verifiable answer. Prose quality has no single
correct answer to vote on, so the transferable residue is narrow:

- **Useful**: a second fresh voice for *reader testing* ("can a cold reader
  answer these questions from this text alone?") — a factual/comprehension
  check, which is what `doc-coauthoring`'s Reader Testing does [DOC-COAUTHOR].
- **Useful**: aggregating *factual-claim* verdicts (claim↔source match) where
  a majority of independent checks agreeing is meaningful.
- **Not justified by default**: debate panels or N-critic voting on structure,
  taste, or voice. Cost multiplies, the vote target is subjective, and no
  verified source in this session measures a prose-quality gain from it —
  **unverified** as a writing technique. One critic + reader test is the
  proportionate default; a second critic axis is justified only by splitting
  *dimensions* (brief-compliance vs reader/style, §4), not by duplicating taste.

### 2.5 LLM-as-judge: usable signal, known biases

Zheng et al. [MT-BENCH] found strong LLM judges (GPT-4) agree with human
preferences >80% of the time — the same level as human–human agreement — while
documenting **position bias** (order matters in pairwise judging),
**verbosity bias** (longer wins), **self-enhancement bias** (judges favor
their own generations), and limited reasoning. Liu et al. [GEVAL] improved
human correlation with a form-filling rubric plus chain-of-thought before
scoring (Spearman 0.514 on summarization) and noted bias toward
LLM-generated text. Lightman et al. [VERIFY-STEP] found *process* supervision
(per-step feedback) significantly beats *outcome* supervision (final-answer
feedback) for training reliability — the analogue for writing is per-section /
per-claim critique, not one holistic thumbs-up at the end.

Design consequences:

- **Evidence before verdict**: the critic quotes the passage and cites the
  brief/rubric/source line *first*, then assigns severity. Scores without
  quoted evidence are invalid (this is also `perfect-docs`' style-review rule:
  "Each finding names the line and the rule" —
  `.agents/skills/perfect-docs/style.md`).
- **No single aggregate score.** `code-review`'s local lesson applies: report
  axes separately and do not rerank across them, because a piece can pass one
  axis and fail another (`.agents/skills/code-review/SKILL.md`). A single
  7/10 hides exactly the trade-off the human must adjudicate.
- **Length is not quality**: the rubric must not reward padding; the
  near-completion check in `doc-coauthoring` ("ask if anything can be removed
  without losing important information" after 3 iteration-quiet rounds)
  [DOC-COAUTHOR] belongs in the polish stage.
- **Deterministic beats judgment where available**: Anthropic's skill
  best-practices and the Agent Skills eval guide both say scripts are more
  reliable than LLM judgment for mechanical checks [ANTH-BEST] [SKILL-EVAL].
  Heading structure present, brief checklist items covered, links resolve,
  terminology consistent — checkable facts should be checked, not opined on.
  (In v1 the skill can do these checks by reading files; a bundled
  link/heading checker script is a later, optional addition — see §6.2.)

### 2.6 Convergence, loop caps, escalation

No verified source in this session gives an optimal iteration count for prose
critique loops — the caps below are stated design judgments to be tuned by
evals (§6.4), not empirical findings (**unverified** optimum):

- **Defaults**: short = 1 critic loop; standard = up to 2; long = per-section
  critic-lite during drafting + 1 whole-doc loop (+1 more only on human say-so).
- **Stop when any holds**: (a) no P0/P1 findings remain open; (b) two
  consecutive critique rounds add no new P0/P1 (diminishing returns — the
  memo is now re-litigating taste); (c) reader test passes (cold reader
  answers the core questions correctly, per `doc-coauthoring` exit condition
  [DOC-COAUTHOR]); (d) the human accepts the remaining findings as recorded
  trade-offs in the unresolved list.
- **Escalate to the human when**: critic and editor disagree on any P0/P1;
  a factual claim is unverifiable from provided sources; fixing a finding
  would change voice/intent/thesis; the brief itself proves ambiguous or
  wrong; or the same finding survives one revision attempt (the fix is not
  working — needs a decision, not another try).
- **Anti-thrash protocol**: each round's memo is frozen and numbered
  (F1, F2, …). The editor returns a disposition per finding
  (fixed / rejected-with-reason / deferred-to-human). Re-critique checks
  *dispositions and regressions only* — it does not issue a fresh wishlist.
  A new finding in round 2 must name new evidence (source contradiction,
  reader-test failure), not a new preference.

### 2.7 Fact-grounding

The critic's factual authority extends only to what it can check: claim↔source
mapping against the brief's source list, internal consistency, and numbers/
names/quotes matching cited material. It cannot verify world facts from
memory reliably, and neither can the editor — so:

- Factual documents carry a **claims/sources list** in the brief (§4.1).
- Unverifiable claims are marked `[UNVERIFIED]` in the draft or cut; the
  editor must never invent a citation, link, quote, or example to fill a gap.
  `writing-shape`'s rule is the model: "We need an example here and the pile
  doesn't have one. Give me one now or we cut this section."
  (`.agents/skills/writing-shape/SKILL.md`).
- The final sign-off presents the unresolved/`[UNVERIFIED]` list explicitly;
  the human, not the loop, decides whether they ship.

## 3. Prior art (primary sources only)

| Source | What it is | What to borrow | What not to borrow |
| --- | --- | --- | --- |
| Anthropic `doc-coauthoring` skill [DOC-COAUTHOR] | Official Anthropic-repo skill for co-authoring docs/specs/proposals: Stage 1 context gathering (meta-questions, info dump, 5–10 clarifying questions), Stage 2 section-by-section refinement (brainstorm 5–20 options → human curates → draft → surgical edits via `str_replace`), Stage 3 Reader Testing with a fresh context-free instance | The 3-stage skeleton; section-by-section with placeholders; "start with the section with most unknowns, summaries last"; reader testing with predicted reader questions; per-section quiet-iteration rule (3 rounds → try cutting); final human read-through duty | The 5–20 option brainstorms and 5–10-question rounds per section — too heavy for an "easy interface" default (cap options at 2–3, as local `writing-shape`/`writing-beats` do); artifact-centric mechanics (`create_file`/`str_replace` tool names) do not map to file-based OpenCode work — translate to "edit the file, never reprint the whole doc" |
| Local `writing-fragments` / `writing-shape` / `writing-beats` (`.agents/skills/writing-*/SKILL.md`) | Matt Pocock writing trio, user-invoked (`disable-model-invocation: true`): explore→fragments; exploit→shape by paragraph or by beat | Explore/exploit routing (§1.3); **grounding** (every concept grounded as prerequisite or by an earlier block before a later block leans on it — becomes a critic rubric dimension); candidate openings/next beats for human choice; append-immediately + re-read-from-disk + preserve-user-edits rhythm; format arguments made out loud (prose vs list, quote vs paraphrase) | Their user-invoked, pile-in-a-file-only assumptions: this skill must also draft from a bare idea and revise existing drafts, and must be able to fire from a normal request |
| Local `code-review` (`.agents/skills/code-review/SKILL.md`) | Two-axis review (Standards vs Spec) by parallel fresh subagents, reported side by side, never merged/reranked | Two-axis critic report (Brief/spec axis + Reader/style axis); fresh-context subagents; findings must cite the rule/spec line | The git-diff inputs; replaced here by brief + draft + sources |
| Anthropic `skill-creator` + Agent Skills eval guide [SKILL-CREATOR] [SKILL-EVAL] | Official skill-authoring/evaluation workflow: with/without-skill baseline runs, assertions graded with concrete evidence, blind comparison, description-trigger tuning with should/should-not-trigger queries | The whole testing plan in §6.4; "subjects with subjective outputs (writing style) are evaluated qualitatively — don't force assertions onto things that need human judgment" | Its Claude-subagent/Python-viewer mechanics; this repo's eval harness is a separate, unbuilt system (`docs/research/skill-evaluations-issue-23.md`) |
| `perfect-docs` style review (`.agents/skills/perfect-docs/style.md`) | "An agent reviews every changed page against the target… Each finding names the line and the rule" | Finding format (line + rule); term-used-in-one-sense checks against the repo glossary | Docs-site completeness targets (every export documented etc.) — out of scope (§1.2) |
| Diátaxis [DIATAXIS] [DIATAXIS-QUALITY] | Documentation framework: tutorials / how-to guides / reference / explanation by reader need; functional quality (accurate, complete, consistent, useful, precise — objectively checkable) vs deep quality (flow, fit, anticipation — judgment only) | Document-type dimension for presets and rubric weighting (§6.3); the functional/deep split as the critic's two axes; "expose lapses" role for structure (mixed modes hide gaps) | Applying the four modes to non-docs prose (essays, proposals) — there it is only a loose analogy |
| Google / Microsoft style guides [GOOGLE-STYLE] [MS-STYLE] | First-party editorial references with an explicit hierarchy: project style > house guide > general references; Google's guide is explicitly a guide-not-rules ("Depart from it when doing so improves your content… be consistent") | The hierarchy itself, written into the brief: repo/project style (glossary, existing docs) outranks defaults; defaults are the plain, clear, conversational style both guides exemplify | Any fixed house style as a hard gate — the brief records the project's choice |
| Local `grilling`, `diagnosing-bugs`, `handoff`, `research` skills | Installed process skills: frontier-round interviewing with recommended answers; tight red-capable feedback loop + checkable completion criteria; resumable handoff documents; primary-source research files | Interview format (§5); "tight loop" translated to brief-checklist + reader questions (§2.1); brief/checkpoint artifacts double as resume points (§4.3) | `diagnosing-bugs`' hypothesis machinery — overkill for prose |

Not found / not verified: no first-party Anthropic, Google, or Microsoft
"critic–editor loop" *writing* skill beyond `doc-coauthoring` was verified in
this session; Anthropic's public skills repo README [ANTH-SKILLS-REPO] lists
document *format* skills (docx/pdf/pptx/xlsx) and `doc-coauthoring`, not a
general prose-critique skill. Claims about a named "CriticGPT"-style prose
critic could not be verified against a primary source here and are omitted
(**unverified**). Classic writing-process research (e.g. Flower & Hayes'
planning–translating–reviewing model) was likewise not fetched from a primary
source in this session and is not cited (**unverified**); the stage model in
§4 rests on `doc-coauthoring` and the local writing trio instead.

## 4. Process: stages, gates, artifacts

### 4.1 Stage model with exit criteria

Every stage ends on a *checkable* completion criterion — the local
`writing-for-agents` doctrine (`.agents/skills/writing-for-agents/SKILL.md`):
criteria must be clear (done vs not-done is decidable) and demanding ("every
finding dispositioned" beats "produce a change list"), because vague bounds
invite premature completion toward the visible later steps.

| # | Stage | Work | Exit criterion (checkable) |
| --- | --- | --- | --- |
| 0 | **Brief** | Infer everything inferrable (repo docs, glossary, existing draft, templates). Ask ≤1 batched round for the rest (§5). Write the brief artifact (§4.3) with stated defaults for anything unasked | Brief file exists with purpose, audience+prerequisites, single takeaway, type, length, tone/voice constraints, constraints, source list — each field either human-confirmed or marked `default:` |
| 1 | **Explore** *(only if no pile/thesis)* | Fragment mining / grilling-lite; hunt for a leading word | A pile file exists *or* one thesis sentence the human accepts; explicit decision to proceed |
| 2 | **Outline / shape** | Sections with one-line jobs; grounded-concepts list (§4.4); placeholders in the draft file for long pieces; 2–3 candidate openings for articles | Outline shown; human checkpoint H1 passed (or defaults accepted); every section has a job tied to the takeaway |
| 3 | **Draft** | Section-by-section for standard/long; re-read draft file from disk before each append; never overwrite human edits | No placeholders remain in drafted scope; draft file on disk matches what was shown |
| 4 | **Critique** | Fresh read-only subagent (§6.2 template): Brief axis + Reader axis memo (§4.4); optional reader-test questions for standard/long | Memo file exists; every finding has location + dimension + severity + evidence; preserve-list present; zero file edits by the critic |
| 5 | **Adjudicate** | Human resolves P0/P1 disagreements and any escalation triggers (§2.6); editor prepares dispositions for the rest | Disposition table complete: every F# is fixed / rejected-reason / deferred |
| 6 | **Revise** | Editor applies accepted findings as minimal diffs; updates disposition table | Diff touches only dispositioned findings; rejected findings recorded unchanged |
| 4–6 | *loop ≤ cap (§2.6)* | Re-critique checks dispositions + regressions only | Stop rule met (§2.6) |
| 7 | **Polish** | Copyedit pass: headings, terminology-in-one-sense, links, list/prose format choices, cut-without-loss check, Diátaxis type purity for docs | Polish checklist (§4.4) passes with no open P0/P1 |
| 8 | **Reader test** *(standard/long or factual)* | Fresh subagent gets draft + predicted reader questions only; answers + ambiguity report | Human judges answers correct enough, or failures loop back to stage 6 for named sections |
| 9 | **Final** | Show diff summary + unresolved/`[UNVERIFIED]` list; human sign-off H3 | Human declares done. The agent never self-declares final |

Re-entry rules: reader-test or critic failure on a named section returns to
stage 6 for that section only; a brief change (audience/takeaway) returns to
stage 2; a new thesis returns to stage 1/2. Stages are never silently
skipped — skipping explore/outline/reader-test is allowed only when the
brief records why (e.g. "existing draft supplied → entered at stage 4").

### 4.2 Flexible entry points (same skill, four doors)

- **New piece** ("write a guide to X"): stages 0→9.
- **Pile → piece** ("turn these notes into an article"): 0 (light) → 2→9,
  borrowing `writing-shape` moves.
- **Existing draft** ("revise / critique this"): enter at 4 with a
  retro-fitted brief (stage 0 abbreviated from the draft + one question round
  if audience/takeaway is unclear); critique-only mode exits after stage 4.
- **Polish-only** ("clean this up"): stages 4-lite (style axis only) → 7 → 9,
  no structural revision without returning to stage 5 adjudication.

### 4.3 Artifacts (keep the count low)

Default, standard preset — at most three files beside the draft:

1. `<name>.md` — the draft. Canonical; the only file that ships.
2. `<name>.brief.md` — purpose, audience + prerequisites/grounded concepts,
   takeaway, type, length, tone/voice constraints + voice sample pointer,
   constraints (template, glossary, style hierarchy), source list, current
   stage + loop count + next checkpoint (this header is the resume point),
   assumptions marked `default:`.
3. `<name>.critique.md` — round-numbered memos with disposition tables
   appended per round (F# → disposition → diff location). Frozen memos are
   never edited after adjudication; round 2 appends a new section.

Long pieces may split the outline out (`<name>.outline.md`) and number
critique memos (`critique-1.md`, `critique-2.md`). Short pieces keep the
brief and memo *inline in chat* under the same headings — same artifacts,
no files. Resuming a session = read brief header + latest memo + draft
headings; never restart from stage 0 and never re-ask settled questions
(the `handoff` skill's "reference artifacts by path, do not duplicate"
rule, `.agents/skills/handoff/SKILL.md`, applied to resumability).

### 4.4 The critic rubric (two axes, evidence-first)

**Axis A — Brief compliance ("Spec")**, after `code-review`'s Spec axis:
takeaway delivered? audience/prerequisites honored (every concept grounded —
prerequisite or introduced earlier, per `writing-shape`); length/format/
template respected; every brief requirement present; nothing present that
the brief excludes (scope creep); claims backed by the brief's source list;
internal contradictions.

**Axis B — Reader & style ("Standards")**, after `code-review`'s Standards
axis and Diátaxis' functional/deep split [DIATAXIS-QUALITY]:
functional — accuracy vs sources, completeness against the brief,
consistency (terms in one sense, numbers/names stable), precision;
deep — flow between sections, opening delivers its promise, transitions
earn their place, sentences doing one job, generic/filler sentences flagged
with a quoted example, voice drift flagged with an original-vs-drift pair.

Finding format (mandatory): `F# · Axis · Dimension · Severity (P0 breaks
purpose/facts, P1 brief violation or reader-blocking, P2 taste) · Location
(heading + quote) · Evidence (brief line / source line / rule) · Fix class
(cut / move / ground / rewrite / verify)`. The critic proposes fix *classes*,
not rewritten prose — rewriting is the editor's job after adjudication, which
keeps diagnostic and generative roles separate. Memo ends with the
**preserve-list** (passages/choices that must not change) and a **gaps list**
(material the brief needs but the draft lacks, named like `writing-shape`).

Polish-stage checklist (stage 7): headings describe content; terminology
consistent with glossary/brief; links named by destination not "click here";
prose-vs-list choices deliberate (lists for parallel items, prose for
argument — `writing-shape` format arguments); quotes verbatim from sources;
no `[UNVERIFIED]` left without an unresolved-list entry; cut-without-loss
pass attempted.

## 5. Interface and interaction

### 5.1 One entry, inferred mode

The human types a normal request ("write up X", "turn these notes into a
guide", "revise this draft", "critique this"). Optional explicit invocation
exists (`@writing` in OpenCode [OC-SKILLS]) but is never required. Inside,
the skill routes by the quick gate (§6.1): micro-edit → decline-and-edit
directly; explore/exploit/existing-draft/polish → corresponding door (§4.2).
Mode is *stated in one line* ("Treating this as an existing draft: brief
first, then a fresh critic pass") so a wrong inference is cheap to correct.

### 5.2 Intake: infer first, ask once, default the rest

Facts are the agent's job; decisions are the human's (`grilling`). Order:

1. **Infer** from prompt, files, repo docs/glossary, templates, and any
   supplied pile/draft: type, likely audience, length, constraints.
2. **Ask one batched round** of ≤4 frontier questions (only questions whose
   prerequisites are settled — no dependent questions in the same round),
   each phrased so "yes" accepts the recommended default, e.g.:
   "Audience: engineers new to this repo (my inference) — yes?"
   "Takeaway in one line: 'X prevents Y' — yes, or give me yours?"
   "Length: ~1,500 words, guide format — yes?"
   "Tone: plain/conversational per repo docs — any constraints?"
   Shorthand answers accepted ("1 yes, 2 see notes.md"), per
   `doc-coauthoring`'s Stage 1 [DOC-COAUTHOR].
3. **Default the rest and record it**: unasked fields land in the brief as
   `default:` values (length by preset, tone = clear/plain following the
   project-style > house-guide hierarchy [GOOGLE-STYLE] [MS-STYLE], structure
   = type preset). "Just write it" is a complete answer: defaults apply,
   H1 becomes a silent checkpoint (outline shown, work proceeds unless the
   human objects in the same message flow).

Never ask >4 intake questions, never ask anything readable in the repo, and
never re-ask a settled question on resume (§4.3).

### 5.3 Checkpoints and review surfaces

- **H1 (brief+outline)** — the cheap point to change direction. Shown as:
  brief summary + outline with one-line section jobs + grounded-concepts
  list. For articles, 2–3 candidate openings (local `writing-shape` pattern);
  the human picks or hybridizes. Cost of asking here is lowest and cost of
  *not* asking is highest (whole draft restructures later).
- **During drafting (long preset only)** — one block/section at a time,
  appended to file immediately, shown as a short diff/preview; human may
  redirect between sections. Short/standard drafts are written whole before
  showing (batching blocks behind one checkpoint is the easy interface).
- **H2 (adjudication)** — the critique memo's P0/P1 list only, presented as
  numbered decisions with the editor's recommended disposition each
  ("F2: accept — cut ¶3, duplicates §2"). P2s ride along silently unless the
  human asks. This is the one place group-think is deliberately broken: the
  human decides where critic and editor disagree (§2.6).
- **H3 (final)** — diff summary (or changed-sections list), polish checklist
  result, reader-test outcome if run, and the unresolved/`[UNVERIFIED]`
  list verbatim. Sign-off =",done" from the human; until then the piece is
  "complete draft", never "final".
- **Diff-first review**: in a git repo, checkpoint review is the file diff —
  the human reviews *changes*, not whole documents (`doc-coauthoring`:
  surgical `str_replace` edits, never reprint the whole doc [DOC-COAUTHOR]).
  The editor never rewrites a whole file when a section diff suffices, and
  re-reads the file from disk before every write so human edits between
  turns are preserved as decisions (`writing-shape` rhythm).

### 5.4 Inline vs file-based

- **File-based** (default for standard/long, and whenever a path exists or
  is given): artifacts per §4.3 in the draft's directory. Rationale: files
  are the resumable, diffable, critic-spawnable substrate — a fresh critic
  subagent reads the same files the human reviews.
- **Inline** (short preset, or no path and piece < ~800 words): brief and
  memo as chat sections; the final text delivered in chat. Same stages,
  fewer/heavier-skipped checkpoints (H1 collapses into the draft showing).
- Asking "where do I save this?" is allowed exactly once at intake
  (`writing-shape`/`writing-beats` both do this); after that, remembered.

## 6. Best practices that shape this skill's authoring

### 6.1 Skill mechanics (spec + both harnesses agree)

- **Description is the trigger; the body is the method.** Spec: `name`
  ≤64 chars lowercase-hyphen matching the directory; `description` ≤1024
  chars stating what + when, with the user's own keywords [SKILL-SPEC].
  Anthropic adds: third person, specific triggers, and a warning that models
  *under-trigger* — be "a little bit pushy" about when to use it
  [SKILL-CREATOR]. OpenCode lists only id+name+description until the `skill`
  tool loads the body [OC-SKILLS]; Claude Code truncates long listings, so
  front-load the key branches (`writing-for-agents` context-pointer rules:
  front-load the leading word, one trigger per branch, cut identity the body
  carries — `.agents/skills/writing-for-agents/SKILL.md`).
- **Model-invoked vs user-invoked is a cost choice, not a preference.**
  Model-invoked = permanent context load (description always loaded) +
  autonomous triggering; user-invoked = zero context load, human is the
  index [SKILL-MECHANICS]. ADR 0003 already settled this repo's default:
  model-invoked entrypoint + disclosed references; split only with a
  distinct leading word that must trigger independently. `writing` earns
  model-invocation only if evals show under-triggering or burdensome
  explicit invocation; if evals show over-triggering on micro-edits, the
  fix order is: sharpen description → quick gate → (last resort) flip to
  user-invoked.
- **Progressive disclosure with a twist from local doctrine**: disclose
  branch-only material (rubric detail, preset tables, critic-prompt
  template) behind pointers; keep the stage machine, gates, checkpoint and
  loop-cap rules inline because *every* branch needs them [ANTH-BEST]
  [SKILL-SPEC]. `writing-for-agents` adds the sharp edge: in-file reference
  that should be disclosed *buries the steps* and turns following them into
  a coin-flip — a reliability bug, not a legibility one. References one
  level deep, each linked from `SKILL.md` [ANTH-BEST] (and mechanically
  enforced here, §Repository constraints).
- **Degrees of freedom** [ANTH-BEST]: writing structure/voice = high freedom
  (heuristics, judgment); gates, artifact formats, finding format, loop caps
  = low freedom (exact steps). State the *why* for rules instead of piling
  MUSTs — both Anthropic guidance and `doc-coauthoring` practice favor
  reasoned instructions over rigid caps [ANTH-BEST] [SKILL-CREATOR].
- **Workflows as copyable checklists** [ANTH-BEST]: the stage table (§4.1)
  ships in `SKILL.md` as bullets the agent ticks off in the brief header —
  the same "Completion:" pattern `conventional-commit` already uses locally.
- **Provide a default with an escape hatch, not a menu** [ANTH-BEST]
  ("Avoid offering too many options"): presets (§6.3) are defaults the human
  can override in one phrase, not a questionnaire.
- **Positive phrasing over negation** (`writing-for-agents`): state the
  target behavior ("every finding names location + evidence") rather than
  bans ("don't be generic"), pairing any unavoidable prohibition with its
  positive target.

### 6.2 Scripts: none in v1, deliberately

Deterministic mechanical checks (links resolve, heading outline sane, word
count vs brief) are the only script-shaped work identified, and all are
achievable by file reads + shell in v1. Anthropic's guidance to bundle
scripts applies when runs *repeatedly reinvent* the same helper
[SKILL-CREATOR]; until evals show that pattern, a script is speculative
surface. Revisit after v1 evals: first candidate is a tiny link/heading
checker under `scripts/`, mirroring `conventional-commit`'s
`scripts/*-check.mjs` + exit-code contract if built.

### 6.3 Reliability failure modes and their guards

| Failure mode | Guard in this design | Source |
| --- | --- | --- |
| Premature completion (rush to later stages, vague "done") | Checkable+demanding exit criteria per stage (§4.1); split by sequence only across the critic subagent boundary | `writing-for-agents` (local) |
| Generic/sycophantic critique ("consider improving flow") | Finding format requires location+evidence+fix class; evidence-before-verdict; preserve-list required | [GEVAL] [MT-BENCH]; disposition protocol §2.6 |
| Self-correction flips correct text to wrong | Preserve-list; P0/P1 require brief/source evidence; human adjudicates majors; minimal-diff editor rule | [HUANG] |
| Endless critique loops | Hard caps (§2.6); freeze memos; re-critique scope = dispositions+regressions; two quiet rounds = stop | [DOC-COAUTHOR] quiet-round rule, hardened |
| Voice homogenization / generic LLM phrasing | Voice sample + constraints in brief; drift findings need original-vs-drift pair; human edits preserved (re-read before write) | local writing trio; [GOOGLE-STYLE] hierarchy |
| Invented facts/citations/examples | Claims↔source mapping; `[UNVERIFIED]` or cut; gap-naming; unresolved list at H3 | `writing-shape` (local); §2.7 |
| Verbosity/length bias in judging | No aggregate score; rubric never rewards length; cut-without-loss polish step | [MT-BENCH] |
| Context bloat on long pieces | Section-by-section drafting; outline placeholders; resume from brief header; critic reads files, not chat | [DOC-COAUTHOR]; local trio rhythm |
| Over-triggering on micro-edits / under-triggering on real pieces | Pushy-but-excluding description; quick gate; trigger evals (§6.4) before flipping invocation | [SKILL-CREATOR] [SKILL-SPEC] |

## 7. Open questions for the author/griller

1. **Name**: `writing` (recommended — leading word already in every prompt:
   "write/draft/revise") vs `writing-documentation` (Anthropic's gerund
   suggestion [ANTH-BEST], but excludes essays/articles) vs `coauthoring`
   (matches `doc-coauthoring` prior art without colliding with it).
2. **Invocation**: model-invoked (recommended) — flip only on eval evidence.
3. **Critic axis split**: one critic emitting both axes (default) vs two
   parallel critics for standard+ (only if evals show one critic conflating
   axes; the local `code-review` two-subagent pattern is the template).
4. **Reader test default**: standard preset runs it only for factual/
   high-stakes pieces (recommended) vs always (cost) vs never (weaker).
5. **Loop caps**: 1/2/per-section (§2.6) are starting defaults with no
   empirical optimum verified — tune after first evals.
6. **Scripts**: v1 none (recommended); add link/heading checker only on
   observed repeated reinvention.

## Primary sources

### Repository files (cited by path in text)

- `docs/design-constraints.md`; `docs/adr/0003-modular-authored-skills.md`
- `skills/conventional-commit/SKILL.md`; `skills/manage-skills/SKILL.md`
- `catalog.md`; `opencode.jsonc`; `tests/conformance.test.mjs`; `tests/skills.test.mjs`
- `docs/research/skill-evaluations-issue-23.md`
- Installed (read-only prior art): `.agents/skills/writing-for-agents/SKILL.md` and `SKILL-MECHANICS.md`, `.agents/skills/writing-fragments/SKILL.md`, `.agents/skills/writing-shape/SKILL.md`, `.agents/skills/writing-beats/SKILL.md`, `.agents/skills/perfect-docs/SKILL.md` and `style.md`, `.agents/skills/code-review/SKILL.md`, `.agents/skills/grilling/SKILL.md`, `.agents/skills/diagnosing-bugs/SKILL.md`, `.agents/skills/handoff/SKILL.md`, `.agents/skills/research/SKILL.md`

### References

- [SKILL-SPEC] — Agent Skills specification (frontmatter constraints, progressive disclosure, one-level references): https://agentskills.io/specification.md
- [SKILL-EVAL] — Agent Skills, "Evaluating skill output quality" (with/without-skill runs, assertions with evidence, blind comparison, human review; subjective outputs judged qualitatively): https://agentskills.io/skill-creation/evaluating-skills.md
- [ANTH-BEST] — Anthropic, "Skill authoring best practices" (concise, degrees of freedom, progressive disclosure, workflow checklists, feedback loops, examples/templates, evaluation): https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices
- [ANTH-SKILLS-BLOG] — Anthropic Engineering, "Equipping agents for the real world with Agent Skills" (progressive disclosure rationale, security note): https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills
- [SKILL-CREATOR] — Anthropic `skill-creator` skill (capture intent, description pushiness/under-triggering, eval loop, trigger-query optimization): https://raw.githubusercontent.com/anthropics/skills/main/skills/skill-creator/SKILL.md
- [DOC-COAUTHOR] — Anthropic `doc-coauthoring` skill (Context Gathering → Refinement & Structure → Reader Testing; section-by-section curation; fresh-instance reader test; quiet-iteration rule): https://raw.githubusercontent.com/anthropics/skills/main/skills/doc-coauthoring/SKILL.md
- [ANTH-SKILLS-REPO] — Anthropic skills repository README (inventory: document-format skills + `doc-coauthoring`; no general prose-critique skill listed): https://raw.githubusercontent.com/anthropics/skills/main/README.md
- [OC-SKILLS] — OpenCode Skills (discovery, description-only listing, body load on invoke, supporting-file sample): https://opencode.ai/docs/skills/
- [OC-AGENTS] — OpenCode Agents (subagents run in fresh child contexts; read-only reviewer example with edit/shell denied; agent definition locations): https://opencode.ai/docs/agents/
- [CC-SKILLS] — Claude Code Skills (invocation control, `context: fork` inherits parent conversation, eval-with-baseline guidance): https://code.claude.com/docs/en/skills.md
- [CC-SUBAGENTS] — Claude Code Subagents (fresh isolated context, tool restriction, read-only reviewer example, what loads at startup): https://code.claude.com/docs/en/sub-agents.md
- [SELF-REFINE] — Madaan et al., "Self-Refine: Iterative Refinement with Self-Feedback", arXiv:2303.17651 (NeurIPS 2023; ~20% average absolute gain over one-step generation across 7 tasks): https://arxiv.org/abs/2303.17651
- [HUANG] — Huang et al., "Large Language Models Cannot Self-Correct Reasoning Yet", arXiv:2310.01798 (ICLR 2024; intrinsic self-correction without external feedback degrades performance): https://arxiv.org/abs/2310.01798
- [REFLEXION] — Shinn et al., "Reflexion: Language Agents with Verbal Reinforcement Learning", arXiv:2303.11366 (linguistic feedback from task signals kept in episodic memory): https://arxiv.org/abs/2303.11366
- [DEBATE] — Du et al., "Improving Factuality and Reasoning in Language Models through Multiagent Debate", arXiv:2305.14325 (multi-instance debate gains on reasoning/factuality tasks): https://arxiv.org/abs/2305.14325
- [SELF-CONSISTENCY] — Wang et al., "Self-Consistency Improves Chain of Thought Reasoning in Language Models", arXiv:2203.11171 (ICLR 2023; sample-and-marginalize over reasoning paths for single-answer tasks): https://arxiv.org/abs/2203.11171
- [AGENT-FOREST] — Li et al., "More Agents Is All You Need", arXiv:2402.05120 (sampling-and-voting scaling on benchmarks with verifiable answers): https://arxiv.org/abs/2402.05120
- [MT-BENCH] — Zheng et al., "Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena", arXiv:2306.05685 (NeurIPS 2023; >80% human agreement; position/verbosity/self-enhancement biases): https://arxiv.org/abs/2306.05685
- [GEVAL] — Liu et al., "G-Eval: NLG Evaluation using GPT-4 with Better Human Alignment", arXiv:2303.16634 (form-filling rubric + CoT judging; bias toward LLM-generated text): https://arxiv.org/abs/2303.16634
- [VERIFY-STEP] — Lightman et al., "Let's Verify Step by Step", arXiv:2305.20050 (process supervision beats outcome supervision): https://arxiv.org/abs/2305.20050
- [CAI] — Bai et al., "Constitutional AI: Harmlessness from AI Feedback", arXiv:2212.08073 (principle list drives self-critique and revision): https://arxiv.org/abs/2212.08073
- [DIATAXIS] — Diátaxis framework home (tutorials/how-to/reference/explanation by reader need): https://diataxis.fr/
- [DIATAXIS-QUALITY] — Diátaxis, "Towards a theory of quality in documentation" (functional vs deep quality): https://diataxis.fr/quality/
- [GOOGLE-STYLE] — Google Developer Documentation Style Guide (reference hierarchy; voice and tone; guides-not-rules): https://developers.google.com/style and https://developers.google.com/style/tone
- [MS-STYLE] — Microsoft Writing Style Guide (voice: warm, crisp, clear; terminology): https://learn.microsoft.com/en-us/style-guide/welcome/

---

## Final section: Concrete proposed design for this repo

Hand this section to whoever authors the skill. Everything above is evidence;
what follows is the buildable blueprint. Names, caps, and file layouts are
proposals to confirm in a grilling pass (§7), not verified optima.

### 6.1 Skill identity and routing

**Name:** `writing` (directory `skills/writing/`, frontmatter `name: writing`
— spec-valid: ≤64 chars, lowercase-hyphen, matches directory [SKILL-SPEC]).

**Description draft** (≤1024 chars; what + when + exclusions, third person;
front-loads the leading words *write / draft / revise* [ANTH-BEST]
[SKILL-CREATOR]):

> Writes substantive prose documents — articles, guides, tutorials, how-tos,
> READMEs, specs, proposals, decision docs, essays — from a brief or raw
> material through draft, independent critique, and revision to a
> human-approved final. Use when the user asks to write, draft, co-author,
> outline, revise, critique, or polish a document or article, or to turn
> notes/fragments into a finished piece. Not for typo fixes, one-line
> rewrites, commit messages, PR bodies, code, or docs-site restructuring.

**Invocation:** model-invoked (no `disable-model-invocation`), per ADR 0003.
Revisit only on trigger-eval evidence (§6.4).

**Quick gate** (first thing in `SKILL.md`, copying `conventional-commit`'s
shape): classify the request —
`micro-edit` (<~150 words, single-purpose: edit directly, stop, do not load
the process) · `explore` (no pile/thesis: stage 1) · `new/shape` (idea or
pile: stages 0→9) · `revise` (existing draft: retro-brief → stage 4) ·
`critique-only` (exit after stage 4) · `polish-only` (stage 7 entry) — and
state the route in one line. Anything the description excluded exits here.

### 6.2 `SKILL.md` outline and references

`SKILL.md` (target <300 lines; carries the path *every* invocation needs —
ADR 0003):

1. Title + one-paragraph contract: *brief → outline → draft → critic →
   adjudicate → revise → polish → reader test → human final; the critic
   diagnoses, the editor revises, the human decides.* No stage is skipped
   silently; skips are recorded in the brief.
2. Quick gate (§6.1) + entry doors (§4.2).
3. **Stage table with exit criteria** (§4.1 verbatim, condensed) + copyable
   stage checklist the agent maintains in the brief header.
4. **Role rules:** critic = fresh read-only subagent, evidence-first memo,
   preserve-list, no edits, no rewrites (fix classes only); editor =
   minimal diffs, re-read file before every write, disposition per finding;
   human = intake answers, H1/H2/H3 checkpoints, owns facts and voice.
5. **Loop rules:** caps by preset, stop conditions, escalation triggers,
   freeze-and-disposition anti-thrash protocol (§2.6).
6. **Artifact rules:** §4.3 file set (or inline equivalents for short);
   resume procedure; never publish/commit on loop completion.
7. **Pointer table** to references (one level deep, each linked — enforced
   by `tests/conformance.test.mjs`):
   - `references/intake-and-brief.md` — question bank (audience/prerequisites,
     takeaway, type, length, tone/voice, constraints, sources) with default
     phrasings, grounding-list template, brief file template.
   - `references/critic-rubric.md` — two-axis rubric (§4.4), severity
     definitions, finding format, memo template, preserve-list and gaps-list
     requirements, polish checklist.
   - `references/critic-prompt.md` — the fresh-subagent spawn template:
     inputs (brief + draft + sources + rubric only; explicitly *not* the
     drafting transcript or editor rationale), read-only instruction
     ("do not edit any file; return the memo"), anti-anchoring lines,
     reader-test variant (draft + predicted questions only).
   - `references/presets.md` — length/type presets (§6.3), loop caps,
     checkpoint sets, Diátaxis weighting for docs types.

**Scripts:** none in v1 (§6.2). No `assets/`. No policy file — defaults live
in `presets.md` as the single source of truth, overridable per-job through
the brief (the `manage-skills` policy pattern, minus the machinery).

**Repo wiring when authored:** add the `catalog.md` "Offered to consumers"
row (`writing` | short description | use-when), extend the pin in
`tests/skills.test.mjs`, run `just test` (conformance covers reference links)
and `just dist-check` (proves `skills/` correctly stays out of the payload).

### 6.3 Presets: defaults by length and document type

| Preset | Loop cap | Checkpoints | Reader test | Drafting |
| --- | --- | --- | --- | --- |
| short (<800 words) | 1 | H3 only (H1 folded into showing the draft) | no | whole piece, inline or file |
| standard (800–3,000) | 2 | H1, H2, H3 | factual/high-stakes only | whole or section-wise |
| long (>3,000 / multi-file) | per-section lite + 1 whole-doc | H1, per-section previews, H2, H3 | yes | section-by-section, placeholders first |

Type weighting inside the critic rubric (Axis B emphasis): **tutorial** —
learning path, no forward mentions of ungrounded concepts; **how-to** —
goal-completeness, steps executable as written; **reference** — accuracy
and structural mirroring of the thing documented, no explanation leakage;
**explanation** — understanding, no step-by-step leakage [DIATAXIS];
**persuasive/essay/proposal** — thesis-in-opening, voice preserved,
counterargument handled; **spec/decision** — Axis A dominant (requirements,
alternatives, verifiable claims). Non-docs types take the factual/deep axes
without Diátaxis mode-purity checks. The brief records: `Type`, `Preset`,
and any override ("2 loops", "skip reader test — internal memo").

### 6.4 Interaction script (what the human experiences)

```text
HUMAN   write a guide to X — my notes are in notes.md
AGENT   Route: pile → piece (standard preset). Reading notes.md first.
        One round of defaults — say "yes" to take them all:
        1. Audience: engineers who know the repo, not X — yes?
        2. Takeaway: "X replaces Y for Z" — yes?
        3. Format: how-to guide, ~1,500 words — yes?
        [brief written to guide-x.brief.md with defaults marked]
HUMAN   1 yes 2 yes 3 make it a tutorial
AGENT   H1 — outline + grounded concepts + 2 candidate openings shown.
        Pick an opening (or hybrid); then I draft section by section.
HUMAN   opening B
AGENT   [drafts to guide-x.md, re-reading before each write]
        Critic pass: fresh subagent, brief+draft only. Memo: 1×P1, 2×P2,
        preserve-list of 4. H2 — F1 (P1): "accept — ground term T in §1
        (audience gap). OK?"
HUMAN   yes
AGENT   [minimal diff; disposition recorded] Polish checklist passes.
        Reader test: cold reader answered 4/5 core questions; F-next rides
        into unresolved list. H3 — diff summary + unresolved items:
        • claim C unverified (no source in pile) — cut or keep?
HUMAN   cut it. done.
AGENT   Final: guide-x.md approved by you; brief + critique artefacts kept
        beside it for audit. Nothing committed or published.
```

Resume variant: "continue the guide" → agent reads brief header (stage,
loop count, next checkpoint), states where it resumes, asks nothing settled.

### 6.5 Editor rules (bind the reviser, not just the critic)

1. Apply only dispositioned findings; rejected findings stay verbatim.
2. Minimal diff per finding; protect the preserve-list absolutely.
3. Re-read the draft file from disk before every write; human edits between
   turns are decisions — never overwrite, never "restore" them.
4. Never invent facts, citations, links, quotes, or examples; name the gap
   or mark `[UNVERIFIED]` (§2.7).
5. Keep one voice: terminology in one sense (glossary hierarchy
   [GOOGLE-STYLE]); sentence-level rewrites only where a finding requires.
6. Record every change against its F# in the disposition table; a change
   without an F# (or a human instruction) is out of scope for the loop.

### 6.6 Human checkpoint triggers (consolidated)

| Checkpoint | When | Human decides |
| --- | --- | --- |
| H1 brief+outline | default (standard/long) | audience, takeaway, opening, structure |
| H2 adjudication | any P0/P1, any critic↔editor disagreement (always escalates) | accept / reject / defer per major finding |
| Section previews | long preset between sections | continue / redirect / rewrite-that-section |
| H3 final | always | ship-readiness; disposition of every unresolved/`[UNVERIFIED]` item |
| Loop extension | proposing loop 3 (standard) | extend or stop — never automatic |

### 6.7 How to test and evaluate the skill later

Follow [SKILL-EVAL] and `docs/research/skill-evaluations-issue-23.md`
(deterministic gate first, judge second, control arms always):

1. **Trigger evals first** [SKILL-CREATOR]: ~10 should-trigger queries
   (write article from pile, draft spec from brief, revise this draft,
   "turn these notes into a guide", casual/low-detail variants) and ~10
   should-not-trigger near-misses (fix a typo, write a commit message,
   explain this function, one-sentence rewrite, restructure the docs site).
   Target: triggers on the former, quick-gate exits on the latter.
2. **Behavior cases (2–3 to start)**, each with/without-skill arms in fresh
   sessions, model recorded: (a) pile→article (standard); (b) existing draft
   with planted flaws (ungrounded term, claim without source, brief
   violation) → critique-only; (c) short piece → preset collapse.
   **Deterministic assertions:** brief artifact exists with required fields;
   critic memo exists and the draft file's hash is unchanged by the critic
   run; every finding carries location+dimension+evidence; disposition table
   covers every F#; loop count ≤ preset cap; H1/H2/H3 occurred before the
   gated actions; unresolved list presented at H3; no `[UNVERIFIED]` claim
   silently shipped.
3. **Qualitative/human review** (the skill-eval guide is explicit that style
   and voice are judged by humans, not forced into assertions [SKILL-EVAL]):
   voice preserved? findings specific or generic? would the human ship it?
   Blind A/B (with-skill vs without) only if the first comparison is unclear.
4. **Iterate like `skill-creator`**: generalize fixes, keep the skill lean,
   explain-the-why over MUSTs, and re-run all cases per iteration
   [SKILL-CREATOR]. `just test` stays the no-model gate (conformance);
   model-backed evals stay opt-in per the issue-#23 research — do not put
   model spend in CI by default.
5. **Tune from evidence:** loop caps, reader-test default, one-vs-two critic
   axes, and the model-invoked flip decision (§7) are revisited only with
   eval transcripts in hand — e.g. generic-finding rate, flip-of-correct-text
   incidents, over-trigger rate.

**Unresolved research gaps to carry into authoring** (from §2–§3):
same-model vs different-model critic benefit for prose (**unverified**);
empirical loop-count optimum (**unverified**); human–AI co-writing
interaction findings beyond the verified primary sources here
(**unverified**); whether a bundled checker script earns its place
(decide from v1 transcripts, §6.2 of the findings).
