# Provisioning and doctor lifecycle

Container creation runs `just setup`, which owns the explicit software list and
first-run agentic setup: it creates `.env` if missing, checks container-owned
tools, installs missing system and user-local tools (trying every missing
install, reporting all failures, and failing creation if any fail), and patches
the home-directory ownership, git-config include, managed `AGENTS.md` block,
and MCP config. `postStart` runs doctor non-fatally so it can repair what is
fixable and report manual actions. Doctor delegates fixable software installs
to the same provisioning module but reports missing image-owned tools as a
rebuild, and both share one implementation of the ownership and git-config
logic; `.devcontainer/hooks/post-create.sh` and doctor-owned installer commands
are removed.

## Considered Options

- Leave installation spread across `post-create.sh` and `doctor`: duplicates
  ownership and git-config logic, hides installer failures behind `|| true`,
  and lets every start retry installs.
- Make `postStart` check-only and forbid doctor from installing anything:
  rejected because start should recover fixable drift and doctor should remain
  the single repair surface.
