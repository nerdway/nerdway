# Issue workflow: implementation phase

Phase file of `nerdway:issue-workflow`, read when the dispatch in
`SKILL.md` enters this phase. The shared core of `SKILL.md` (first step,
platform and adapters, phases, hard gates, dispatch) still applies here;
`${CLAUDE_PLUGIN_ROOT}` is the plugin root resolved there.

## Implementation phase (`in-progress`)

Enter this phase only when a comment starting with `## Implementation plan`
is already on the issue. If `issue.read` shows none, go to Planning — do not
Start, do not edit, do not launch a CloudAgent, even on `zaimplementuj`.

When the user gave an explicit implement command and that plan comment
already exists, write `in-progress` with `issue.set-status` if the phase is
not already that, then Start. Do not wait for a manual status click.

### 4. Start (once per issue — skip if branch and PR already exist)

A pick of **Implement here** or **Implement in a subagent** in the after-plan
menu on Claude Code or Cursor already names the executor: skip `dispatch`.
Otherwise run `dispatch` (`decideDispatch` in `scripts/lib/dispatch.ts`)
before launching anything. The **dispatch decision** names the executor. A
`cursor-cloud` result launches a cloud executor; `claude-code-local`
posts the local command and launches nothing; `chat-host` continues
here. Choosing writes nothing; the launch belongs to this step.

If the accepted plan flagged an `Odstępstwo od decyzji` (a deviation from a
recorded decision), that acceptance is itself a nerdbrain write-trigger:
invoke `nerdbrain-wiki` to append/update the superseding decision under
`## Decisions` on the entity page before continuing.

The mechanical part of Start — branch from the issue's native `branchName`,
empty start commit, push with upstream, draft PR/MR carrying the `Fixes <ID>`
magic word — is the **`nerdway:issue-start`** chain (Haiku), the mirror of
`issue-close` at the other end of the issue. The chain asks no questions and
requires a clean checkout of the base branch (`## Base branch` in
`${CLAUDE_PLUGIN_ROOT}/adapters/platform.md`), so settle the branch question
here first:

1. **Branch policy** — existing policy unchanged:
   - On the base branch: delegate — invoke `nerdway:issue-start` with
     `<ID>` and a one-paragraph summary for the PR body (from the plan's
     Objective). It reads `branchName` itself, creates the branch, makes the
     start commit, pushes, opens the draft PR/MR and reports the branch and
     the PR/MR URL.
   - On another issue branch: ask the user — (a) branch from current,
     (b) branch from the base branch, (c) stay. After (b),
     `git checkout <base> && git pull`, then delegate as above. After (a) or (c) the
     chain's precondition does not hold — run its steps by hand: for (a)
     `issue.create-branch` with `<branchName>` from `issue.read-branch` and
     the current branch as `<base>`, then on the resulting branch:

     ```bash
     git commit --allow-empty -m "Start work on <ID>"
     git push -u origin <branch>
     ```

     and `pr.create-draft` from the VCS adapter with the base branch as
     `<base>`, the title `<ID>: <title>` and the body from its `## Magic words` section
     (`Fixes <ID>`, a blank line, the one-paragraph summary).

   `Fixes <ID>` (one line per issue if the PR closes several) lets the
   tracker integration track the PR and auto-close the issue on merge.
2. **If `issue-start` stopped early** (issue not `in-progress`, dirty tree,
   branch already exists, missing VCS CLI), fix the reported cause or
   resolve it with the user — never re-run the chain blindly.

### 5. Take the test approach from the plan

There is no menu of implementation modes: the plan's **Test approach**,
approved with the move to `in-progress`, already decided it.

- `mode: TDD` → invoke `nerdway:tdd` and implement against the seams the
  plan lists.
- `mode: no tests` → implement plainly and run the stand-in check the plan's
  reason names. A `no tests` plan without a reason is not approved for
  implementation: ask for the reason and the check, and extend the plan with
  an `issue.comment` before writing code.
- No test approach (a plan written before the field existed) → ask the user
  in chat which mode to use, with TDD as the recommendation, rather than
  guessing.

Leaving TDD is never silent: the mode, and under `no tests` the reason and the
stand-in check's result, go into the session summary's **Test approach**.

### 6. Implement

Follow project conventions. Prefer minimal scope. Run relevant tests/builds.
Commit and push to the PR branch as work lands.

**Stay inside the plan's Affected Files** (frozen rule
`no-change-outside-plan`). Before changing any other file, stop, name the
file and the reason, and continue only after the user's yes in chat; then
post an `issue.comment` that extends the plan with that file. A no means
finding a way inside the list, or a spec change.

**A spec change after work started** — a criterion turns out wrong, the scope
has to move — is never applied silently. Show the new description in chat;
after the user accepts it, write it with `issue.update-description` and post
an `issue.comment` that starts with `## Spec change` (never with `Status:`)
and says what changed and why. The thread then reads as the spec's history.

### 6a. Verify the criteria

Before leaving implementation, run the check of every acceptance criterion in
the spec (the plan's, when the spec has none) and fill the
**Criteria verification** table: criterion, check, result (`pass` / `fail`),
evidence. Any `fail` blocks the move to review — fix it, or settle a spec
change with the user. The table goes into the session summary.

Then run the diff gate, which compares the diff with the approved plan. Save
the `## Implementation plan` comment (with every comment that extends it, and
the issue description when its criteria are the spec's) to `plan.md` and the
table to `record.md`:

```bash
node ${CLAUDE_PLUGIN_ROOT}/scripts/diff-gate.ts <base> --plan plan.md --record record.md
```

It reports files outside **Affected Files**, branch, loop, parser or
money/security code in a diff with no test file, and `— check:` commands the
table does not show as run. It runs in warn mode and exits 0. Clear what you
can (add the test, run the check); pass `--approve <path>` only for a file the
user approved in chat. Its last line and every warning left go into the
readiness description. Without a shell, compare the three by hand.

### 6b. Write the readiness description

With every criterion at `pass`, rewrite the PR/MR description for a human
reviewer: the readiness description (*opis gotowości*). It is written here,
on the session model, never in `issue-close`. What it holds — sections,
language, the marker — is defined once in the bundled
`readiness-description-template.md`; this step says how it reaches the PR/MR.

1. **Pick the layout.** Read `pr.collapse_details` with one CLI call:

   ```bash
   node ${CLAUDE_PLUGIN_ROOT}/scripts/validate-platform-config.ts --print pr.collapse_details "$(git rev-parse --show-toplevel)"
   ```

   `true`, a missing key, or no config (the command still prints `true`) →
   the template's collapsed body (Summary, then Details, After merge outside).
   `false` → the template's flat body (today's layout, no Summary). Exit 4
   or 5 → stop as `adapters/platform.md` says.
2. **Write it to a file** from the chosen body of the template, the diff,
   the table of 6a with the diff gate's result and, once a review has run,
   its results.
3. **Read the state of the current description.** Pipe the output of
   `pr.view` through the classifier:

   ```bash
   <pr.view command> | node ${CLAUDE_PLUGIN_ROOT}/scripts/pr-body-state.ts
   ```

   It prints one word: `draft` (the start draft — the magic-word lines and at
   most one paragraph — or an empty description), `readiness` (a description
   carrying the marker `<!-- nerdway:pr-body -->`), or `manual` (anything
   else: someone changed the description by hand).
4. **Overwrite only what the workflow wrote.** `draft` or `readiness` → run
   `pr.edit-body` with the file. `manual` → leave the description as it is,
   post the file with `pr.comment`, and tell the user that the new version
   went out as a comment because the description was changed by hand.
5. **Keep within the platform's limit.** Count the characters
   (`wc -m < <file>`) against the limit the notes of the adapter's
   `pr.edit-body` give (Azure DevOps: 4000). Over the limit, the description
   keeps a shortened Evidence table — the `fail` rows and the key criteria —
   and one line saying the full table is in a comment; post the full table
   with `pr.comment`.

Run the step again when later work changes what the description says (fixes
from the review): the marker lets it overwrite its own text, and never a text
someone wrote by hand.

### 7. After implementation: offer code review — never closure

Only with every criterion at `pass` (6a) and the readiness description
written (6b). Do **not** offer to merge the PR or
close the issue. Enter the review phase
(same as the `in-review` phase: read `review.md`): confirm the change range, then run
the review island.
