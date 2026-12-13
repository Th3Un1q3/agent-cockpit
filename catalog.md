# Skills

Skills published by this repository. `npx skills add Th3Un1q3/agent-cockpit`
installs from here; inside a cockpit container, `just skills` lists them and
`just skills add <name>` installs one.

| Skill | What it does | Use when |
| --- | --- | --- |
| `environment-check` | Runs `just doctor`, `just mcp-check` and `just test` in order and maps each failure to its repair. | A session starts, a tool is missing, or the container was just rebuilt. |

Skills are installed per repository, never baked into the image. Adding a skill
means adding `skills/<name>/SKILL.md` with `name` and `description` in the
frontmatter — the CLI requires both.
