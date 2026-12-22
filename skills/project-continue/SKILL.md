---
name: project-continue
description: >-
  Answer "where are we" for the current project in one step: read the newest
  entry of `## Checkpoints` on the project's nerdbrain entity page, verify it
  against the repo (git) and the tracker (Linear, GitHub Issues, GitLab Issues, Azure DevOps Boards, Jira Cloud), report any drift, and — only with the
  user's consent, or when no checkpoint exists yet — record a fresh checkpoint.
  Use when the user switches to a project (also on another machine) and asks
  "gdzie jesteśmy", "na czym stanęliśmy", "kontynuuj projekt", "continue",
  "where were we", "what's the state of this project". Reports and hints at the
  issue ID to type; never enters issue-workflow by itself.
---

# Project continue: project checkpoints

**Skill extensions.** Before the first step run
`node <base>/../../scripts/skill-extensions.ts load project-continue before`, with
`<base>` this skill's base directory, and after the last step the same with
`after`. Follow what it prints; a failed command or a missing script means no
extensions.

One conversational pass: **read → verify → report → (ask) → write**. The
checkpoint lives on the entity page, so this skill works offline against the
vault and only reaches the tracker for the status check, the open-issue list and
the relations behind the suggested next step.
The write, when it happens, goes through the `nerdbrain-wiki` procedure
(section mode *Prepend, capped*, `updated:` bump, `log.md` line) — never
through ad-hoc file surgery.

## Platform and adapters

Tracker commands live in an adapter file at the plugin root, never in this
skill. This skill only reads, through seven operations of the tracker adapter:
`issue.read-status` (status of the checkpointed issue), `issue.read` and
`issue.read-branch` (the comments and branch name of a `done` issue, Step 3),
`issue.list-open`
(every open issue of the project, Backlog included), `issue.read-relations`
(parent, siblings and links behind the suggested next step),
`issue.resolve-from-branch` (the issue of the checked-out branch, Step 5) and
`issue.url` (the link of the hinted issue):

```
${CLAUDE_PLUGIN_ROOT}/adapters/trackers/<tracker>.md
```

If `${CLAUDE_PLUGIN_ROOT}` was not substituted, the plugin root is two
directories up from this skill's base directory; when no `adapters/` directory
is there, stop with `nerdway plugin root not found: this skill needs the
nerdway plugin install (README, Install)` and improvise no tracker or VCS
command.

Take `<tracker>` and its identifiers (for Linear: team key and project UUID;
for GitHub Issues: `github.owner`/`github.repo`; for GitLab Issues:
`gitlab.group`/`gitlab.project`; for Azure DevOps Boards: `ado.org`/`ado.project`
with `ado.team`/`ado.board`; for Jira Cloud: `jira.site`/`jira.project`)
from the nerdway platform config (read from disk as
`${CLAUDE_PLUGIN_ROOT}/adapters/platform.md` describes, never from context), else
from the entity page frontmatter `platform:` — a legacy `linear:` block there means
`tracker: linear` with that `team` and `project`. With neither, or with no
adapter file for the value, report the tracker checks as "tracker unknown —
run `/determine-platform`" and carry on with git alone.

Take the status strategy and map from the platform's `statuses` block, else
the tracker adapter's `## Statuses` default;
`${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md` defines how a value maps to one
of the canonical phases (`backlog`, `todo`, `in-progress`, `in-review`,
`done`) and defines *Clickable links* for all reports.

## Git commands

Each proven in this repo with the exit codes relied on below:

| Purpose | Command | Exit |
|---------|---------|------|
| Refresh remote refs, drop deleted ones | `git fetch -q --prune` | — |
| Is the hash known here | `git cat-file -e <hash>^{commit}` | 0 known / 128 unknown |
| Does the branch exist | `git rev-parse --verify --quiet refs/heads/<branch>` then `refs/remotes/origin/<branch>` | 0 exists / 1 missing |
| Is the hash still in the branch history | `git merge-base --is-ancestor <hash> <ref>` | 0 ancestor / 1 not |
| Work done after the checkpoint | `git log --oneline <hash>..<ref>` | — |
| Local branch vs its remote | `git rev-list --left-right --count <branch>...origin/<branch>` | — |
| Default branch on origin | `git symbolic-ref --short refs/remotes/origin/HEAD` | — |

## Step 1 — Locate the checkpoint

The SessionStart inject names the project (`slug:`) and the vault tier. Build
the page path from the slug and **read the section from disk** — the hook
injects a whitelist of sections and `## Checkpoints` is lazy, so it is never
in the inject and may even be cut by the byte budget:

Resolve `<WIKI>` once:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/resolve-vault.ts" "$(git rev-parse --show-toplevel)"
```

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/wiki-section.ts" "<WIKI>/entities/projects/<slug>.md" "Checkpoints"
```

Exit 1 means the page has no such section, exit 3 that there is no page to
read. Without a shell, when the script cannot run, or when exit 1 names an
open code fence, read the file and take the lines after the line that is
exactly `## Checkpoints` up to the next `## ` line.

When that directory is absent and a vault connector is connected (tier
`mcp`, probed as `nerdway:nerdbrain-wiki` says), read the section instead
with `page.read-section` of `<H1>::Checkpoints` from
`${CLAUDE_PLUGIN_ROOT}/adapters/vault/mcp.md`; every write below goes through
the same adapter.

Take the first bullet under `## Checkpoints` (entries are newest first) and
split it on the format defined in `nerdbrain-wiki`:

```
- YYYY-MM-DD — <ISSUE-ID> · <phase> · <branch> @ <hash> — next: <one line>
```

Then branch on what you found:

- **`tier=none`, or no entity page for this project** → skip to
  [Step 5 — No checkpoint](#step-5--no-checkpoint) in read-only mode: state
  the situation from repo and tracker, say plainly that nothing was written
  because the vault is unreachable, and stop.
- **Page exists, but the section is missing or empty** → Step 5 with a write
  at the end.
- **An entry exists** → Step 2.

## Step 2 — Verify against git

Run `git fetch -q --prune` first; a checkpoint written on another machine
only makes sense against fresh remote refs, and without `--prune` a branch
deleted on origin after a merge keeps a stale `origin/<branch>` here and
looks alive. Then collect the **branch tips** that exist: `origin/<branch>`
and the local `<branch>`. Either may be missing; either may be ahead of the
other (a fast-forward pull due here, or unpushed work on this machine).

Walk the cases in this order and **stop at the first one that fires**: each
later check assumes the earlier ones passed (an unknown hash makes every
`merge-base` below exit 128; a missing branch leaves nothing to compare
against). Report the case that fired with its evidence — they mean different
things and call for different actions:

| # | Check | Meaning | Report as |
|---|-------|---------|-----------|
| 1 | `git cat-file -e <hash>^{commit}` → 128 | the fetch just ran, so the commit exists only on the machine that wrote the checkpoint — it was never pushed | "checkpoint commit not on origin — push it from the other machine; nothing to pull here" |
| 2 | no `origin/<branch>` **and** no local `<branch>` | the branch is gone; run `git merge-base --is-ancestor <hash> origin/<default>` — 0 means the work was merged. On 1, run the trace check of *A done issue without a trace of work* (`${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md`) for the checkpoint's issue: a hit means a squash or rebase merge rewrote the hashes, none means the work was lost or rewritten. Without a resolvable `origin/<default>` (no remote, unset `origin/HEAD`) compare against `HEAD` instead | "branch merged (or: merged by squash or rebase; or: branch gone, no trace on `<default>`)" |
| 3 | `git merge-base --is-ancestor <hash> <tip>` → 1 for **every** existing tip | history was rewritten after the checkpoint | "hash is not in the branch history any more" |
| 4 | `git log --oneline <hash>..<ref>` is non-empty, where `<ref>` is the tip that contains the hash (`origin/<branch>` when both do) | work continued after the checkpoint (typically a session that never wrote one) | "N commits after the checkpoint" + the log |

Case 3 must test both tips: a checkpoint taken after a local commit that was
never pushed is an ancestor of the local branch but not of `origin/<branch>`,
and that is unpushed work, not a rewrite. An empty log in case 4 means git
and the checkpoint agree. When both tips exist, add one line from
`git rev-list --left-right --count <branch>...origin/<branch>`: local behind
means a fast-forward `git pull` is due, local ahead means unpushed work on
this machine — neither is drift in the checkpoint. Case 4 is what a lagging
wiki sync looks like: the repo moved on, the page has not caught up yet.

## Step 3 — Verify against the tracker

Run `issue.read-status` for the checkpointed issue and turn its value into a
phase through the status map.

Turn the status recorded in the entry into a phase the same way — a canonical
phase name is taken as is, anything else (an older entry holding `In Progress`)
is looked up in the map. Compare the two **phases**, not the raw strings. A
difference is drift on its own, reported separately from the git cases — an
issue moved to `in-review` or `done` while the checkpoint still says
`in-progress` is the common one. A failed read (issue deleted, no auth) or a
value the map does not hold is reported as "phase unknown", never as
a match.

When the checkpointed issue reads back as `done`, check it for a trace of
work: the `git log` search of the default branch and the
`## No code in this repo` comment, as *A done issue without a trace of work*
in `${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md` describes (`issue.read-branch`
for the branch name, `issue.read` for the comments). Do the same for every
`done` issue `issue.read-relations` returns in Step 4. No hit and no such
comment is a **done issue without a trace of work**, reported in Step 4
whether or not the checkpoint drifted.

## Step 4 — Report

Print one compact block, always in this shape:

1. **Checkpoint** — the entry as recorded (date, clickable issue
   `[<ID>](<url>)`, status, clickable branch and commit when VCS web URLs
   resolve, next step).
2. **Git** — "in sync" or the case from Step 2 with its evidence (the
   `git log` lines with clickable commit links, the default-branch ancestry
   result, the local/remote ahead-behind count).
3. **Tracker** — "in sync" or `recorded X, now Y` (phases, with the raw values
   when they differ from the phase names), then one warning line per done
   issue without a trace of work: the clickable issue `[<ID>](<url>)` from
   `issue.url`, its phase, and "no commit on `<default branch>` mentions it"
   (never a bare ID beside a separate URL).
4. **Open issues** — the full list from `issue.list-open` (identifiers from
   the platform config), grouped by phase in the order `in-progress`,
   `in-review`, `todo`, `backlog`, each group in the order the tracker
   returned it, each issue formatted as `[<ID>](<url>)` with its title.
   Every open issue is printed, Backlog included, with no cap: the user sees
   all the work that is still open, not only the board.
5. **Suggested next** — one line, always printed, naming one open issue as
   `[<ID>](<url>)` and the reason in one sentence:
   - an issue is `in-progress` → that issue, reason "already in progress"
     (with several, the checkpointed one);
   - none is → the first open issue a signal picks, trying the signals in
     this order: a parent, sibling or linked issue of the checkpointed issue
     (`issue.read-relations` on it, then on its parent); an issue whose
     `blocked by` relations are all `done`; an issue whose title or
     description names the part of the repo the last commits touched
     (`git log --stat -5`); else the first open issue in the phase order of
     section 4. The reason names the signal that fired.
6. **One hint line** — *`[<ID>](<url>)` — type `<ID>` to resume it with
   `issue-workflow`*, using the clickable issue link from `issue.url` and
   keeping only the copy-paste token after `type` unlinked (never a bare ID
   next to a separate URL). The
   hint and the suggestion are all this skill does about the workflow: it
   never dispatches into it, since the status-driven flow has its own gates.

**No drift** (git in sync, tracker in sync, no done issue without a trace of
work): the report is the whole result.
Do not write anything — the checkpoint is still true.

**Drift** in any check: after the report, ask **one question**:
*"Record a new checkpoint from the current state (branch `<b>` @ `<hash>`,
`<ID>` `<status>`)? Suggested next step: `<…>`"* — with a recommended answer.
Without an explicit yes, **nothing is written**. On yes, write via
`nerdbrain-wiki` (Step 6) with the current values, and let the user correct
the "next" line before writing if they want to.

**A done issue without a trace of work**: the question after the report also
offers, as its own numbered option, to draft a bug for each such issue with
`nerdway:issue-writer` (the incident, the issue link, a `related` relation
through `issue.relate`, the marking from the tracker adapter's `## Bugs`).
The skill never offers a comment on the faulty issue in its place, nor a
change of its phase. On yes, invoke `issue-writer` through the `Skill` tool;
its own approval gate decides what gets created.

## Step 5 — No checkpoint

Establish the state from the two sources the checkpoint would have summarised:

Run `issue.list-open`, then:

```bash
git status --short
git branch --show-current
git log --oneline -5
```

Show the result in the Step 4 shape (sections 4 to 6, plus the git state).
**Open issues** is the same grouped list; **Suggested next** follows the same
rules, with the issue of the checked-out branch (`issue.resolve-from-branch`)
as the anchor of the relations signal in place of the checkpointed issue, and
without one the signals start at `blocked by`, so the fallback is the first
open issue in phase order.
Then — page present, vault reachable — record the first checkpoint without
asking: the section was empty, so there is nothing to overwrite and the entry
only captures what was just shown. Pick the issue for the entry in this order:
the issue whose branch is checked out (ID from
`issue.resolve-from-branch`), else the single `in-progress` issue,
else ask which one. With `tier=none` or no page, stop after the report and say
so.

## Step 6 — Write (via `nerdbrain-wiki`)

Invoke `nerdbrain-wiki` and follow its **Prepend, capped** mode for
`## Checkpoints`: new bullet directly under the heading, the newest 10 kept,
`updated:` bumped, one line appended to `log.md`. Field values:

- date — today;
- issue ID and status — from the tracker read;
- branch and hash — `git branch --show-current` and `git rev-parse --short HEAD`
  (after a fetch, and after any commit the user just made);
- next — one line, English, taken from the user's answer or from the newest
  `## Session summary` comment on the issue when the user gave none.

If the page has `## Decisions` and `## Active context` but no
`## Checkpoints` heading, add the heading between them first, exactly as
`nerdbrain-wiki` describes.

## Boundaries

- **Never write without consent when an entry exists.** Drift is reported and
  asked about; a silent overwrite would race whatever syncs the wiki, which
  may still be about to deliver a newer entry from another machine.
- **`tier=none` or no entity page → zero writes**, full stop. The state report
  from repo and tracker is still produced.
- **Vault access goes through the filesystem by default** (`Read`/`Edit` on
  the vault path, `rg` for search); an MCP server is the transport only where
  the vault filesystem is absent (ADR-0010). Never git against the vault
  (ADR-0004, the safety rules in `nerdbrain-wiki`'s `triggers.md`).
- **The tracker is read-only here.** Status changes belong to the user on the tracker,
  or to `issue-workflow` / `issue-close`; a bug for a done issue without a
  trace of work is created by `issue-writer`, after its own approval. The *Suggested next* line is a
  suggestion with a printed reason, never a dispatch: this skill does not
  enter `issue-workflow` for the suggested issue either.
- **The injected page stays authoritative** for stack, commands and
  conventions; this skill narrows the "is it current?" question to one
  section and one entry.

## Related skills

- `nerdway:nerdbrain-wiki` — defines the `## Checkpoints` entry format and
  the Prepend, capped write mode this skill delegates to.
- `nerdway:issue-workflow` — writes a checkpoint in its mandatory
  session-summary step, which is what keeps the history growing; type the
  issue ID from the report to enter it.
- `nerdway:nerdbrain-search` — `rg` recipes if the page has to be found by
  content rather than by slug.
- `nerdway:issue-writer` — drafts the bug for a done issue without a trace
  of work, after the user picks that option.
- `nerdway:issue-next-step` — takes the issue ID this report hints at,
  names its next step and hands off to the flow the user picks.
- `nerdway:nerd-orchestrate` — invokes this skill for the progress
  report, then plans every unplanned issue and asks before auto-issue-mode.
