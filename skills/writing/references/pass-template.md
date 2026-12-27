# Authoring a Pass

Copy this shape for a project Pass (found via the configured `passesDirs` —
see [`config-and-paths.md`](config-and-paths.md)). A Pass is a declarative
instruction pack embodied by one Guardian; it is not code and not a separate
skill. Keep it illustrative where the domain is open: lists are starting
points, and the Guardian may raise any material issue it can evidence.

```md
# Pass: <name>

- **Kind:** transform | lens | style-profile
- **Convened at:** <stages/Rounds where this Guardian is asked>
- **Guardian responsibility:** <one sentence — the single concern this
  Guardian owns>
- **Conflicts with:** <Pass names, or "none declared">

## Rubric

<What good looks like and what failure looks like, from this Pass'
perspective. Severity guidance: what is P0/P1 vs P2/P3 here.>

## Output expectations

<Comments only, or Comments plus candidate wording as Alternatives for
transforms. Remind: the Guardian proposes; the Editor writes.>

## Preserve / anti-examples

<One short passage the Guardian must never flag, and one it must always
flag, verbatim or described tightly enough to imitate.>
```

Fill every field; an empty rubric makes a Guardian that recites generic
complaints, which the critic contract rejects. Name the author/provenance
in the file (a comment line is fine) so a future reader knows whose taste
the Pass encodes.
