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

A session that also carries `SendToUser` or `AskUserQuestion` stays `hermes`
when any of the signals above matched first.

## Operations

| Operation | Recipe | Notes |
|-----------|--------|-------|
| `host.detect` | recipe 1 below | returns `hermes` when this adapter's Detection signals match |
| `post-plan.after-plan` | recipe 2 below | interactive `issue-workflow` only; AIM never runs this |
| `workstation.exec` | recipe 3 below | the agent's own shell on its machine; `—` only when the live wiki is not reachable from this session |
| `user.ask` | `clarify` | else a numbered list |
| `subagents.run` | the runtime's subagent API when present, else in sequence | recipe 4 below |
| `executor.choose` | `decideDispatch` | launches nothing |

### Recipe 1: `host.detect`

Match `## Detection` against this session, never the platform config;
`scripts/lib/host-detect.ts` is the same probe.

### Recipe 2: `post-plan.after-plan`

Follow `skills/issue-workflow/after-plan.md`, asking with the native `clarify` tool.
Options, in this order: **Implement here**, **New session**,
**Stop for now**. Never offer a subagent. Under **Implement here**, Start's
`dispatch` still picks the executor: say in the label that it may end in a
cloud agent or in a command to run locally.

### Recipe 3: `workstation.exec`

Hermes runs on the user's machine, so the session's own shell is the
workstation: the live-wiki probe
(`node <plugin dir>/scripts/resolve-vault.ts --json`, `live` must be `true`,
no `--host`), then the write, then
`node <plugin dir>/scripts/verify-vault-file.ts <WIKI> <path> --contains <issue URL>`.
When the wiki is not reachable from this session (for example a sandboxed
session), the recipe is `—`: the write goes through the vault connector
(`adapters/vault/mcp.md`) when one is connected, and is otherwise queued on
the issue as `## Pending guide` / `## Pending checkpoint` for a later drain.

### Recipe 4: runtime notes

- Enforcement of the issue gate is prose-only: the Hermes runtime has no
  `PreToolUse` hook for `git commit` / `git push`. The skills bind hook-less
  agents explicitly; the adapter adds no extra gate.
- Island workflows (plan fan-out, review verify) run through Hermes'
  subagent API when available; the skills' sequential fallback is the
  contract when it is not.
- Agent frontmatter model pins (`haiku`, `sonnet`) are ignored when Hermes
  runs another model; they stay in the files for the other hosts.