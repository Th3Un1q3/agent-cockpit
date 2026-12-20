---
name: implement
description: "Implement a piece of work based on a spec or set of tickets."
disable-model-invocation: true
---

Implement the work described by the user in the spec or tickets.

If the user passes a ticket reference, fetch it (and its spec, if any) from the issue tracker and state its title before starting. If the reference is ambiguous, ask. If you fetched a ticket, claim it and set its native status to in-progress using the project's issue tracker workflow (`just issue-start <number>` in this repository) before starting.

Call the Skill tool with "tdd" where possible, at pre-agreed seams.

Run typechecking regularly, single test files regularly, and the full test suite once at the end.

Before committing, load and follow the `conventional-commit` skill so commit content and message match the repository's commit-policy.jsonc. When the ticket is complete, include a closing keyword such as `Closes #<number>` in the commit message; otherwise use `Refs #<number>` or omit it.

Once done, call the Skill tool with "code-review" to review the work, fix the findings, then commit your work to the current branch and push it. After pushing, if the ticket is complete, verify the issue is closed and ensure its native status is Done (`just issue-finish <number>` if needed).
