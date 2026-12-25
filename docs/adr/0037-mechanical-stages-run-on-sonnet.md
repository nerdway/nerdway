# ADR-0037: The start and wiki stages of auto-issue-mode run on Sonnet

## Status

Accepted (2026-12-24)

## Context

`auto-issue-mode` runs every stage of an issue as its own subagent and named
no model, so each stage inherited the model of the session, often the most
expensive one. On two full runs of six stages, all on Opus, the stage
subagents' cost was split like this (tokens weighted by approximate price:
output 5, cache write 1.25, cache read 0.1):

| Stages | Share of the cost |
|---|---|
| 1 Start and 6 Nerdbrain | about 19–23% |
| 5 Close-out | about 22–24% |
| 2 Plan, 3 Implementation, 4 Review | the rest |

The orchestrator and the review island are not in these figures.

Stage 1 is a fixed chain that stops on the first error. Stage 6 records what
the earlier stages reported, in a fixed format, and verifies the write.

[ADR-0036](0036-chain-skills-run-on-the-session-model.md) removed `model`
from `issue-start` and `issue-close`, because the field does nothing when the
agent runs the skill. A stage is different. According to the Claude Code
documentation, read on 2026-12-24:

- The `model` parameter of the subagent call
  [comes first](https://code.claude.com/docs/en/sub-agents#choose-a-model),
  before the agent definition, the `CLAUDE_CODE_SUBAGENT_MODEL` variable and
  the model of the conversation. It takes an alias such as `sonnet`.
- A subagent
  [starts its own conversation with its own cache](https://code.claude.com/docs/en/prompt-caching#subagents-and-the-cache)
  and leaves the parent's cache as it is, so another model there causes no
  uncached read of the session.

## Decision

**The orchestrator of `auto-issue-mode` dispatches stage 1 (Start) and stage 6
(Nerdbrain) with `model: sonnet`. Stages 2, 3, 4 and 5 set no model and
inherit the session model.** On a host whose subagent tool takes no model,
stages 1 and 6 run on its default model and the run goes on.
`scripts/skill-model.test.ts` holds the instruction.

Close-out (stage 5) is left out although it costs about as much as the two
stages together: it merges, and ADR-0036 already calls a merge the wrong step
to hand to a smaller model.

The rule of ADR-0036 stays in force: no skill sets `model` without
`context: fork`.

## Considered Options

- **Agent files in `agents/` with a `model` field**, as the islands use:
  rejected. Those files also limit the tools of roles that only read. Stage 1
  writes to git and the tracker and stage 6 writes to the wiki, so two more
  files would hold nothing but a model name.
- **`model` in the skill frontmatter**: rejected for the reason in ADR-0036.
- **Close-out on Sonnet too**: rejected. It would cut the cost further, but
  it ends in a merge, and it decides whether the user needs a guide and
  writes it.
- **A smaller model than Sonnet, such as Haiku**: rejected. Stage 6 still
  chooses what is worth keeping in the wiki and which step comes next, and
  stage 1 writes to the remote and the tracker.
- **Every stage on the session model**: rejected. It pays the highest price
  for the two stages that need the least judgement.

## Consequences

- `issue-start` runs on Sonnet when stage 1 runs it, and on the session model
  everywhere else. `issue-close` runs on the session model everywhere.
- The parameter is a request, and settings can replace it. With
  [`CLAUDE_CODE_SUBAGENT_MODEL_FORCE`](https://code.claude.com/docs/en/sub-agents#run-every-subagent-on-one-model)
  on, Claude cannot pass a model at all. An `availableModels` allowlist that
  blocks Sonnet makes the subagent run on
  [a permitted model](https://code.claude.com/docs/en/sub-agents#when-an-allowlist-blocks-a-subagent-model).
  A mod can also replace the model when the subagent starts. The run goes on
  in each case; only the saving changes.
- The test holds the text, not what a model does with it. Only the models
  recorded in the transcripts of a real run show that the orchestrator
  followed it.
- Known limit: a host that takes a model but does not know the name `sonnet`
  is not covered by the fallback.
- The workflow contract does not change: the model is how a stage is
  executed, not part of the graph.
