# ADR-0035: After the plan, issue-workflow asks where to implement, and a general-purpose subagent is the default

## Status

Accepted (2026-12-22)

## Context

ADR-0012 gave each host its own end of a planning turn. Grok Bot, and later
Hermes, asked "implement now or later". Claude Code and Cursor stopped and
asked the human to move the issue to `in-progress`, so a user who wanted to
implement right away paid for a status change and a new session. Implementing
in the planning session has the opposite cost: it reads and edits a lot of
code, and all of that lands in the conversation. ADR-0034 solved the same
problem one step earlier, after the issue is created, and left this menu to
[#111](https://github.com/nerdway/nerdway/issues/111).

## Decision

**After posting a plan, `issue-workflow` asks one question in the conversation language: implement in a subagent (recommended), implement here, continue in a new session, or stop for now. Picking an implement option is the user's approval, which the agent records by writing `in-progress`. The subagent is the host's `general-purpose` agent, and it stops when the work is ready for review.**

1. **One menu, four recipes.** `skills/issue-workflow/after-plan.md` holds
   the question, the options and the dispatch. Recipe 2 of each host adapter
   names only its ask tool and the options it offers. The hosts axis keeps
   its three operations.
2. **The approval gate holds.** The agent writes `in-progress` only after
   the pick and only when the plan comment exists. The new session option
   keeps the request to move the phase by hand and writes nothing.
3. **The implementer is `general-purpose`.** Its prompt points at
   `implementation.md` steps 4 to 6b instead of repeating them.
4. **It stops at "ready for review".** Criteria checked, readiness
   description written, short report returned. The main session asks about
   the review and runs it. A decision only the user can take comes back as a
   question, and the main session asks it.
5. **The pick names the executor.** On Claude Code and Cursor, Start skips
   `dispatch` after a pick. Its rules send a GitHub code issue to a cloud
   agent or to a printed local command, which would override what the user
   just chose. An implement command typed in chat still goes through
   `dispatch`.
6. **Hermes and Grok Bot** offer no subagent, as in ADR-0034, and keep
   `dispatch`: launching a cloud executor is how those hosts do code work.

## Considered Options

- **A dedicated `issue-implementer` agent** — rejected: `issue-planner` is a
  dedicated agent because its tool list blocks file edits. An implementer
  needs every editing tool, so a dedicated agent would add two files to keep
  in sync and restrict nothing.
- **The subagent also runs the review** — rejected: a subagent may lack the
  `Workflow` tool the review island needs, and it cannot ask the user to
  confirm the range.
- **A full copy of the menu in every host adapter** — rejected: four copies
  drift, and the adapters are held to a small token budget.
- **Keep the request to move the status as the default** — rejected: it
  makes the common case slow; the new session option still serves it.
- **Change the rules of `dispatch`** — rejected: they are right for a chat
  host and for a typed command; only an explicit pick overrides them.

## Consequences

- Claude Code and Cursor users no longer need a second session to implement.
- The main session leaves the checkout alone while the subagent works in it.
- When the subagent's context is lost, a new one continues from the pushed
  branch, the PR/MR and the plan comment.
- `auto-issue-mode` still reads no host adapter, and `nerd-orchestrate` still
  stops before `post-plan.after-plan`.
