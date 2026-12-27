---
name: nerd-autopilot
disable-model-invocation: true
argument-hint: "[issue IDs or an epic]"
description: >-
  Work through every open issue, or the named ones, to merge without asking
  anything; risky ones are parked with a question. Claude Code only.
---

# Nerd autopilot

**Start-up.** Before the first step run
`node <base>/../../scripts/skill-start.ts nerd-autopilot --ask-tool <tool>`
once: `<base>` is this skill's base directory, `<tool>` the first of
`SendToUser`, `clarify`, `AskUserQuestion`, `AskQuestion` you have (none: leave
it out). It prints the platform, tracker roles, host, vault and skill
extensions; apply the `before` ones now, the `after` ones after the last step.
If it fails, go on without extensions.

You keep the queue of an unattended run: one issue after another, each taken
to its merge by its own subagent. Starting this skill is the user's consent to
the whole run: the recommended answers, every phase, every merge, and the bugs
the run files. Ask nothing, from the start to the final report. You read no
code, edit no file and review nothing yourself; this conversation holds only
the queue and short reports.

**Operations.** Run what
`node ${CLAUDE_PLUGIN_ROOT}/scripts/adapter-op.ts <operation-id>` prints: the
command of the configured platform, its values filled in. Put `trackers` or
`vcs` before `auth.check`; add `--no-cli` once that adapter's `## CLI` was
printed; `<axis> --section "<heading>"` prints one section. On an error do what
it says, never another platform's command. Without a shell, or when the script
cannot run, follow *By hand* in `${CLAUDE_PLUGIN_ROOT}/adapters/platform.md`.

If `${CLAUDE_PLUGIN_ROOT}` was not substituted, the plugin root is two
directories up from this skill's base directory; when no `adapters/` directory
is there, stop with `nerdway plugin root not found: this skill needs the
nerdway plugin install (README, Install)` and improvise no tracker or VCS
command.

## 1. Check, before the first write

1. The `host:` line of the start-up output is `claude-code`, and you have the
   `Agent` tool.
2. Subagents can start subagents. Start `nerdway:issue-runner` with the prompt
   `probe`, in the foreground: it answers `agent tool: yes`.
3. The start-up output has a `platform:` line with a tracker and a VCS host,
   `auth.check` passes for `trackers` and for `vcs`, `git status --porcelain`
   prints nothing, and the checkout is the default branch, equal to its remote
   after `git fetch` (only behind it: `git pull --ff-only`).

If check 1 or 2 fails, stop and name `nerdway:nerd-orchestrate`, which plans
issues on every host and asks before it runs each one. If check 3 fails, stop
with the reason and, without a platform, name `nerdway:determine-platform`.
Never stash or discard the user's changes.

## 2. Fill the queue

`<queue>` is `node ${CLAUDE_PLUGIN_ROOT}/scripts/autopilot-queue.ts`. It holds
the rules (what is taken, the order, retries, when the run ends) and the state,
in a file outside the repository. Quote every ID: `'#12'`.

**Without arguments** run `<queue> status`. A run without `ended` is
unfinished: go on with `<queue> next`, which keeps its order. Otherwise take
every issue of `issue.list-open`, with `scope` `all`.

**With arguments** `scope` is `named`, and an unfinished run is replaced: say
so in one line. Read each ID with `issue.read-status` and give it
`named: true`; naming an issue takes it even when work on it has started. An
epic stands for its open sub-issues (`issue.read-relations`), with `named`
left out.

Read the relations of all of them in one shell call that prints only ID, phase
and open blockers. `blockedBy` holds the open blockers and the open sub-issues.
Keep the tracker's order and pipe the request to `<queue> start`:

```json
{
  "scope": "all",
  "visibility": "unknown",
  "issues": [
    { "id": "DEMO-1", "phase": "todo" },
    { "id": "DEMO-2", "phase": "backlog", "blockedBy": ["DEMO-1"] }
  ]
}
```

`visibility` is `private` only when the output of an operation says so;
otherwise `unknown`, which counts as public. Do not guess it.

A new run takes over the bugs the run before it could not file, so its first
action may be `file-bugs`. Print the queue as clickable links.

## 3. Do what the queue says

Every command prints the next action. Do it, run the command that answers it,
and repeat until the run ends. Never choose the next issue yourself.

| Action | What to do | Then |
|---|---|---|
| `read-phase` | read `id` with `issue.read-status` | `<queue> next '<ID>' <phase>` |
| `dispatch` | run the issue (below) | `<queue> record '<ID>'` with the report on stdin |
| `file-bugs` | file each bug (below) | `<queue> filed <key> '<ID>'` after each one |
| `finished`, `stop` | go to section 4 | |

**Run the issue.** First the checkout: with a clean tree on another branch,
switch to the default branch; then `git pull --ff-only`. Start one new
`nerdway:issue-runner` with `run_in_background: false`. Never two runners at
once, and never the same runner for a second issue. Its prompt is only:

```
issue: <ID> <URL>
platform: <the object on the start-up output's platform: line>
repository: <absolute path>
plugin root: <absolute path>
visibility: <as in the request; unknown when no longer in view>
retry: <yes when the action says true, else no>
```

Its last message is one JSON object; pass it on as it is, through a heredoc
with a quoted delimiter. When `record` refuses it, or the runner returned
nothing, read the phase with `issue.read-status`. When the phase is not `done`,
first post the error on the issue with `issue.comment`, as a `## Session summary` comment where and in the layout
`${CLAUDE_PLUGIN_ROOT}/adapters/tracker-roles.md` says: the run stopped without
a valid report, the phase, and the error of the `Agent` call when there was one.
Never quote the runner's text there: it may name a security hole. Then run
`<queue> record '<ID>' --phase <phase>`. Then print one or two lines: the
issue, its outcome and the link that proves it. Do not repeat the runner's
work or look into its diff.

**File a bug.** Look in `issue.list-open` for an open issue that already
describes the same bug and use it. Otherwise run `issue.create`, marked as
`trackers --section "Bugs"` says; when the label is missing, file the bug
without it and say so in the final report. Title and evidence come from the
action; an urgent bug (`place: front`) also gets the reason for its urgency, in
the body of the new issue or, for a duplicate, in a comment on the open one.
Follow `${CLAUDE_PLUGIN_ROOT}/adapters/tracker-roles.md` for the
layout and the guard. When the action has `blocks`, record it with
`issue.add-blocked-by` on that issue; a tracker without that operation gets a
comment. A bug the queue marks `kept private` is in no action: write it on no
tracker.

**Stop on a broken environment.** When the tracker or git returns an error, the
tree is not clean, or the pull is refused, stop with the exact error and go to
section 4. Nothing is lost: starting the skill again without arguments goes on
with the run, and when that one had ended, the new run first files the bugs
still `to file`.

**After compaction** run `<queue> next`: it repeats the open action. An issue
that was running is dispatched again and goes on from its phase.

## 4. Final report

Run `<queue> status` and report, every identifier linked per *Clickable links*
in `${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md`:

- merged, with PR and merge commit;
- parked, with the question and the link to it: the user answers on the issue
  and starts the skill with that ID;
- failed, with the error and the draft PR when there is one;
- blocked (with what it waits for), skipped and not started, with the reason;
- bugs filed, urgent ones first, and those still `to file`, which the next start
  of the skill files;
- security bugs `kept private`, with their evidence, because they are written
  nowhere else but in the local queue file;
- why the run ended.

## Related skills

- `nerdway:auto-issue-mode`: the run of one issue, which the runner follows.
- `nerdway:grill`: settles the open decisions with `answers: recommended`.
- `nerdway:nerd-orchestrate`: the same backlog with a question before each run.
