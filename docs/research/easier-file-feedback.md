# Easier ways to provide feedback on files

Research date: 2026-12-27. Targets: the `writing` skill's HTML review surface
(`skills/writing/SKILL.md`, `skills/writing/references/html-review.md`,
`skills/writing/scripts/render-review.mjs`) and the mechanisms that could make
human feedback on a Piece easier: inline at the exact span, one gesture from
selection to comment or Pass request, one-click accept/decline of a suggested
diff, a human counter-suggestion on top of a Guardian's, Pin capture — under
this repo's settled constraints (Markdown Bundle records canonical, HTML a
generated projection, trace local, main session controls sub-agents,
dependency-light Node). Repository files are cited by path.

Citation keys (`[W3C-ANNO]`, `[VSCODE-COMMENTS]`, …) link to
[Primary sources](#primary-sources). Items marked **unverified** were not
checked against a primary source in this session and are not load-bearing.

## Verdict

- **The served companion survives the evidence, and it is the top
  recommendation.** The user's position — "we need to serve the solution
  somewhere, not just render an HTML, because there is no HTML renderer" —
  checks out in this environment: no documented OpenCode/Rune surface renders
  a local HTML file interactively (§3.2), and the static file's state lives
  only in page memory, returning to the agent only as a downloaded JSON the
  human must find and hand back in chat (`skills/writing/scripts/render-review.mjs`,
  thread-state and export code). A one-command server mode in the *same*
  script — Node built-in HTTP only, bound to loopback, serving the identical
  generated page and accepting the identical export payload by POST into the
  existing idempotent import — removes the hand-back entirely while keeping
  every settled constraint. The static `render` + sidecar export stays as the
  graceful-degradation path (§2, final section).
- **The devcontainer objection to serving is weaker than it looks.** This
  template already runs exactly this shape: the Browse relay listens on
  `127.0.0.1:19988` inside the container, the port is forwarded to the host,
  and pairing uses a code (`README.md` "Browse"; `AGENTS.md` Browser section;
  `.devcontainer/devcontainer.json`). The template also sets
  `remote.autoForwardPorts: true`. Serving a review page on a forwarded
  localhost port is therefore a proven pattern *in this repo*, not new
  infrastructure (§2.2).
- **Fold one static-side improvement into the same prototype regardless of
  transport:** move the selection bar from the sticky header to a floating
  toolbar anchored at the actual selection. Today the gesture "select text →
  comment / `@unslop on selection`" is initiated in the header, far from the
  span (§1.1). The floating bar is the PR-review gesture the user described,
  and it works in both served and static modes.
- **Editor-integrated feedback (VS Code Comments API) is the credible
  runner-up** — threads anchored to ranges in the visible editor, no port
  forwarding at all [VSCODE-COMMENTS] — but it means shipping and installing
  a VS Code extension from a repo whose contract is dependency-light skill
  scripts. Rank 2, not now (§3.1).
- **Hosted suggestion systems have the best gestures and the wrong home.**
  GitHub's drag-select → suggestion → one-click "Commit suggestion"
  [GH-REVIEW] [GH-APPLY] and Gerrit's side-by-side draft comments [GERRIT-UI]
  both require the trace to live on a hosted service, which reverses this
  repo's settled local-trace constraint. Hypothesis embeds with one script
  tag but defaults to its hosted service [HYPO-CLIENT]. Assessed honestly in
  §4; none is recommended without reversing a settled decision.
- **Adopt W3C selector fields in the export payload as a cheap fast-follow.**
  `TextQuoteSelector` (exact + prefix + suffix) [W3C-QUOTE] disambiguates
  repeated quotes more robustly than the current bare quote + occurrence
  index; `TextPositionSelector` [W3C-POS] is a useful hint but brittle by the
  spec's own account. This is interoperability, not a UX fix (§5).
- **No evidence was found against serving.** The only renderer surfaces that
  could make a static file interactive without a server are in-editor ones
  (VS Code webviews [VSCODE-WEBVIEW], Comments API [VSCODE-COMMENTS],
  inline-chat selection affordance [VSCODE-INLINECHAT]) — all of which
  require building an extension. In OpenCode V2 docs, no local-HTML-file
  rendering surface is documented (§3.2, **unverified** beyond the searched
  index/pages).

## Current surface and constraints (from this repo)

- **Canonical records, generated projection.** `review.html` is never a
  source of truth; the renderer derives it from the Piece + `critique.md` +
  `trace.md` (`skills/writing/references/html-review.md`).
- **Already inline, already one-click.** Comments render as collapsed
  threads directly under the block holding their quoted anchor, with
  Accept suggestion / Decline / Pin / Comment on the thread head and
  `-old/+new` diffs per Alternative (`html-review.md`; `render-review.mjs`
  `threadHtml`, `renderPiece`).
- **State is volatile and return is manual.** Browser state is an in-memory
  JS object; the only way out is a Blob download named
  `reactions-export.json`, handed back in chat and imported with content
  fingerprints so re-imports add nothing (`render-review.mjs`, JS block and
  `importReactions`; pinned by `tests/writing-renderer.test.mjs`).
- **Static persistence inside the file is unreliable exactly where the user
  is.** `localStorage` throws a `SecurityError` when the origin uses the
  `file:` scheme [MDN-LOCALSTORAGE]; the File System Access API can write a
  chosen file but must run in a secure context from a user gesture
  [CHROME-FSA]. A served `http://127.0.0.1` page has a normal origin, which
  is an underappreciated side-benefit of serving.
- **Ports in the shipped template.** `.devcontainer/devcontainer.json`
  forwards only `19988` (the Browse relay) and sets VS Code
  `remote.autoForwardPorts` / `remote.restoreForwardedPorts` to `true`.
  `tests/dist.test.mjs` pins the exact string `"forwardPorts": [19988]` in
  the generated payload — baking a review port into the template is a
  deliberate change touching that pin plus a `just dist` regeneration.
- **Precedent for a token-paired localhost write-capable server.** The
  Browse relay runs inside the container on `127.0.0.1:19988`; the human
  runs `browse pair` and enters the code in the extension; pairing tokens
  persist in a per-project volume (`README.md`; `AGENTS.md`). A review
  server needs the same ingredients minus persistence: loopback bind,
  per-run token, forwarded port (§2.2).

## Criteria

Distilled from the user's pain, plus the follow-up steer's environment tests:

- **(a)** Feedback sits inline at the exact span (PR-review style).
- **(b)** One gesture: select text → comment, or select text → Pass request.
- **(c)** Accept/decline a diff suggestion in one click.
- **(d)** Human can add their own counter-suggestion on top of a suggestion.
- **(e)** Pin/taste capture in the same gesture flow.
- **(f)** Works offline/locally; trace stays local and Markdown-canonical.
- **(g)** Implementation effort in this repo (Node 26, no root
  `package.json`, dependency-light, static-first).
- **(h)** Friction in a devcontainer (`file:` blocked, ports unforwarded).
- **(R)** *(steer)* Reachable in the user's environment, where there is no
  HTML renderer for a bare file.
- **(W)** *(steer)* Feedback writes back without a chat hand-off.

## 1. Static HTML + sidecar export (current approach)

### 1.1 Strengths and limits

Strengths, verified in the shipped code: fully offline and dependency-free;
the same file is the portable artefact; import is idempotent by content
fingerprint, so the hand-back can be repeated safely
(`tests/writing-renderer.test.mjs`).

Limits, verified in the shipped code and platform docs:

- **Volatile state.** Reloading or closing the page loses every click and
  typed field; there is no persistence layer in the generated JS.
- **Manual return leg.** The human must locate the downloaded JSON and
  attach it in chat — the exact step the user experiences as friction.
- **Selection bar distance.** The comment/Pass controls live in the sticky
  header (`#selection-list` region), not at the selection. The gesture
  exists, but it is not the "select → act there" gesture PR review trains.
- **No renderer in the viewing path.** In this devcontainer the file sits
  on the container filesystem; a host-browser `file:` URL does not address
  it (user-stated context), and per-origin browser storage is unavailable
  on `file:` origins [MDN-LOCALSTORAGE]. The File System Access API could
  save back to a user-picked file, but requires a secure context and a user
  gesture per save [CHROME-FSA] and is documented by Chrome for Developers
  (**unverified** for other browsers).
- Rigid fields remain available but optional; the collapsed-thread design
  already avoids form-first review. The remaining pain is transport and
  the selection gesture's location, not the thread shape.

### 1.2 Standards it could adopt

The export payload could additionally carry W3C selectors (§5) — valuable
for robustness and interop, orthogonal to the transport problem.

Scores: (a) ● (b) ◐ header-bar only (c) ● (d) ● (e) ● (f) ● (g) ● done
(h) ○ in the container→host path (R) ○ (W) ○.

## 2. Local companion server (one-command, same-origin POST into the Bundle)

### 2.1 Shape and prior art

The pattern — a page served locally whose scripts `POST` feedback to a
localhost endpoint that owns the files — is the same shape VS Code documents
for webviews: scripts in a webview cannot touch the host, so they exchange
JSON messages with the extension host that owns the workspace
[VSCODE-WEBVIEW]. Node's official HTTP docs show the dependency-free version
of the server half, including binding explicitly to loopback
(`proxy.listen(1337, '127.0.0.1', …)` in the `node:http` source docs)
[NODE-HTTP]. The W3C Annotation Protocol standardises a fuller CRUD version
of this transport [W3C-PROTO], but a single POST that reuses the existing
fingerprinted import is proportionate; adopting the Protocol's container
semantics is explicitly not proposed (§5).

In this repo the shape is already running: the Browse relay accepts
connections from the host's Chrome extension over the forwarded
`localhost:19988`, gated by a pairing code the user enters manually
(`AGENTS.md`; `README.md`).

### 2.2 Binding, token, port, lifecycle (this repo's facts)

- **Bind loopback only.** `server.listen(port, '127.0.0.1', …)` — the
  official-docs example binds exactly this way [NODE-HTTP]. The forwarded
  port then appears on the host as localhost, which is the intended path
  and nothing more. Never `0.0.0.0`: the container network namespace would
  otherwise expose a write-capable endpoint beyond the forward.
- **Forwarding.** The devcontainer spec defines `forwardPorts` as ports
  "always forwarded from inside the primary container to the local machine"
  and notes some ports "cannot be auto-forwarded" — implying auto-forward
  is the normal path and `forwardPorts` the guarantee [DEVCONT-SPEC]. This
  template sets `remote.autoForwardPorts: true` and
  `remote.restoreForwardedPorts: true`
  (`.devcontainer/devcontainer.json`), so a detected listening port should
  be forwarded and announced in VS Code's Ports view without a template
  change (**unverified** for the user's exact host setup — the prototype's
  step 0 tests this; the Ports view allows manual forwarding of any port,
  and its Forwarded Address opens in the host browser [VSCODE-PORTS]).
  Baking a fixed review port into `forwardPorts` remains available, at the
  cost of updating the `tests/dist.test.mjs` pin and regenerating the
  payload — the same deliberate step the Browse port took.
- **Token.** Per-run random token, generated at server start, embedded only
  in the *served* HTML (never written to the on-disk `review.html`), sent
  by the page as a custom header on POSTs. A custom header makes the
  request non-simple, so browsers preflight cross-origin calls with the
  intended method/headers [MDN-CORS]; a random site in the host browser
  cannot read the token (same-origin policy) and cannot forge the header
  without preflight. Server checks: token equality, `Content-Type:
  application/json`, body size cap, `schemaVersion` + piece match (the same
  validation `importReactions` already performs). This mirrors the Browse
  pairing model minus persistence: a fresh token per Round is a feature —
  yesterday's bookmarked URL goes dead when the server stops.
- **Lifecycle.** One server process per Piece/Round, started by the Editor
  (main session) alongside rendering, stopped with Ctrl-C at Round end. No
  daemon, pidfile, or state beyond token + paths in v1. Port conflicts:
  default to an ephemeral port (`listen(0)`), which Node supports and which
  the printed URL reports; a fixed `--port` option exists for the
  `forwardPorts` template path. Multiple Pieces can be served in parallel
  precisely because ports are ephemeral.
- **Freshness.** Regenerate the HTML per GET from disk (the renderer is
  deterministic and fast), so Editor edits between Rounds appear on refresh
  with no watch machinery. While a Round is live, the server holds no
  document state.
- **Write serialisation.** POSTs funnel into the extracted import function;
  in-process serialisation (the payload handler is synchronous file I/O,
  as today's import is) plus content fingerprints make concurrent or
  repeated autosaves safe — re-POSTing the whole current reactions payload
  is idempotent by construction.

### 2.3 Graceful degradation

Serving is an *additional* mode of the same script, not a replacement:
`render` still writes `review.html`; the served page's JS attempts the
same-origin POST and, on failure (e.g. the file was opened offline), the
existing Export button download remains the return leg, imported by the
existing `import` command with identical fingerprints. Nothing in the
Bundle schema changes.

### 2.4 Assessment

Scores: (a) ● same page (b) ● with the floating selection toolbar (c) ●
(d) ● (e) ● (f) ● writes only `trace.md` via the existing import (g) ◐ one
script, no dependencies, moderate-small diff (h) ◐ one forwarded port,
auto-forward expected, manual Ports-view fallback (R) ● forwarded
localhost is the proven Browse path (W) ● direct POST, autosaved.

Explicit steer scores for the served option: **reachable: yes** (same
mechanism as the template's existing forwarded relay port); **write-back
without hand-off: yes** (POST → fingerprinted trace append, autosaved on
change); **devcontainer friction: low** (no template change if
auto-forward holds — step-0 test in the prototype; worst case one added
`forwardPorts` entry + pin update).

## 3. Editor-integrated feedback

### 3.1 VS Code

- **Comments API.** `CommentController.createCommentThread(uri, range,
  comments)` displays threads "in visible text editors … and Comments
  Panel"; a `CommentingRangeProvider` controls where users may comment;
  threads support reply, collapse state, `contextValue` actions, and
  reactions via a handler [VSCODE-COMMENTS]. Anchors are editor `Range`s
  in the source document — adjustments when the Markdown changes are the
  extension's problem, the same orphaning the Bundle already handles by
  quote.
- **Accept-in-one-click** would be an extension command applying a
  `WorkspaceEdit`; code-action providers are registrable per-DocumentSelector
  [VSCODE-COMMENTS] (**unverified** as a complete accept-flow design).
- **Selection → prompt already exists.** VS Code can show a hint at the
  cursor inside a selection offering inline chat, explain, and "starting a
  code review of the selection" [VSCODE-INLINECHAT] — criterion (b) natively
  for chat, though recording the outcome into a Bundle trace is still
  extension work.
- **Webview panels** render arbitrary HTML inside the editor with JSON
  message passing to the extension host [VSCODE-WEBVIEW] — i.e. the current
  `review.html` could be hosted by an extension with no port at all.
- **Small-browser surface (flagged unverified):** no VS Code "open local
  HTML file interactively" built-in was verified in this session beyond
  webviews/extensions.

Effort in this repo: high. An extension means a manifest/`package.json`,
build and sideload/publish mechanics, and a second installable artefact
next to the skill — against the dependency-light, script-only grain
(criterion g). It also relocates review from rendered prose to raw
Markdown ranges; whether the user wants to read the Piece as source during
review is **unverified**.

Scores (extension): (a) ● source ranges (b) ● (c) ◐ by design (d) ●
(e) ◐ reactions/context actions ≠ Pin semantics without custom mapping
(f) ● extension writes Bundle (g) ○ (h) ● no ports (R) ● in-editor
(W) ● message passing to host.

### 3.2 OpenCode / Rune surfaces

Searched: the V2 docs index (`llms.txt`) and the Plugins/TUI pages
[OPENCODE-INDEX] [OPENCODE-PLUGINS]. Findings:

- Plugins have server parts ("adds tools, hooks, integrations, commands,
  and agents"), TUI parts, and an experimental GUI part for OpenCode
  Desktop loaded from a `plugin.toml` manifest [OPENCODE-PLUGINS]. Whether
  a GUI part can host an arbitrary local review page and write Bundle files
  is **unverified** (experimental, sparse docs).
- **No documented surface renders a local HTML file interactively.** This
  is scoped absence-of-evidence (index + plugin/TUI pages read), marked
  unverified as a universal claim — but it is the evidence available, and
  it supports the user's premise rather than assuming a renderer exists.
- Rune-specific surfaces: no primary documentation was located in this
  repo or the OpenCode docs index (**unverified**).

Scores: not actionable without verifying a surface exists; treat as
unknown, not as a plan.

### 3.3 Obsidian and other Markdown editors

Obsidian's first-party comment syntax wraps text in `%%…%%`, visible only
in Editing view, with block comments spanning lines [OBS-COMMENTS]. That
is a hidden-notes mechanism inside the document itself: no threads, no
suggestion diffs, no accept/decline, no Pin, and comments live *in* the
Piece (violating the Bundle/Piece separation if used for review).
Plugin-based suggestion modes were not verified against Obsidian primary
docs in this session (**unverified**); even if available, the Piece would
have to live in a vault and the Bundle mapping would be custom.

Scores (%% comments): (a) ◐ inline but invisible in reading view (b) ○
(c) ○ (d) ○ (e) ○ (f) ◐ local but pollutes the canonical Piece (g) ● zero
(h) ● (R) ● if Obsidian is the viewing path (W) ○.

## 4. Hosted / collaborative suggestion systems

### 4.1 GitHub PR suggestions

Verified flow: hover lines in "Files changed", drag to select, "Make a
Suggestion" copies the lines into a ```` ```suggestion ```` block the
commenter edits; the PR author applies with **Commit suggestion** (own
commit) or **Add suggestion to batch → Commit suggestions** [GH-REVIEW]
[GH-APPLY]. GitHub's own summary: reviewers "suggest changes that the pull
request author can apply directly from your comment" [GH-COMMENT]. This is
the gesture vocabulary the user is asking for — and it is inseparable from
a hosted PR: per-Round branches, diffs of the Markdown source, and the
trace living in GitHub comments. That reverses the settled
no-GitHub-by-default / local-trace constraint.
**What would have to change:** an explicit decision to host Pieces in GitHub
PRs and treat PR comments as (a mirror of) the trace, plus a mapping from
suggestion blocks back to Comment/Reaction records. Not recommended.

Scores: (a) ● (b) ● (c) ● (d) ● edit-before-post (e) ○ (f) ○ (g) ○ (h) ○
(R) ● hosted (W) ◐ writes to GitHub, not the Bundle.

### 4.2 Gerrit

Gerrit's web UI offers side-by-side diffs, inline comments drafted locally
and published together via Reply/SEND, and a "Suggest fix" feature listed
as WIP in its own UI documentation [GERRIT-UI]. Same verdict shape as
GitHub, plus self-hosting a Gerrit server: the trace's home moves off the
local Bundle. Not recommended. (WIP maturity of Suggest fix is
**unverified** beyond that listing.)

Scores: (a) ● (b) ● (c) ◐ WIP (d) ● (e) ○ (f) ○ (g) ○ (h) ○ (R) ● hosted
(W) ◐.

### 4.3 Hypothesis (web annotation)

The Hypothesis client "is a client for the Hypothesis web annotation
service" and can be embedded in a page with one script tag
(`https://hypothes.is/embed.js`) [HYPO-CLIENT]. Ergonomically this is
attractive — selection-anchored annotation on the rendered page — but by
default annotations are stored by the hosted service, on documents
addressed by URL. A served review page could embed the client, yet the
annotations would leave the local trace unless the server is self-hosted
(the `h` service is open source [HYPO-CLIENT]; self-host effort
**unverified**), and anchors would target the rendered DOM, still needing
translation back to Markdown spans — i.e. the companion server of §2 plus
a foreign annotation store. The W3C-shaped payload (§5) captures the real
benefit at a fraction of the cost.

Scores: (a) ● DOM-anchored (b) ● (c) ○ no suggestion-apply semantics
(d) ◐ (e) ○ (f) ○ default hosted (g) ◐ embed trivial, store not (h) ◐ needs
the served page anyway (R) ◐ (W) ○ without custom glue.

### 4.4 Google Docs suggestion mode

The official suggestion-mode help page was **not located** in this
session (support search is JS-rendered; no primary page verifying the
editing/suggesting modes, accept-reject gestures, or Markdown export
fidelity was fetched). Claims about its UI are therefore unverified and
not load-bearing: the family is already disqualified by criterion (f) —
suggestions would live in a hosted Google document, not the local
Markdown Bundle — regardless of gesture quality.

## 5. Annotation standards and formats

- **W3C Web Annotation Data Model** [W3C-ANNO]: an Annotation relates
  Bodies (comments) to Targets (the Piece), with motivations (e.g.
  `commenting`) and SpecificResource selectors. The model "does not
  prescribe a transport protocol" [W3C-ANNO] — it standardises the payload
  shape, leaving transport (our POST, §2) to us.
- **Text Quote Selector** [W3C-QUOTE]: `exact` plus optional `prefix`/
  `suffix` context "to distinguish between multiple copies of the same
  sequence of characters". Strictly stronger than the current
  quote + `anchor-occurrence` index: prefix/suffix survive insertions
  elsewhere in the document. Cheap to add at render/import time.
- **Text Position Selector** [W3C-POS]: start/end character offsets in the
  normalised text stream. The spec itself warns this "is very brittle with
  regards to changes" — useful as a rendering hint alongside the quote,
  never as the anchor of record.
- **Annotation Protocol** [W3C-PROTO]: a W3C Recommendation (2017) for
  HTTP/LDP CRUD of annotation containers. A standards-conformant companion
  server *could* expose it, but its container semantics exceed the single
  append-only import this workflow needs; effort **unverified**, benefit
  speculative. Borrow the payload shapes, not the protocol.
- **Markdown-native comments:** Obsidian `%%…%%` [OBS-COMMENTS] (editing-view
  only, §3.3) and HTML comments `<!-- … -->` for hiding text from other
  apps [OBS-COMMENTS]. No primary source checked defines a standardised
  Markdown *suggestion* syntax (tracked insertions/deletions with
  accept/decline); scoped claim, **unverified** beyond sources read here.

Scores (adopting selector fields): improves (a) robustness of anchoring;
no direct effect on (b)–(e), (h), (R), (W); (g) ● small.

## 6. Agent-native channels

- **Selection → prompt flows.** VS Code's inline-chat affordance at a
  selection [VSCODE-INLINECHAT] and the current in-page Pass buttons are
  the same gesture in different hosts. In-page, it already satisfies (b)
  for Pass requests (suggestions only, never direct edits — by the skill's
  contract). The gap is location (header vs at-selection), fixed by the
  floating toolbar in the prototype.
- **MCP tools.** The MCP specification defines tool discovery (`tools/list`)
  and invocation (`tools/call`) with JSON-Schema inputs [MCP-TOOLS]. An MCP
  server could expose e.g. `record_reaction` / `request_pass` tools — but
  MCP tool calls are agent-initiated: the human still needs a surface to
  originate feedback, and the agent is already able to record chat
  Reactions. MCP solves agent↔tool plumbing, not human↔document feedback.
  (OpenCode plugin *server parts* similarly "add tools" [OPENCODE-PLUGINS]
  — same reasoning.) MCP could complement §2 later (e.g. the server also
  registering read tools), but it is not the feedback surface.
- **Browser extensions.** The Browse extension in this very environment is
  proof of the pattern: an extension on the host browser talking to a
  loopback relay in the container with a pairing code ( §2.1, `README.md`).
  A dedicated review extension (select text on any served/rendered Piece →
  send to the Bundle) is conceivable, but the served page already puts the
  gesture *in* the document; an extension adds install/pairing friction
  beyond token-in-page and only pays off for Pieces rendered outside the
  review page. Not recommended over §2.
- **CLI/TUI selection gestures.** No primary source verified a
  selection-to-feedback gesture in OpenCode's TUI in this session
  (**unverified**); chat Reactions remain the equally-valid channel the
  skill already documents.

Scores (as complements): (b) ◐ native selection prompts exist in-editor
(f) ● if they write via the same import (g) ◐–○ by surface (R) ◐ (W) ○
agent-mediated.

## Comparison matrix

● full ◐ partial ○ none. Effort column: ● = trivial in this repo.

| Option | a inline | b select→ | c 1-click | d counter | e pin | f local | g effort | h container | R reachable | W write-back |
| --- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| 1. Static HTML + sidecar (current) | ● | ◐ | ● | ● | ● | ● | ● | ○ | ○ | ○ |
| 2. Companion server (same script) | ● | ● | ● | ● | ● | ● | ◐ | ◐ | ● | ● |
| 3a. VS Code extension (Comments API/webview) | ● | ● | ◐ | ● | ◐ | ● | ○ | ● | ● | ● |
| 3b. Obsidian `%%` comments | ◐ | ○ | ○ | ○ | ○ | ◐ | ● | ● | ● | ○ |
| 4a. GitHub PR suggestions | ● | ● | ● | ● | ○ | ○ | ○ | ○ | ● | ◐ |
| 4b. Gerrit | ● | ● | ◐ | ● | ○ | ○ | ○ | ○ | ● | ◐ |
| 4c. Hypothesis embed | ● | ● | ○ | ◐ | ○ | ○ | ◐ | ◐ | ◐ | ○ |
| 5. W3C selectors in payload (add-on) | ◐ | – | – | – | – | ● | ● | ● | – | – |
| 6. MCP/plugin tools (complement) | ○ | ◐ | ○ | ○ | ○ | ● | ◐ | ● | ◐ | ○ |

**Served option, explicit steer scores:** reachable-in-environment ●
(forwarded localhost — the template's existing Browse-relay mechanism);
write-back without chat hand-off ● (same-origin POST → existing
fingerprinted import, autosaved); devcontainer port friction ◐ (ephemeral
port + auto-forward expected [DEVCONT-SPEC], Ports-view manual forward as
fallback [VSCODE-PORTS], fixed `forwardPorts` entry available at the cost
of a `tests/dist.test.mjs` pin update).

## Ranked shortlist

1. **Companion server mode in `render-review.mjs`** (recommended; sketch in
   the final section). Same generated page, same import semantics, loopback
   bind, per-run token, ephemeral port, autosave POSTs, static export kept
   as fallback. Directly answers (R) and (W) with evidence from this repo's
   own Browse relay pattern.
2. **VS Code extension** (defer). The only option that removes ports
   entirely and puts threads in the editor's own gutter
   [VSCODE-COMMENTS] [VSCODE-WEBVIEW], at the cost of a second artefact
   and leaving rendered-prose reading behind. Revisit if the served page
   proves insufficient or if review-in-editor becomes the primary path.
3. **W3C-shaped export payload** (fast-follow with #1 or standalone). Add
   `TextQuoteSelector` prefix/suffix (and optionally position hints) to
   anchors under a schemaVersion bump [W3C-QUOTE] [W3C-POS]. Interop and
   orphan-resilience, not a gesture improvement.

Explicitly not shortlisted: GitHub/Gerrit/Google hosted suggestion modes
(reverse the local-trace decision); Hypothesis hosted (annotations leave
the machine by default [HYPO-CLIENT]); Obsidian `%%` (no suggestion
semantics [OBS-COMMENTS]); MCP-only channels (agent-mediated, no human
origin surface [MCP-TOOLS]).

## Unknowns and unverified items

- **Auto-forward behaviour in the user's exact setup.** Whether an
  ephemeral listening port is auto-forwarded and surfaced with a
  browser-openable Forwarded Address under this template's
  `remote.autoForwardPorts: true` was not reproduced in this session
  (spec + setting are cited; behaviour is step 0 of the prototype).
  [DEVCONT-SPEC] [VSCODE-PORTS]
- **OpenCode Desktop GUI plugins / Rune surfaces.** Whether they can host
  local HTML and write workspace files is unverified; GUI part is marked
  experimental in the plugin docs. [OPENCODE-PLUGINS] Absence of a
  documented HTML renderer is scoped to the searched index/pages.
  [OPENCODE-INDEX]
- **VS Code accept-suggestion flow.** Code-action registration is verified
  [VSCODE-COMMENTS]; an end-to-end "Accept suggestion" thread action
  design was not prototyped or further verified.
- **Google Docs suggestion mode.** Official help page not located;
  all UI specifics unverified (§4.4). Family disqualified on (f) regardless.
- **Hypothesis self-hosting effort and Gerrit "Suggest fix" maturity:**
  unverified beyond linked repos' existence [HYPO-CLIENT] and the WIP
  listing [GERRIT-UI].
- **File System Access in non-Chrome browsers** and any VS Code built-in
  interactive HTML-file viewer: unverified [CHROME-FSA].
- **W3C Annotation Protocol implementation cost** for a conformant
  companion server: unverified; deliberately not proposed (§5).
- **Obsidian plugin suggestion modes:** unverified against primary docs.
- **Measured benefit of margin-rail thread layouts** vs the shipped
  inline-below-block threads: no primary source checked; prototype keeps
  the shipped layout (§ final section).

## Primary sources

### Repository files (cited by path in text)

- `skills/writing/SKILL.md`; `skills/writing/references/html-review.md`;
  `skills/writing/scripts/render-review.mjs`
- `tests/writing-renderer.test.mjs`; `tests/dist.test.mjs`
- `.devcontainer/devcontainer.json`; `AGENTS.md`; `README.md`

### References

- [W3C-ANNO] — W3C, *Web Annotation Data Model*, Recommendation 23 Feb 2017
  (body/target model; selectors; "does not prescribe a transport protocol"):
  https://www.w3.org/TR/annotation-model/
- [W3C-QUOTE] — same spec, §4.2.4 Text Quote Selector (`exact`/`prefix`/`suffix`):
  https://www.w3.org/TR/annotation-model/#text-quote-selector
- [W3C-POS] — same spec, §4.2.5 Text Position Selector (start/end; brittleness note):
  https://www.w3.org/TR/annotation-model/#text-position-selector
- [W3C-PROTO] — W3C, *Web Annotation Protocol*, Recommendation 23 Feb 2017:
  https://www.w3.org/TR/annotation-protocol/
- [VSCODE-COMMENTS] — VS Code API reference & `vscode.d.ts` source
  (`CommentController.createCommentThread`, `CommentingRangeProvider`,
  `CommentThread`, `registerCodeActionsProvider`):
  https://code.visualstudio.com/api/references/vscode-api and
  https://raw.githubusercontent.com/microsoft/vscode/main/src/vscode-dts/vscode.d.ts
- [VSCODE-WEBVIEW] — VS Code, *Webview* extension guide (message passing
  `postMessage` / `message` events; webview scripts lack host API access):
  https://code.visualstudio.com/api/extension-guides/webview
- [VSCODE-INLINECHAT] — VS Code docs, *Inline Chat* (selection hint offering
  chat input, explain, code review of the selection):
  https://code.visualstudio.com/docs/chat/inline-chat
- [VSCODE-PORTS] — VS Code docs, *Port Forwarding* (Ports view, Forward a
  Port, Forwarded Address, private-by-default ports):
  https://code.visualstudio.com/docs/debugtest/port-forwarding
- [DEVCONT-SPEC] — Dev Container spec, `devcontainer.json` reference
  (`forwardPorts`: always forwarded; ports that cannot be auto-forwarded):
  https://containers.dev/implementors/json_reference/
- [GH-REVIEW] — GitHub Docs, *Reviewing proposed changes in a pull request*
  (drag-select lines; ```` ```suggestion ```` blocks):
  https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/reviewing-proposed-changes-in-a-pull-request
- [GH-APPLY] — GitHub Docs, *Incorporating feedback in your pull request*
  (**Commit suggestion** / **Add suggestion to batch → Commit suggestions**):
  https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/incorporating-feedback-in-your-pull-request
- [GH-COMMENT] — GitHub Docs, *Commenting on a pull request* ("suggest changes
  that the pull request author can apply directly from your comment"):
  https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/commenting-on-a-pull-request
- [GERRIT-UI] — Gerrit Documentation, *User Review UI* (side-by-side diff,
  inline draft comments published via Reply, "Suggest fix (WIP)"):
  https://gerrit-review.googlesource.com/Documentation/user-review-ui.html
- [HYPO-CLIENT] — Hypothesis Client README (client for the Hypothesis web
  annotation service; embeddable) and *How to Add Hypothesis to Your Website*
  (one-line `embed.js` script tag):
  https://raw.githubusercontent.com/hypothesis/client/main/README.md and
  https://h.readthedocs.io/projects/client/en/latest/publishers/embedding.html
- [MCP-TOOLS] — Model Context Protocol specification (2025-06-18), *Tools*
  (`tools/list`, `tools/call`):
  https://modelcontextprotocol.io/specification/2025-06-18/server/tools
- [NODE-HTTP] — Node.js `node:http` documentation source (loopback bind
  example `listen(1337, '127.0.0.1', …)`):
  https://raw.githubusercontent.com/nodejs/node/main/doc/api/http.md
- [MDN-LOCALSTORAGE] — MDN, `Window.localStorage` (per-origin storage;
  `SecurityError` for `file:`/invalid origins):
  https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage
- [MDN-CORS] — MDN, *CORS* (preflight requests carry intended method/headers;
  same-origin policy for `fetch`):
  https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS
- [CHROME-FSA] — Chrome for Developers, *File System Access API*
  (`showSaveFilePicker`; secure context + user gesture required):
  https://developer.chrome.com/docs/capabilities/web-apis/file-system-access
- [OBS-COMMENTS] — Obsidian Help (source), *Basic formatting syntax §Comments*
  (`%%…%%` editing-view-only comments; HTML comments to hide text elsewhere):
  https://raw.githubusercontent.com/obsidianmd/obsidian-help/master/en/Editing%20and%20formatting/Basic%20formatting%20syntax.md
- [OPENCODE-INDEX] — OpenCode V2 docs index (page inventory searched for a
  local-HTML rendering surface):
  https://opencode.ai/docs/llms.txt
- [OPENCODE-PLUGINS] — OpenCode, *Building plugins* (server part adds tools/
  hooks; TUI part; experimental GUI part via `plugin.toml`):
  https://opencode.ai/docs/build/plugins

## Final section: prototype sketch for the top recommendation

*Research only — nothing here is implemented. Scope: the smallest change to
`render-review.mjs` that makes the served path real, preserving every
settled contract.*

**Step 0 — verify the port path (10 minutes, no code).** Start any static
server on an ephemeral port in this devcontainer and confirm, in the user's
VS Code, that the Ports view shows it auto-forwarded with a host-browser
Forwarded Address. If yes: ephemeral-port design stands, template
unchanged. If no: fall back to a fixed port added to `forwardPorts` in
`.devcontainer/devcontainer.json`, update the pin in `tests/dist.test.mjs`,
and regenerate via `just dist` (the Browse port is the precedent).

**New command, same script, no dependencies:**

```sh
node <skill-dir>/scripts/render-review.mjs serve \
  --piece <piece.md> --bundle <bundle-dir> [--port 0]
```

**What changes in `render-review.mjs`:**

1. *Refactor, don't rewrite:* extract `buildHtml(pieceText, bundleDir)` from
   today's `render()` (the string currently written to disk) and
   `importPayload(payload, bundleDir)` from `importReactions()` (validation
   + fingerprint append of `trace.md`). `render` and `import` become thin
   wrappers; `tests/writing-renderer.test.mjs` must pass unchanged — that is
   the regression contract.
2. *Server:* `node:http` `createServer` [NODE-HTTP], bound to
   `127.0.0.1` [NODE-HTTP], ephemeral port by default. Routes:
   `GET /` → regenerate via `buildHtml()` per request, inject the per-run
   token into a `<script>` config the page reads (the on-disk
   `review.html` never contains it); `POST /reactions` → require token
   header + `application/json` + size cap, then `importPayload()` and reply
   `{imported, duplicates}`; `GET /healthz` → `ok`. Prints the URL and the
   forwarded-address hint; Ctrl-C exits. No other routes, no static file
   serving from disk paths.
3. *Page JS:* debounce-autosave — after any thread action, field edit, or
   selection addition, POST the *same payload object the Export button
   builds today* (fingerprints make whole-state re-POSTs idempotent), and
   show a small status pill ("Not saved → Saving… → Saved · N imported").
   On fetch failure (offline file), silently revert to today's behaviour:
   the Export button remains the manual leg.
4. *Floating selection toolbar:* clone the header selection-bar controls
   into a `position: fixed` element placed at
   `selection.getRangeAt(0).getBoundingClientRect()` on `selectionchange`
   (hidden when collapsed/outside the Piece). Same handlers, same state
   arrays — only the bar's location changes. This ships in both modes and
   is independently justified by criterion (b).

**What stays identical:** Bundle schema and IDs; `critique.md`/`trace.md`
formats; fingerprint algorithm including the pre-pin compatibility shape;
`render` output bytes for the file path (aside from no token, which only
the served copy receives); the `import` CLI; inline collapsed threads and
their actions; the "Pass never edits" contract; SKILL.md's Round flow,
except step 6 gains "or serve" wording. `html-review.md` documents the new
mode, the loopback/token posture, and the static fallback.

**Explicitly out of scope for the prototype:** W3C Annotation Protocol
conformance (§5 — selector fields are a separate fast-follow); margin-rail
thread layouts (no primary-source evidence measured better than the shipped
inline threads); VS Code extension work (§3.1, rank 2); any change to the
shipped devcontainer template unless step 0 fails; persistence of drafts
server-side beyond the trace (autosave writes Reactions as today's import
does — a changed mind in the browser is a new trace entry, consistent with
append-only history).

**Assumption stated:** if auto-forward works (step 0), no template change
ships with the prototype; the fixed-port/`forwardPorts` path is the named
fallback, not the default.
