# Host adapter: Cursor

Selected by host `cursor`: this session is Cursor. After posting a plan,
interactive `issue-workflow` asks how to go on. `auto-issue-mode` does not
read this file.

## Detection

First match wins, same spirit as grill's ask-tool list. This file is selected
when:

1. `NERDWAY_HOST` or `AGENT_HOST` is `cursor`; or
2. no earlier host matched, and the session's tool list includes
   `AskQuestion` or the ask-question tool; or
3. no earlier host matched, and `CURSOR_TRACE_ID` or `CURSOR_AGENT` is set.

`grok-bot` and `claude-code` win over this file when their signals matched
first. A session with no host signal uses `claude-code`, not this file.

## Operations

| Operation | Recipe | Notes |
|-----------|--------|-------|
| `host.detect` | recipe 1 below | returns `cursor` when this adapter's Detection signals match |
| `post-plan.after-plan` | recipe 2 below | interactive `issue-workflow` only; AIM never runs this |
| `workstation.exec` | recipe 3 below | the session's own shell in the local editor; `—` on a cloud worker (`CURSOR_AGENT_WORKER_ID` or `CURSOR_WORKER_POOL_NAME`) |
| `user.ask` | `AskQuestion` | else a numbered list |
| `subagents.run` | `Task` | without it, in sequence |
| `executor.choose` | after-plan menu pick, else `decideDispatch` | launches nothing |

### Recipe 1: `host.detect`

Match `## Detection` against this session, never the platform config;
`scripts/lib/host-detect.ts` is the same probe.

### Recipe 2: `post-plan.after-plan`

Follow `skills/issue-workflow/after-plan.md`, asking with `AskQuestion`.
Options, in this order: **Implement in a subagent**, **Implement here**,
**New session**, **Stop for now**. The first needs the `Task` tool:
without that tool, leave out **Implement in a subagent**.

### Recipe 3: `workstation.exec`

A Cursor session in the local editor runs on the user's workstation: run the
command with the session's shell tool. A cloud worker (`CURSOR_AGENT_WORKER_ID`
or `CURSOR_WORKER_POOL_NAME` set) cannot reach a workstation, so the recipe is
`—` there: the write goes through the vault connector
(`adapters/vault/mcp.md`), and is queued on the issue only when no connector
is connected.

Run the three steps of a guide or Checkpoints write on the same machine:
the live-wiki probe (`node <plugin dir>/scripts/resolve-vault.ts --json --host <host>`,
`live` must be `true`), the write, then
`node <plugin dir>/scripts/verify-vault-file.ts <WIKI> <path> --contains <issue URL>`.
