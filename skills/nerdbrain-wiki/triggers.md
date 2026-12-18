# Write triggers of the entity page

When to write the project's entity page, `<WIKI>/entities/projects/<slug>.md`.
`SKILL.md` of this skill is how; this file is when. Only with the wiki on
(`enabled: true` from `resolve-vault.ts --json`) and a tier other than
`none`: with the wiki off nothing here fires.

## Triggers

One trigger per section. When one fires, write that section in the mode
`SKILL.md` gives it, in the same logical wiki write as the rest of the
session's changes.

| Trigger | Section | Mode |
|---------|---------|------|
| The project has no entity page yet and the session learned what it is | the whole page from `entity-page-template.md` | create |
| What the project is or whom it serves changed | Purpose | Edit |
| A language, framework, database or key library was added, removed or replaced | Stack | Edit |
| A build, test, run or deploy command changed or was found | Commands | Edit |
| A project-specific pattern was settled that the code does not show | Conventions | Edit |
| A foot-gun was found: something that looks like X but is not | Gotchas | Append |
| A decision was made, with its reason | Decisions | Append |
| A working session on an issue ended (session summary, close-out) | Checkpoints | Prepend, capped |
| The current focus or the next steps changed | Active context | Edit |
| A page, repository or document the project depends on was added | References | Edit |

A trigger fires on what the session established, not on a guess. Facts
already on the page fire nothing.

## Safety rules

- Write only under the resolved wiki directory `<WIKI>`, or through the vault
  connector the user named; never into a wiki copy on a remote machine.
- Never run git against the wiki directory: how copies reach other machines
  is the user's business (ADR-0004).
