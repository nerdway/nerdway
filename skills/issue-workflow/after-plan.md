# Issue workflow: after the plan

Read by recipe 2 (`post-plan.after-plan`) of `adapters/hosts/<host>.md`, once
the `## Implementation plan` comment is on the tracker and the phase is
`todo`. The shared core of `SKILL.md` still applies; `${CLAUDE_PLUGIN_ROOT}`
is the plugin root resolved there.

## The question

Ask one question with the tool the recipe names, else as a numbered list.
Header, question and labels are in the conversation language. One sentence:
the plan for `[<ID>](<url>)` is posted; how to go on. The first option offered
is the recommended one, marked so. "tak", "yes" or "1" picks it, another
number that option. A synthetic skip (`Questions skipped by the user`, no
other user text) is not an answer: re-ask as the numbered list; never pick
for the user.

## The options

The recipe says which of these its host offers; the order never changes.

1. **Implement in a subagent** — a separate agent does the work; this session
   keeps a short report.
2. **Implement here** — the work happens in this session.
3. **New session** — the user moves the issue to the in-progress phase and
   continues in a new session.
4. **Stop for now** — the plan waits; the phase stays `todo`.

Picking 1 or 2 is an explicit implement command. Check with `issue.read` that
the plan comment exists, then write `in-progress` with `issue.set-status` as
the record of that choice, never before the pick.

- **Implement here** → read `implementation.md` and run it from step 4.
- **New session** → print the message of *Asking the human to move a phase*
  in `${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md`, plus the bare ID to type
  in the new session. Do not write `in-progress`.
- **Stop for now** → stop. Write no phase, do not Start, do not edit the repo.

## Implement in a subagent

1. **In this session**, settle the branch question of `implementation.md`
   step 4 when the checkout is not on the base branch: a subagent cannot ask.
2. **Dispatch one `general-purpose` agent** (`generalPurpose` on Cursor) and
   leave the checkout alone while it runs. Its prompt carries the issue ID and
   URL; the resolved platform block (adapter paths, status strategy and map);
   the tracker roles and, in dual tracker mode, the agent issue's ID and URL
   and its adapter path; the plugin root, the repo root and the settled
   branch; that the user picked where to implement; the text of the
   `issue-workflow` skill extensions this session applied, verbatim; the
   report shape below; and these instructions:
   - follow `${CLAUDE_PLUGIN_ROOT}/skills/issue-workflow/implementation.md`
     steps 4 to 6b, with the issue's plan comment as the plan; an existing
     branch and PR/MR are continued, not created again;
   - commit and push as work lands;
   - route every tracker write as
     `${CLAUDE_PLUGIN_ROOT}/adapters/tracker-roles.md` says, its guard
     included;
   - never ask the user: where a step needs the user's answer (a file outside
     the plan, a spec change, a missing test approach, `nerdway:debug` out of
     fixes), stop and return the question with its options;
   - never write a phase, start a review, merge, close the issue or post the
     session summary.
3. **Check the report**: the branch and the open PR/MR exist and the criteria
   table is there. Print it with clickable links.
4. **`stopped: no`** → step 7 of `implementation.md`: this session asks about
   the code review and runs it.
   **`stopped:` with a question** → ask the user, then continue the same
   agent with the answer, or dispatch a new one that also carries the answer
   and the previous report.
   **`stopped:` with an error, or no report** → report what is pushed and
   offer **Implement here**.

Report shape, nothing else:

```
branch: <name>
pr: <URL, or none>
criteria: <the criteria verification table>
test approach: <mode, and under no tests the stand-in check's result>
diff gate: <its last line and the warnings left>
notes: <decisions and gotchas, one per line, or none>
stopped: <no, or the reason or question>
```
