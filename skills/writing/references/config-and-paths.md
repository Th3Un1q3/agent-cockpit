# Configuration and paths

Configuration over convention: every user-facing location is config-driven.
Fixed conventions exist only to bootstrap discovery and as shipped defaults.

## Layers and precedence

Effective paths resolve per Piece, highest first:

1. The human's instruction or the Piece's Brief (e.g. a named `bundlePath`).
2. Project config: the nearest ancestor `.writing/config.jsonc`, searching
   upward from the Piece's directory (or the working directory for a
   homeless Piece).
3. Global config: `~/.writing/config.jsonc`.
4. Shipped defaults (below).

An explicit config path named by the human at intake outranks discovery.
Scalar keys from a higher layer replace lower layers; arrays (such as
`passesDirs`) replace, never merge. Setting `globalTastePath` to `null` or
`false` in a project config disables the global Taste profile *for that
project* — a deliberate stop, not a missing value.

Relative paths resolve against the directory of the file that defines them
(project config: its own directory; global config: `~/.writing/`; Brief
values: the Piece's directory). Absolute paths are allowed anywhere.

At Bundle creation, resolve and record the effective `bundlePath`,
`tastePath`(s), `passesDirs`, and `scratchRoot` in the Brief header and as
a trace event. Later config edits never silently move an existing Bundle or
Taste file; relocation happens only on the human's request, moving the
directory intact and tracing old → new.

## Keys

```jsonc
{
  // .writing/config.jsonc — paths only; prose rules live in Pass files.
  "bundlePath": "docs/guide-x.writing",   // default: <piece>.writing beside the Piece
  "tastePath": ".writing/taste.md",       // default: <project-root>/.writing/taste.md
  "globalTastePath": "~/.writing/taste.md", // null/false disables the global profile
  "passesDirs": [".writing/passes"],      // ordered; skill builtins always last
  "scratchRoot": ".tmp"                   // homeless Pieces; default below
}
```

"Project root" means the nearest ancestor containing the project config, or
a `.git` entry, of the Piece. Shipped defaults when no layer sets a key:

| Key | Shipped default |
| --- | --- |
| `bundlePath` | `<piece-path>.writing` beside the lead Piece file |
| `tastePath` | `<project-root>/.writing/taste.md`; homeless Pieces use the global Taste path |
| `globalTastePath` | `~/.writing/taste.md` |
| `passesDirs` | `[<project-root>/.writing/passes]` |
| `scratchRoot` | `<project-root>/.tmp`, else `~/.writing/scratch` |

Not configurable, by design: the Bundle's internal record filenames
(`discovery.md`, `brief.md`, `critique.md`, `trace.md`, `versions/`),
snapshot naming, `review.html` inside the Bundle, and the skill's own
builtin Pass directory. These are derived from the resolved Bundle path so
the renderer contract stays stable.

Pass search order: Brief-named path → each `passesDirs` entry in order →
skill builtins (`references/pass-*.md`). A project Pass shadows a builtin of
the same name; record the resolution in the trace.

## Failure behaviour

- **No config anywhere** — shipped defaults, stated once. Never interrogate
  the human just to ask for paths that defaults answer.
- **Malformed layer** — surface it in one line at intake and skip that
  layer; never guess at a broken file's intent.
- **First use** — create configured directories and a Taste template when a
  path is first needed, and trace the creation.
- **Unwritable effective `bundlePath` (or `tastePath` when a Taste write is
  due)** — the only hard stop: stop before writing there and ask the human
  to fix the path.

## Git

The skill manages no git state. It creates/edits no `.gitignore` or
`.git/info/exclude`, tracks/untracks nothing, and commits/publishes nothing.
Pointing the Piece and Bundle into an already-gitignored directory is the
supported way to keep the trace out of version control. If an effective
path happens to sit in tracked territory, say so in one line and proceed as
directed.
