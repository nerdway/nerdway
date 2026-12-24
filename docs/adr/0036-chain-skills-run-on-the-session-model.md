# ADR-0036: issue-start and issue-close run on the session model

*Amended by [ADR-0037](0037-mechanical-stages-run-on-sonnet.md): stage 1 of `auto-issue-mode` runs `issue-start` on Sonnet.*

## Status

Accepted (2026-12-22)

## Context

`issue-start` and `issue-close` carried `model: haiku` in their frontmatter,
to run two purely mechanical skills cheaply. According to the Claude Code
documentation, read on 2026-12-22, the field does something else:

- [`model`](https://code.claude.com/docs/en/skills#frontmatter-reference)
  applies to the turn in which the user runs the skill as `/name`. "When
  Claude runs the skill, the session keeps its model." `issue-workflow` and
  `auto-issue-mode` both have the agent run these skills, so on that path
  the pin did nothing.
- Where it does apply, it is a
  [model switch](https://code.claude.com/docs/en/prompt-caching#switching-models):
  each model has its own cache, so the next request reads the whole
  conversation without a cache hit. On a long session that can cost more than
  the cheaper model saves.
- With [`context: fork`](https://code.claude.com/docs/en/skills#run-skills-in-a-subagent)
  the model would reach a subagent, which does not see the conversation.

## Decision

**`issue-start` and `issue-close` set no `model` and run on the model of the
session. No skill of this plugin sets `model` without `context: fork`.**
`scripts/skill-model.test.ts` holds the rule.

## Considered Options

- **Keep `model: haiku`**: rejected. It had no effect when the agent ran the
  skill, caused an uncached read of the conversation when the user did, and
  made the docs promise a saving that did not happen.
- **Run both skills with `context: fork`**: rejected. The caller passes the
  issue, the resolved platform and the summary, and what the conversation
  settled besides would be lost. `issue-close` asks the user for the ID when
  it cannot find one, which a subagent cannot do. In `auto-issue-mode` each
  stage already is a subagent, so a fork adds a level and a second start-up
  context, and
  [subagents stop three levels below the main conversation](https://code.claude.com/docs/en/sub-agents#let-subagents-spawn-their-own-subagents).
  A merge is also the wrong step to hand to a smaller model with less context
  in order to save tokens.

## Consequences

- A user who types `/nerdway:issue-start` or `/nerdway:issue-close` now gets
  the session model instead of Haiku.
- The agents in `agents/` keep their models: a subagent starts with its own
  context, so its `model` field works and switches no cache.
- The saving for these two skills comes from reading less instead: they
  resolve single adapter operations with `scripts/adapter-op.ts`.
