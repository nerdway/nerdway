# nerd-orchestrate reference

Menu shapes, the worktree recipe and the Grok Bot isolation path. The
runtime skill points here; follow the SKILL.md gates.

## Native ask

The tool `user.ask --host <host>` prints for the host on the start-up
output's `host:` line. No native tool → numbered list in chat. "tak",
"yes" or "1" always picks option 1 (the recommendation). A synthetic skip
(`Questions skipped by the user`, no other user text) is not an answer:
re-ask as the numbered list; do not invent a choice.

## Planning-mode question

Header: **Tryb planów**. One sentence: there are N unplanned issues
(list each as `[<ID>](<url>)`). Two options:

1. **Batch** — post a plan for every unplanned issue, ask after each
   plan, then run AIM on the approved ones (worktrees × 2 where the host
   allows). Recommended when N > 1. For: one planning pass, then
   parallel AIM. Against: waits to start implementation until every plan
   is posted.
2. **Just-in-time** — plan, ask, AIM one issue, then the next. Recommended
   when N = 1 (the two modes then coincide). For: the first approved
   issue starts immediately. Against: no parallel AIM, because the next
   plan has not been posted yet.

## Ask-before-AIM question

Header: **AIM**. One sentence: the plan for `[<ID>](<issueUrl>)` is on the
tracker ([plan comment](<commentUrl>)). Two options:

1. **Run auto-issue-mode for `<ID>`** (recommended) — start, implement,
   review, merge. Same consent as `/nerdway:auto-issue-mode <ID>`.
2. **Skip AIM for `<ID>`** — leave `todo` with the plan; continue.

## Worktree recipe (Claude Code and Cursor)

Only when `aimDispatchForHost` returned `worktrees: true` and at least
two AIM yeses are queued. Cap: `ORCHESTRATE_PARALLEL_CAP` (2). Probe with
`git worktree list`; a failing binary is `worktreeAvailable: false`.

`<base>` is the base branch of `## Base branch` in
`${CLAUDE_PLUGIN_ROOT}/adapters/platform.md`; none → no worktrees, run
sequentially. Create each slot from the project checkout, with `<repo>`
the `basename` of the project path:

```bash
git fetch -q origin &&
name=$(printf '%s' '<repo>-<ID>' | tr 'A-Z' 'a-z' | LC_ALL=C tr -cs 'a-z0-9' '-' | sed 's/^-//; s/-$//') &&
worktree="$(dirname "$(git rev-parse --show-toplevel)")/$name" &&
git worktree add -q --detach "$worktree" "origin/<base>" &&
echo "$worktree"
```

It prints the absolute path of the worktree, a **sibling** of the project
directory, never inside it. The worktree is on no branch, because git
allows the base branch in one checkout only; `auto-issue-mode` entry B /
`issue-start` creates the issue branch inside it. The printed path is the
working directory and the repo root in the prompt of the AIM subagent.

When the block fails, print one line, `No worktree for <ID>: <git error>.
Running the remaining issues one at a time.` An issue already running in a
worktree finishes first. Then run `git pull --ff-only` in the original
checkout, which the worktree runs left behind the remote, and run the
remaining issues there.

When a run finishes (merge, skip, or stop), run in the original checkout:

```bash
git worktree remove "<worktree>"
```

Git refuses when the worktree holds uncommitted work: keep it, and report
its path and the error. Remove only worktrees this skill created. If a slot
is full, wait; do not add a third.

Never run two AIM subagents against the same cwd.

## Grok Bot isolation

`aimDispatchForHost("grok-bot")` is `worktrees: false`, `cloudAgent:
true`, `maxParallel: 1`. Do not `git worktree add` here as a way to run
two AIM checkouts at once.

Pick one per approved id:

1. **This session, sequential** — run entry B in a subagent against the
   current cwd; wait until it reports; then the next id.
2. **CloudAgent** — launch one CloudAgent for that id with
   `auto-issue-mode` entry B, after the plan comment exists; wait until
   it is running or finished before launching the next. A CloudAgent is
   a repo change on the issue: OPS-23 still applies (the plan is already
   posted).

Option 1 is the default when the session cannot launch a CloudAgent.
