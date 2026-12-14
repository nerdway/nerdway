# Host adapter: Hermes

Selected by host `hermes`: this session runs on the Hermes agent runtime,
which has a native ask widget (`clarify`). Interactive `issue-workflow` uses
that widget after posting a plan. `auto-issue-mode` does not read this file.

## Detection

First match wins, same spirit as grill's ask-tool list. This file is selected
when:

1. `NERDWAY_HOST` or `AGENT_HOST` is `hermes`; or
2. the session's tool list includes the `clarify` ask tool; or
3. `HERMES_AGENT` is set in the environment.

`slack-thread` wins when the session was woken from a channel thread, even if
`clarify` is present, because that conversation belongs to the thread. A
session that also carries `SendToUser` or `AskUserQuestion` stays `hermes`
when any of the signals above matched first.

## Operations

| Operation | Recipe | Notes |
|-----------|--------|-------|
| `host.detect` | recipe 1 below | returns `hermes` when this adapter's Detection signals match |
| `post-plan.after-plan` | recipe 2 below | interactive `issue-workflow` only; AIM never runs this |
| `workstation.exec` | recipe 3 below | the agent's own shell on its machine; `—` only when the live wiki is not reachable from this session |

### Recipe 1: `host.detect`

Look at this session only: the environment, then the tool list. Do not read
the platform config. The ordered probe lives in the calling skill and in
`scripts/lib/host-detect.ts`; this row is the `hermes` arm of that probe.

### Recipe 2: `post-plan.after-plan`

The `## Implementation plan` comment is already on the tracker and the
phase is `todo`. Ask whether to implement, with the native `clarify` tool.
The question is one decision. The two options, in this order:

1. **Implement now** — write `in-progress` (label `status::in-progress` on
   GitHub) and continue Start; the same unlock an explicit `zaimplementuj`
   gives.
2. **Later** — stop. Leave the phase `todo`. Do not write `in-progress`.
   Do not Start, do not edit the repo.

A synthetic skip (`Questions skipped by the user`, no other user text) is
not an answer: re-ask the same decision as a numbered list. "1" picks
Implement now; do not invent a choice.

### Recipe 3: `workstation.exec`

Hermes runs on the user's machine, so the session's own shell is the
workstation: the live-wiki probe
(`node <plugin dir>/scripts/resolve-vault.ts --json`, `live` must be `true`,
no `--host`), then the write, then
`node <plugin dir>/scripts/verify-vault-file.ts <WIKI> <path> --contains <issue URL>`.
When the wiki is not reachable from this session (for example a sandboxed
session), the recipe is `—` and the write is queued on the issue as
`## Pending guide` / `## Pending checkpoint`; a later drain on the machine
writes it.

### Runtime notes

- Enforcement of the issue gate is prose-only: the Hermes runtime has no
  `PreToolUse` hook for `git commit` / `git push`. The skills bind hook-less
  agents explicitly; the adapter adds no extra gate.
- Island workflows (plan fan-out, review verify) run through Hermes'
  subagent API when available; the skills' sequential fallback is the
  contract when it is not.
- Agent frontmatter model pins (`haiku`, `sonnet`) are ignored on the GLM
  runtime; they stay in the files for the other hosts.