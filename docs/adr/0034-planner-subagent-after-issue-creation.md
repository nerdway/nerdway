# ADR-0034: issue-writer offers to plan right away, through a dedicated read-only planner subagent

## Status

Accepted (2026-12-20)

## Context

Step 7 of `issue-writer` ended every new issue with a fixed hand-off: type
the ID in a new session to start planning. It forbade planning in the same
session, to keep creation and planning as separate, deliberate steps. Most
users plan right away, so the hand-off cost a new session and a copy-paste
each time. Planning in the creating session has the opposite cost: the
Planning phase of `issue-workflow` and its `plan-context-fanout` island pull
a lot of repo and tracker text into the conversation.

Two constraints shape any subagent that plans. A subagent cannot ask the
user, yet planning asks: the grill of step 1a and the spec refinement of
step 0c wait for the user's answers and approval. And a subagent may lack
the `Workflow` and `Task` tools an island needs, the reason
`auto-issue-mode` already runs the review island in its orchestrator.
[#110](https://github.com/nerdway/nerdway/issues/110) settled the design
in a grilling session.

## Decision

**After `issue.create`, `issue-writer` asks one question in the conversation language: plan in a subagent (recommended), plan here, or stop for now. The subagent is a dedicated `issue-planner` agent whose tool list has no file-editing tools; the decisions and the context are settled in the main session before it is dispatched.**

1. **The menu lives in `issue-writer`.** Step 7 asks with the ask rule of
   `nerdway:grill` (native ask tool, else a numbered list). The option
   shapes and the dispatch are in `skills/issue-writer/reference.md`, as
   `nerd-orchestrate` keeps its menus. The hosts axis stays `host.detect`
   plus `post-plan.after-plan` (ADR-0013).
2. **The order of the subagent option.** The main session runs the grill
   and the spec refinement with the user, then the `plan-context-fanout`
   island, then dispatches `issue-planner` with the settled outcome and the
   reduced context. The planner drafts from the plan template, posts the
   `## Implementation plan` comment, writes `todo`, and returns a
   three-line report. The main session then runs `post-plan.after-plan`.
3. **The planner subagent.** `agents/issue-planner.md` disallows Edit,
   Write, NotebookEdit and Agent and keeps the session model. Its prompt
   allows the adapter reads, one plan comment and one `todo` write, by
   operation ID only. The Cursor mirror lists `Read, Grep, Glob, Bash`
   without `readonly`, because the planner posts to the tracker through
   its CLI.
4. **Where the agent is missing.** On a host without the agent or without
   a subagent tool (Hermes, Grok Bot), the subagent option is left out and
   plan here is the recommendation.
5. **The stop option keeps the old hand-off.** The user who wants the
   separate, deliberate step still gets the same message.

## Considered Options

- **Keep the fixed hand-off** — rejected: it makes the common case slow
  to protect the rare one, which the stop option still serves.
- **A `general-purpose` subagent with the instructions in the prompt**, as
  `auto-issue-mode` and `nerd-orchestrate` dispatch their stages —
  rejected for planning: the rule that planning changes no repo file would
  rest on prose alone. The tool list enforces it.
- **The planner asks through its report and the main session re-dispatches
  it** — rejected: a second dispatch for every open decision; settling the
  decisions first costs one dispatch.
- **The planner gathers the context itself, sequentially** — rejected: it
  keeps the main context smallest but loses the island's parallel
  gatherers and its stats.
- **A new host operation `post-create.after-create`** — rejected: a
  contract change on every `adapters/hosts/*.md` for a menu one skill
  shows, which ADR-0013 already ruled out for `nerd-orchestrate`.

## Consequences

- A sixth plugin agent, the first not bound to an island; its description
  says it is dispatched only from `issue-writer` step 7.
- The planner can still run Bash, which it needs for the tracker CLI. Its
  prompt forbids mutating git commands, and the main session checks that
  `git status` did not change after the dispatch.
- The menu after the plan is unchanged by this decision: both plan options
  end in `post-plan.after-plan`. Its own menu is
  [#111](https://github.com/nerdway/nerdway/issues/111).
- `auto-issue-mode` and `nerd-orchestrate` keep their `general-purpose`
  stage subagents and ask no post-create question.
