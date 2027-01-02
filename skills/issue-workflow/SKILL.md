---
name: issue-workflow
description: >-
  Mandatory workflow for an existing tracker issue. Invoke FIRST when the
  user gives an issue ID (TEAM-123, #123, owner/repo#123, group/project#123,
  AB#123) to plan or implement. The issue's phase on the tracker decides the
  step: plan, implement, code review or close-out.
---

# Issue workflow

**Start-up.** Before the first step run
`node <base>/../../scripts/skill-start.ts issue-workflow --ask-tool <tool>`
once: `<base>` is this skill's base directory, `<tool>` the first of
`SendToUser`, `clarify`, `AskUserQuestion`, `AskQuestion` you have (none: leave
it out). It prints the platform, tracker roles, host, vault and skill
extensions; apply the `before` ones now, the `after` ones after the last step.
If it fails, go on without extensions.

## First step: the issue, before the work

The first step after accepting a task is an issue in the tracker, and its
number in your reply, before any work starts. Find the issue the task belongs
to or create it with `nerdway:issue-writer`, tell the user its clickable
issue link (`[<ID>](<url>)` from `issue.url`, per *Clickable links* in
`${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md`), and only then plan, edit or
run anything that changes the repo. Questions, analysis and
reading code need no issue.

This rule binds every agent that reads this skill, including bots that run no
hooks: for them nothing else checks it. Where the plugin's hooks run (Claude
Code, Cursor), a repo with a configured tracker gets a reminder at the start
of work, and `git commit` and `git push` are blocked on a branch whose name
carries no issue ID. Only the user turns both off (`issue_gate.enabled:
false` in the nerdway config, or `NERDWAY_NO_ISSUE=1`). Tag-only pushes and
branches under `issue_gate.exempt_prefixes` (default `feature/`, `hotfix/`)
always pass.

## Platform and adapters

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

No platform configured → invoke `nerdway:determine-platform`, then go on with
the platform it prints. For an issue in another repository
(`owner/repo#123`, `group/project#123`) add `--issue-repo <owner>/<repo>` to
every operation on that issue; branch and PR/MR stay in this one.

`platform` below is the object on the start-up output's `platform:` line,
statuses and absolute adapter paths included. Pass it as it is to
`issue-start` and `issue-close`, to every subagent, and as `args.platform` to
the workflow islands, which cannot run a command. With `vault: mcp if …`, set
`adapters.vault` to `null` when the connector is not connected; an island
turns a `null` adapter into a `gaps` entry and runs no command of another
platform.

Host-specific behaviour is an operation too: `post-plan.after-plan`, printed
with `--host <host>`, the id on the `host:` line. Start runs `dispatch`
before launching anything. `nerdway:auto-issue-mode` runs no host operation.

## Phases and status strategy

This skill dispatches on the five canonical phases — `backlog`, `todo`,
`in-progress`, `in-review`, `done` — never on a tracker's own state names.
The strategy and map are `platform.statuses`, the rules
`${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md`. `issue.read-status` yields a phase
through that strategy and `issue.set-status` writes one. A value the map does
not hold is **phase unknown**: report the raw value and dispatch nothing. A
strategy the adapter lists as `—` → stop and ask the user to run `/bind-statuses`. Format every
identifier in chat reports, prompts, and tracker comments (`## Implementation
plan`, `## Spec change`, `## Session summary`) as a clickable Markdown link
(`[label](url)`) per *Clickable links* in
`${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md`.

## Where the spec and the plan live

The tracker carries the spec (ADR-0008); the repository holds code only — no
spec or plan files, ever.

- **The issue description is the current spec**: WHAT and WHY, in the
  sections of `issue-writer/issue-template.md`, with a checklist of acceptance
  criteria, each naming how it is checked (`— check: <test or command>`).
- **The `## Implementation plan` comment is the plan**: HOW, including the
  files it will change.
- **`## Spec change` comments are the spec's history**: each says what changed
  in the description after work started, and why.

Read the spec from the description and its history from the `## Spec change`
comments. Every write uses existing adapter operations only:
`issue.update-description`, `issue.comment`, `issue.set-status`.

**Tracker roles.** Route every write as
`${CLAUDE_PLUGIN_ROOT}/adapters/tracker-roles.md` says. In dual tracker mode
the plan, spec changes, grill state, session summaries and guide markers go
to the agent issue, the phase is read on the human issue, and every nerdway
comment on the human issue passes the guard first. Text written by people is
never edited or judged.

## When this skill applies

The user gave an **issue identifier** — `TEAM-123` on Linear; `#123` or
`owner/repo#123` when the platform config says `tracker: github`; `#123` or
`group/project#123` when it says `tracker: gitlab`; `#123`, `AB#123` or a
bare work item number when it says `tracker: ado` (elsewhere `#123` is only a
number, often a PR) — in a fresh session or mid-conversation — with intent to plan or implement (including Polish:
*zaplanuj*, *zrealizuj*, *zrób*, *weź*, *napraw*, *wdroż*), or any message
arrives in a session already working an issue.

The **issue's phase on the tracker is the single source of truth** for what to
do, together with an **explicit implement command** in chat when the user
gives one. The user steers by changing the phase on the tracker — a state, a
label, or a `Status:` marker comment, depending on the strategy — or by
asking you to implement (`zaimplementuj`, `implement`, a clear Start /
implement approval). A bare issue ID is not that command.

## Hard gates (do not skip)

1. **Before any repo change** (edit, write, build, install, commit, PR,
   CloudAgent launch): a comment whose **first heading line is
   `## Implementation plan`** must already exist on that same issue
   (`issue.read`). Acceptance criteria already in the description, a
   handoff from another bot, or "do it now" / "zrób od razu" **do not
   waive** this. The plan may be short and quote the AC, but it must exist
   on the tracker. A stub that is not the plan-template is not a substitute
   (DEMO-473, 2026-10-28). The issue's phase must also be **`in-progress`**
   before Start — written by the user on the tracker, **or** written by
   you with `issue.set-status` when one of these is true:
   - an **explicit implement command** in chat (`zaimplementuj <ID>`,
     `implement <ID>`, a clear approval to Start / implement) **and** the
     plan comment already exists — then write `in-progress` and continue
     Start → impl; do not wait for a manual status click;
   - the agent is running via **`nerdway:auto-issue-mode`** and the plan
     comment already exists (AIM autonomy). A bare issue ID or a planning-only
     prompt is not an implement command: post or refine the plan, write
     `todo`, then run `post-plan.after-plan` for the host. Do **not** write
     `in-progress` yourself unless the user picks an implement option of its
     menu, which is an explicit implement command.
2. **No plan comment** (any phase, including `in-progress`, including
   `zaimplementuj` / `implement`): dispatch to **Planning** first. Post the
   plan. On a bare-ID / planning-only turn write phase `todo` and run
   `post-plan.after-plan` for the host. Never Start, never edit,
   never CloudAgent until the plan comment exists — even when the user said
   `zaimplementuj`. OPS-22 (2026-10-27) launched a CloudAgent without a
   posted plan. Via auto-issue-mode, after that comment exists, write
   `in-progress` and continue (AIM autonomy). AIM runs no host operation.
3. **Phase check every turn**: at the start of every turn that touches the
   issue, run `issue.read-status` and dispatch on the current phase. It may
   have changed since the last message.
4. **After every working session** on the issue: post a `## Session summary`
   comment and write its checkpoint (`session-summary.md`).
5. **Never bring up a merge yourself.** In every phase, until the user asks to
   close or merge, sets `done` on the tracker or starts
   `nerdway:auto-issue-mode`, propose no merge, no close and no merge method,
   and ask no question about them: report the state and stop. The method is
   already settled, on the `merge:` line of the start-up output, and
   `issue-close` applies it. Before you describe a phase to the user, read its
   phase file.

Allowed regardless of phase: tracker read operations, reading code for
analysis, drafting plan text, posting tracker comments, answering questions.
A CloudAgent launch is a repo change: it is not allowed here.

## Dispatch by phase

Fetch first — `issue.read`. That one JSON
carries the state, the full description and every comment (linked PRs appear
as GitHub-sync comments); inline images stay markdown URLs in the bodies.
Read the phase from it with the strategy's read recipe (under `comment` the
marker is in those comments), then:

| Phase | What to do |
|-------|------------|
| `backlog` / `todo`, no implement command | **Planning** — draft and post a plan (or refine the existing one); write phase **`todo`**; end the turn with the host's `post-plan.after-plan` (step 3) |
| `backlog` / `todo`, implement command, plan comment present | write **`in-progress`** with `issue.set-status`, then **Implementation** (Start if branch/PR missing) |
| `backlog` / `todo`, implement command, no plan comment | **Planning** first — post the plan, write **`todo`**, do not Start. Never Start, never edit, never CloudAgent |
| `in-progress`, no comment starting with `## Implementation plan` | **Planning** first — same as `backlog` / `todo` without a plan: draft and post the plan, write phase **`todo`**. Never Start, never edit, never CloudAgent — even on `zaimplementuj` |
| `in-progress`, plan comment present | **Implementation** — rebuild context from the description (the spec), the `## Implementation plan` comment and later comments (`## Spec change`, plan extensions); if branch/PR missing, run the Start step first |
| `in-review` | **Code review** — present the code-review menu with the clickable issue link (`[<ID>](<url>)` from `issue.url`) |
| `done` (set manually, PR unmerged) | **Close-out** — the user's guide (`nerd-personal-docs`), then push, merge PR, ask about switching to the base branch |
| `done`, no PR, no trace of work | **Warning and bug proposal** — the rule *A done issue without a trace of work* in `${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md`: report it with the clickable issue link (`[<ID>](<url>)` from `issue.url`), offer to draft the bug with `nerdway:issue-writer`, and stop; never a comment alone, never a phase change |
| unknown | report the raw value read from the tracker with the clickable issue link (`[<ID>](<url>)` from `issue.url`) and stop |

This table also governs a bare issue ID typed into a **fresh session**: check
the phase and do what it says — do not restart planning for an issue already
`in-progress` that already has the plan comment; without that comment,
Planning first even from `in-progress`.

### Phase files

Each phase's steps live in a file next to this `SKILL.md`
(`${CLAUDE_PLUGIN_ROOT}/skills/issue-workflow/<file>`, or this skill's base
directory). Read a phase file when the dispatch enters that phase, then follow
it, or before you describe that phase to the user (hard gate 5); read no other
ahead of time.

| Phase | File | Read it when |
|---|---|---|
| Planning (`backlog` / `todo`, or `in-progress` with no plan) | `planning.md` | the dispatch says **Planning** |
| After the plan (`todo`, plan just posted) | `after-plan.md` | `post-plan.after-plan` runs |
| Implementation (`in-progress`, plan comment present) | `implementation.md` | the dispatch says **Implementation** |
| Code review (`in-review`, or right after implementation) | `review.md` | the dispatch says **Code review**, or step 7 of `implementation.md` |
| Review threads on the PR/MR | `review-threads.md` | the review island (or its sequential fallback) has finished |
| Close-out (on user request, or `done` set manually) | `close-out.md` | the dispatch says **Close-out** |
| Session summary (mandatory) | `session-summary.md` | a working session on the issue ends, in any phase (hard gate 4) |

### Phase summaries

What each phase does and the gate it holds, so the dispatch can be checked
before the file is read. A summary is not the phase: if the phase file
cannot be read, stop and report `phase file <file> could not be read` with
the clickable issue link; never run a phase from its summary alone.

- **Planning** (`planning.md`) — gather context (the plan-context island, or
  sequentially), grill when the issue is ambiguous, draft from
  `plan-template.md`, post the `## Implementation plan` comment, write
  `todo` and end the turn with the host's `post-plan.after-plan`. No repo
  change in this phase.
- **After the plan** (`after-plan.md`) — one menu: implement in a subagent,
  here, in a new session, or stop. No `in-progress` before the pick.
- **Implementation** (`implementation.md`) — Start through `issue-start`,
  follow the plan's test approach, stay inside its Affected Files, verify
  every criterion, write the readiness description, then offer code review.
  Never offer to merge or close.
- **Code review** (`review.md`) — confirm the range, run the four-axis
  review island (or its sequential fallback), check each verified finding
  against the code, push the fixes. Then **review threads**
  (`review-threads.md`): reply to every thread, never resolve one.
- **Close-out** (`close-out.md`) — only on the user's request or a manual
  `done`: the checkpoint must exist, then `nerd-personal-docs`, then
  `issue-close`.
- **Session summary** (`session-summary.md`) — the `## Session summary`
  comment and the `## Checkpoints` entry together, as one step, after every
  session.

## Nerdbrain entity-page integration

- Query open work with `issue.list-open` instead of asking the user.
- When recording a decision on the entity page (nerdbrain write trigger),
  link it to the issue ID, e.g. `2026-05-05 — chose JWT (LIN-123)`.
- The session-summary step writes a `## Checkpoints` entry
  (`session-summary.md`); it rides
  the same `session-summary` → `wiki-write` edge of the graph as any other
  entity-page update. `personal-docs` depends on that write, so a comment
  without the checkpoint is not a valid close-out when the vault is reachable.

## Related skills

- `nerdway:issue-writer` — upstream: creates the issue (in Backlog)
  that this skill plans and implements.
- `nerdway:issue-start` — the Start chain step 4 delegates to once the
  user has set `in-progress` (branch, start commit, push, draft PR/MR);
  mirror of `issue-close`.
- `nerdway:bind-statuses` — binds the phases to the tracker (strategy and
  map) this skill reads and writes.
- `nerdway:nerd-personal-docs` — the user's guide in nerdbrain, written in
  the close-out before `issue-close`.
- `nerdway:issue-close` — the close-out chain (commit, push, merge,
  switch to base, write `done`).
- `nerdway:auto-issue-mode` — user-invoked autonomous run of the same
  lifecycle; the one place the agent writes `in-progress` itself.
- `nerdway:issue-next-step` — diagnoses an issue's phase, names the next
  step and hands off here (or to `auto-issue-mode`) without retyping the ID;
  it may write `in-progress` after the user agrees in chat.
- `nerdway:nerdbrain-search` — rg recipes underlying `nerdbrain-wiki`'s
  Graph recall step (used by step 0b of `planning.md`).
- `nerdway:project-continue` — reads the checkpoint this skill writes and
  answers "where were we" for the project; it hints at the issue ID to type
  here, never enters this workflow by itself.
- `nerdway:nerd-orchestrate` — planning for every unplanned issue in a
  project, then a yes before `auto-issue-mode`; it runs this skill's
  Planning phase only and stops before `post-plan.after-plan`.
- `nerdway:tdd` — the implementation loop step 5 hands off to under
  `mode: TDD`.
- `nerdway:debug` — the cause-finding loop an issue labelled Bug is planned
  around (step 1); `tdd` hands an unexplained red to it during implementation.
- `nerdway:grill` — the grilling session of step 1a (`issue: <ID>`); its
  confirmed outcome feeds the spec refinement and the plan.
- `gitlab-to-linear` / `simgit` — GitLab → Linear import (separate flow).
