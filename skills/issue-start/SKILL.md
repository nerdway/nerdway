---
name: issue-start
description: >-
  Start work on a tracker issue already In Progress: create its branch, an
  empty first commit and a draft PR/MR; writes no code. Run by
  issue-workflow's Start step, or when the user asks: "zacznij",
  "rozpocznij", "start DEMO-123", "start #123", "open the PR for".
---

# Issue start

**Start-up.** Before the first step run
`node <base>/../../scripts/skill-start.ts issue-start --ask-tool <tool>` once:
`<base>` is this skill's base directory, `<tool>` the first of `SendToUser`,
`clarify`, `AskUserQuestion`, `AskQuestion` you have (none: leave it out). It
prints the platform, tracker roles, host, vault and skill extensions; apply the
`before` ones now, the `after` ones after the last step. If it fails, go on
without extensions.

A deterministic, mechanical Start. Every step is an explicit command — run
them in order, stop and report on the first error. **Do not ask the user
questions, resolve branch conflicts, deviate from the commands below, or
improvise** — those are out of scope; report and stop instead.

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
not support → stop and report the error the command prints. For an issue in
another repository add `--issue-repo <owner>/<repo>` to its operations; the
branch and the PR/MR stay in this one.

This skill reads the tracker with `issue.read-status`, `issue.read-branch`
and `issue.url`, creates the branch with `issue.create-branch`, and writes no
status; all output links follow *Clickable links* in
`${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md`. `branchName` is the branch name
the tracker derives from the issue (already safe for git).

## Inputs

- `<ID>` — the issue identifier passed by the caller, in the form
  `trackers --section "Issue ID"` gives (`DEMO-123` on Linear, `PROJ-123` on
  Jira Cloud, `#123` on GitHub Issues, GitLab Issues and Azure DevOps Boards).
  If none was passed, stop and ask for it — never guess it.
- `<summary>` — an optional one-paragraph summary for the PR/MR body, passed
  by the caller. When absent, use the issue title.

## Preconditions — check all, stop on the first that fails

1. **The issue is in the `in-progress` phase.** Run `issue.read-status` and
   look the value up in the map it prints; it must be `in-progress`. Any other
   phase, or a value the map does not hold → stop and report it: this is the
   same approval gate `issue-workflow` enforces, and only the user moves the
   issue there. Run `issue.url` and ask for that move in the shape
   *Asking the human to move a phase* in
   `${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md` gives.
2. **The checkout is on the base branch**, or is a linked worktree on no
   branch, as `nerd-orchestrate` creates it. Resolve `<base>` with
   `## Base branch` in `${CLAUDE_PLUGIN_ROOT}/adapters/platform.md`, then:

   ```bash
   git branch --show-current
   ```

   `<base>` → go on. Another branch → stop and report "on `<current>`,
   expected the base branch `<base>`" with the source of `<base>`. Deciding
   whether to branch from another issue branch is the caller's job, not this
   skill's. Empty output → move the worktree to the tip of the base branch:

   ```bash
   [ -z "$(git branch --show-current)$(git status --porcelain)" ] &&
   [ "$(git rev-parse --path-format=absolute --git-dir)" != "$(git rev-parse --path-format=absolute --git-common-dir)" ] &&
   git fetch -q origin &&
   git merge-base --is-ancestor HEAD "origin/<base>" &&
   git checkout -q --detach "origin/<base>"
   ```

   Non-zero exit → stop and report "on no branch, expected the base branch
   `<base>` or a clean linked worktree whose commit is in `origin/<base>`".
3. **The working tree is clean:**

   ```bash
   git status --porcelain
   ```

   Non-empty output → stop and report; leftover changes would land in the
   start commit of the wrong issue.

Then run `issue.read-branch` and call its values `<ID>`, `<title>`,
`<branchName>` and `<url>` below.

## Step 1 — Branch

Run `issue.create-branch` with `<ID>`, `<branchName>` and `<base>` — the
branch checked in precondition 2. It leaves the new branch checked out.

If the branch already exists, the operation fails — stop and report: the
issue was started before, and `issue-workflow` skips Start in that case.

## Step 2 — Empty start commit and push

The VCS host needs at least one commit to open a PR/MR:

```bash
git commit --allow-empty -m "Start work on <ID>"
git push -u origin <branchName>
```

The message is fixed, because the trace check of
`${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md` looks for it: **no co-author,
no model or tool attribution**.

## Step 3 — Open the draft PR/MR

Run `pr.create-draft` with `<base>`, the title `<ID>: <title>` and
the body exactly as `vcs --section "Magic words"` prescribes — it starts with
the line `Fixes <ID>` (one line per issue if the PR closes several) and ends
with `<summary>`. Add the issue `<url>` only when that section shows a URL
line, in the position it shows. Pass the body in the argument
form the operation's notes give. Format the PR/MR as a clickable Markdown link (`[PR #<n>](<url>)` or
`[MR !<n>](<url>)`) as `vcs --section "URL"` says.

## Report

Confirm briefly what happened, formatting every identifier as a clickable
Markdown link per *Clickable links* in
`${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md` (never a bare ID beside a
URL): issue `[<ID>](<url>)`, branch `[<branchName>](<branchUrl>)` (when a
web URL is known), start commit `[<shortSha>](<commitUrl>)`, and draft
PR/MR `[PR #<n>](<prUrl>)` / `[MR !<n>](<mrUrl>)`. If any step stopped
early, report which one and why — the caller decides what to do next.

## Related skills

- `nerdway:issue-workflow` — the status-driven workflow whose Start step
  delegates here once the user has moved the issue to `in-progress`.
- `nerdway:issue-close` — the mirror chain at the other end of the issue:
  commit, push, merge, switch to base, write `done`.
- `nerdway:determine-platform` — records the platform this skill reads.
