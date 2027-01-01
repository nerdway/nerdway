---
name: issue-close
description: >-
  Close a tracker issue whose work is done: check guide, children and PR
  description, then push, merge the PR/MR and set the issue to done. Run by
  issue-workflow's close-out, or when the user asks: "domknij", "zamknij",
  "zmerguj i zamknij", "close out", "merge and close".
---

# Issue close-out

**Start-up.** Before the first step run
`node <base>/../../scripts/skill-start.ts issue-close --ask-tool <tool>` once:
`<base>` is this skill's base directory, `<tool>` the first of `SendToUser`,
`clarify`, `AskUserQuestion`, `AskQuestion` you have (none: leave it out). It
prints the platform, tracker roles, host, vault and skill extensions; apply the
`before` ones now, the `after` ones after the last step. If it fails, go on
without extensions.

A deterministic, mechanical close-out. Every step is an explicit command — run
them in order, stop and report on the first error. **Do not resolve merge
conflicts, switch the merge method, or improvise** — those are out of
scope; report and stop instead.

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

No platform configured, an invalid config, or an operation the platform does
not support → stop and report the error the command prints, except
`pr.mark-ready`, which is then skipped (Step 3). For an issue in another
repository add `--issue-repo <owner>/<repo>` to its operations. Reports follow
*Clickable links* in `${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md`.

This skill writes the tracker once (`issue.set-status`). It reads
`issue.read` (Step 0), `issue.read-relations` and `issue.read-status` (Step
0b), `pr.view` (Step 0c), `issue.url` and, when no ID was passed,
`issue.resolve-from-branch`.

## Resolve the issue ID

Use the ID passed by the caller. If none was passed, run
`issue.resolve-from-branch`, which confirms every candidate before use.

**If no candidate resolves, stop and ask the user for the ID** — never guess it.

Call it `<ID>` below.

## Step 0 — Guide check (gate)

In dual tracker mode (`${CLAUDE_PLUGIN_ROOT}/adapters/tracker-roles.md`),
read the `## Personal guide` comment on the agent issue; merge and phase
writes still target the human issue. This skill posts no comment on the
human issue; the caller already posted the resolution.

This skill never writes the guide. The caller writes it beforehand with
`nerdway:nerd-personal-docs` (`issue-workflow`'s
close-out, `auto-issue-mode`'s close-out stage) and records the outcome as a
`## Personal guide` comment; this step only reads that comment. A guide file
found by a search is not enough: only the verify line on the issue proves it
reached the live wiki.

1. `vault: none, wiki off` in the start-up output → note **wiki off** and
   go to Step 0b: no `## Personal guide` comment is needed. Only this line
   decides it; never conclude it from anything else.
2. Run `issue.read`, take the comment bodies oldest first as a JSON array of
   strings (GitHub's `issue.read` JSON may be passed as it is) and pipe them
   to the reader:

   ```bash
   <comments JSON> | node ${CLAUDE_PLUGIN_ROOT}/scripts/pending-vault.ts outcome
   ```

   It prints the newest `## Personal guide` outcome as JSON with a `kind`.
3. `verified` (a `Guide:` line with the `Verified:` line of the verify
   command) or `not-needed` → note the guide path or the reason for the
   Report and go to Step 0b.
4. `pending` (`Pending: <path>`: no live wiki was reachable and the guide is
   queued on the issue) → note **guide pending** and go to Step 0b. Step 2b
   switches the magic word before the merge, and Step 5 writes `in-review`
   instead of `done`.
5. Anything else (`none`, or `unverified`: a `Guide:` line without
   `Verified:`) → stop — commit, push and merge nothing — and report exactly:

   > No verified guide for [<ID>](<url>): the issue has no `## Personal guide`
   > comment with `Verified:`, `Pending:` or `Not needed:`. Run
   > `nerdway:nerd-personal-docs <ID>` first, then run the close-out again.

## Step 0b — Children check (gate)

An issue whose children are not finished is never closed: closing the parent
can close its children on some trackers, with no work done in them;
`trackers --section "Children on close"` says what this one does.

1. Run `issue.read-relations` on `<ID>` and take its children. No children →
   go to Step 0c.
2. For each child, run `issue.read-status` and look the value up in the
   status map, and run `issue.url` for its link.
3. Every child in phase `done` → go to Step 0c.
4. Otherwise stop — commit, push and merge nothing, and write no phase — and
   report exactly, one line per child that is not `done`, with its phase or
   `phase unknown` for a value the map does not hold:

   > [<ID>](<url>) has children that are not done:
   > - [<child ID>](<child url>) (`<phase>`)
   >
   > Finish each child or detach it from [<ID>](<url>), then run the
   > close-out again.

## Step 0c — Readiness description check (gate)

This skill never writes the PR/MR description. The caller rewrites it for
human reviewers beforehand (`issue-workflow` step 6b, `auto-issue-mode`
stage 4); this step only checks that the description is no longer the start
draft `issue-start` wrote.

1. Pipe the output of `pr.view` through the classifier:

   ```bash
   <pr.view command> | node ${CLAUDE_PLUGIN_ROOT}/scripts/pr-body-state.ts
   ```

   It prints one word: `draft`, `readiness` or `manual`. Both the collapsed
   layout (Summary plus a Details block) and the flat layout count as
   `readiness` when they carry the marker.
2. `readiness` (the readiness description, with its marker) or `manual` (a
   description someone wrote by hand) → note the word for the Report and go
   to Step 1.
3. `draft` → stop — commit, push and merge nothing, and write no phase — and
   report exactly:

   > The PR/MR description of [<ID>](<url>) is still the start draft (the
   > `Fixes <ID>` line, at most one paragraph, then at most the issue URL).
   > Write the readiness description with `nerdway:issue-workflow` step 6b,
   > then run the close-out again.

## Step 1 — Commit leftover changes to tracked files (skip if clean)

```bash
git status --porcelain
```

- **Empty output** → nothing to commit, go to Step 2.
- **Any `??` line** (an untracked file) → stop: commit, push and merge
  nothing. Report each untracked path and the three ways out: `git add
  <path>` to keep it in the PR/MR, a `.gitignore` entry, or deleting it;
  then run the close-out again.
- **Otherwise** → commit the tracked changes (staged files included) with
  a message in the repository's own
  convention: the language and form `git log --oneline -15` shows, or a
  plain English imperative (`Add …`, `Fix …`, `Update …`) when the history
  shows none; **no co-author, no self-attribution**. Derive the summary
  from the changed files or the issue title:

  ```bash
  git add -u
  git commit -m "<short summary of the changes, in the repository's convention>"
  ```

## Step 2 — Push

```bash
git push
```

If it fails because there is no upstream, set it:

```bash
git push -u origin "$(git branch --show-current)"
```

## Step 2b — Keep the issue open while the guide is pending (only when Step 0 noted guide pending)

Skip this step unless Step 0 noted **guide pending**. A merged `Fixes <ID>`
would close the issue on GitHub, GitLab and Azure DevOps and through the
Linear integration, before the guide exists. Switch the magic-word line to
the non-closing `Refs <ID>` (`vcs --section "Magic words"`):

1. Write the new description to a file:

   ```bash
   <pr.view command> | node ${CLAUDE_PLUGIN_ROOT}/scripts/pr-body-state.ts --refs > <file>
   ```

2. Replace the description with `pr.edit-body` and `<file>`.
3. Check it:

   ```bash
   <pr.view command> | node ${CLAUDE_PLUGIN_ROOT}/scripts/pr-body-state.ts --magic
   ```

   `refs` → go to Step 3. Anything else, or a failed edit → stop before the
   merge and report the error.

## Step 3 — Merge

In this order:

1. Read the merge method:

   ```bash
   node ${CLAUDE_PLUGIN_ROOT}/scripts/validate-platform-config.ts --print pr.merge_method "$(git rev-parse --show-toplevel)"
   ```

   It prints `"merge"` (also when the key is absent), `"squash"` or
   `"rebase"`; a non-zero exit → stop and report its stderr. A `—` row
   for it in `vcs --section "Merge methods"` → stop before the merge,
   write no phase, and report that the host does not offer `<method>`
   here and `pr.merge_method` must name a method with a command.
2. `pr.view-base` — **before merging**; capture the base branch for Step 4,
   the draft flag, and the PR `<id>` when it returns one.
3. `pr.mark-ready` — only when `pr.view-base` reports a draft
   (`isDraft: true`); not supported → skip this step.
4. `pr.merge` — the command of the method's row, with the `<id>` from
   step 2 when it takes one.

If the merge fails (conflicts, protected branch, branch policy, insufficient
permissions, a method the host refuses), **stop and report the error**
verbatim with the method used, and say that `pr.merge_method` sets it
(`merge`, `squash`, `rebase`). Never retry with another method, and never
resolve or bypass the error.

## Step 4 — Switch to the base branch and sync

Use the base branch captured in Step 3 — **do not assume `main`**. A linked
worktree ends on no branch, because git allows the base branch in one checkout
only:

```bash
if [ "$(git rev-parse --path-format=absolute --git-dir)" = "$(git rev-parse --path-format=absolute --git-common-dir)" ]; then
  git checkout <base> && git pull
else
  git fetch -q origin && git checkout -q --detach "origin/<base>"
fi
```

## Step 5 — Move the issue to `done` (or `in-review` while the guide is pending)

With **guide pending** from Step 0, write the phase `in-review` with
`issue.set-status` instead of `done`, and report "guide pending on [<ID>](<url>):
the merge is done, the issue stays In Review until
`nerdway:nerd-personal-docs drain` writes and verifies the guide in the
live wiki". Otherwise:


Run `issue.set-status` with the phase `done`: its write recipe with `map.done`
(`Done` on Linear and on Jira Cloud by default, `closed` on GitHub Issues and
GitLab Issues under `label`, the project's Done Status option under GitHub
`native`, the `Closed` board column on Azure DevOps Boards by default). On
GitHub `native` the write sets that Done option and closes the issue, so a
merged `Fixes #<n>` and this step agree.

In dual tracker mode, write the same phase on the agent issue afterwards.

This is idempotent and deterministic: it closes the issue independently of
magic-word timing and covers hosts with no tracker auto-close. An issue the
merge already closed is closed again without error.

## Report

Confirm briefly what happened, formatting every identifier as a clickable
Markdown link per *Clickable links* and *Asking the human to move a phase*
in `${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md` (never a bare ID beside a
URL): the guide check (the guide path with its verify line, the not-needed
reason, guide pending with the `Refs` switch, or wiki off), the children check (no
children, or how many, all done), the description check (`readiness` or
`manual`), committed (or clean), pushed, merged with `<method>` (`[PR #<n>](<prUrl>)` /
`[MR !<n>](<mrUrl>)`, commit `[<shortSha>](<commitUrl>)`), now on
`[<base>](<branchUrl>)` (in a linked worktree: detached at it), and `[<ID>](<url>)` moved to done (or left In
Review with the guide pending). If any step stopped early, report which one
and why with `[<ID>](<url>)`.

## Related skills

- `nerdway:issue-workflow` — the status-driven workflow whose close-out
  phase delegates here.
- `nerdway:nerd-personal-docs` — writes the guide Step 0 checks; the
  caller runs it before this skill.
- `nerdway:issue-start` — the mirror chain at the other end of the issue:
  branch, start commit, push, draft PR/MR.
- `nerdway:determine-platform` — records the platform this skill reads.
