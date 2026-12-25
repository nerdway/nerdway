# Host adapter: Claude Code

Selected by host `claude-code`: this session is Claude Code (or the
fallback when no host signal matched). After posting a plan, interactive
`issue-workflow` asks how to go on.
`auto-issue-mode` does not read this file.

## Detection

First match wins, same spirit as grill's ask-tool list. This file is selected
when:

1. `NERDWAY_HOST` or `AGENT_HOST` is `claude-code`; or
2. no earlier host matched, and the session's tool list includes
   `AskUserQuestion`; or
3. no earlier host matched, and `CLAUDE_CODE` or `CLAUDECODE` is set; or
4. no host signal matched at all (the prose fallback).

`grok-bot` wins over this file when its signals matched first.

## Operations

| Operation | Recipe | Notes |
|-----------|--------|-------|
| `host.detect` | recipe 1 below | returns `claude-code` when this adapter's Detection signals match, including the empty-signal fallback |
| `post-plan.after-plan` | recipe 2 below | interactive `issue-workflow` only; AIM never runs this |
| `workstation.exec` | recipe 3 below | the session's own shell on a local session; `—` on a cloud session (`CLAUDE_CODE_REMOTE=true`) |
| `user.ask` | `AskUserQuestion` | else a numbered list |
| `subagents.run` | `Workflow` for an island, else `Agent` | without both, in sequence |
| `executor.choose` | after-plan menu pick, else `decideDispatch` | launches nothing |

### Recipe 1: `host.detect`

Match `## Detection` against this session, never the platform config;
`scripts/lib/host-detect.ts` is the same probe.

### Recipe 2: `post-plan.after-plan`

Follow `skills/issue-workflow/after-plan.md`, asking with `AskUserQuestion`.
Options, in this order: **Implement in a subagent**, **Implement here**,
**New session**, **Stop for now**. The first needs the `Agent` tool:
without that tool, leave out **Implement in a subagent**.

### Recipe 3: `workstation.exec`

A local Claude Code session already runs on the user's workstation: run the
command with the session's shell tool, as any other command. A cloud session
(`CLAUDE_CODE_REMOTE=true`) has no way to reach a workstation, so the
recipe is `—` there: the write goes through the vault connector
(`adapters/vault/mcp.md`), and is queued on the issue only when no connector
is connected.

Run the three steps of a guide or Checkpoints write on the same machine:
the live-wiki probe (`node <plugin dir>/scripts/resolve-vault.ts --json --host <host>`,
`live` must be `true`), the write, then
`node <plugin dir>/scripts/verify-vault-file.ts <WIKI> <path> --contains <issue URL>`.
