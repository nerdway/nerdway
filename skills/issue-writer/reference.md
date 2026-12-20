# issue-writer reference

The post-create menu of step 7 and the planning flow behind its first
option. The runtime skill points here; its gates still apply.

## The question

Ask with the native ask tool of the host `host.detect` finds (Grok Bot
`SendToUser` or its widget tool, Hermes `clarify`, Claude Code
`AskUserQuestion`, Cursor `AskQuestion`), else with the first ask tool in
the order `nerdway:grill` gives, else as a numbered list.
"tak", "yes" or "1" picks option 1, another number that option. A
synthetic skip (`Questions skipped by the user`, no other user text) is not
an answer: re-ask as the numbered list; never pick for the user.

Header, question and labels are in the conversation language. One sentence:
the issue `[<ID>](<url>)` is in the backlog phase; how to go on. Options in
this order:

1. **Plan in a subagent** (recommended) — the plan is written by the
   `issue-planner` agent, so this session keeps only a short report.
2. **Plan here** — the plan is written in this session.
3. **Stop for now** — the issue stays in the backlog phase.

Numbered list, Polish conversation:

```
Issue [DEMO-123](<url>) jest w Backlogu. Co dalej?

1. Zaplanuj w subagencie (zalecane) — plan pisze agent issue-planner, tu zostaje krótki raport
2. Zaplanuj tutaj — plan powstaje w tej sesji
3. Na razie zakończ — issue zostaje w Backlogu
```

Option 1 is offered only on Claude Code and Cursor (`host.detect`), and
only when the session has the subagent tool (`Agent`, `Task`) and the
`issue-planner` agent (`nerdway:issue-planner` on Claude Code,
`issue-planner` on Cursor). Never on Hermes or Grok Bot: the planner's tool
restriction is Claude Code and Cursor agent frontmatter, and holds only there. Otherwise the list
has two options and **Plan here** is option 1.

## Plan in a subagent

The decisions and the context are settled here, before the dispatch; the
planner never asks the user.

1. **In this session**, follow `nerdway:issue-workflow`'s Planning phase
   (`planning.md`) up to drafting: steps 0 and 0b, the grill of step 1a
   (`nerdway:grill` with `issue: <ID>`), and the spec refinement of step
   0c, whose description write still waits for the user's yes.
2. **In this session**, gather the context: the `plan-context-fanout`
   island (or its manual `Task` path or the sequential steps, as
   `planning.md` says), giving `PlanContext`, `ProjectContext` and `gaps`.
3. **Dispatch `issue-planner`** with one prompt carrying: the issue ID and
   its URL; the resolved platform block of `issue-workflow` (adapter paths,
   status strategy and map); the plugin root; the confirmed grill outcome,
   or `grill: small, no interview`; the island output verbatim; the report
   shape below.
4. The planner drafts from `issue-workflow/plan-template.md`, posts the
   `## Implementation plan` comment with `issue.comment`, writes the phase
   `todo` with `issue.set-status`, and returns the report.
5. **In this session**, check that `git status` is unchanged, print the
   report with the clickable issue and comment links, then run the host's
   `post-plan.after-plan` as `planning.md` step 3 says.

Report shape, nothing else:

```
plan: <comment URL>
phase: todo
open questions: <one per line, or none>
```

A planner that stops without a plan comment returns `plan: none` and the
reason; this session reports it and offers **Plan here**.
