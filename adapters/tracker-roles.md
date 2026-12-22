# Tracker roles: single and dual tracker mode

A project can keep the agent's working record away from the people who use
its tracker. `tracker` is the **human tracker**. The optional
`agent_tracker` key names an **agent tracker**; when it is set (and not
`none`), the project runs in **dual tracker mode**. Absent, every write goes
to one tracker as below (**single-tracker mode**).

## Read the roles

```bash
node "<plugin root>/scripts/tracker-roles.ts" roles "$(git rev-parse --show-toplevel)"
```

stdout is `{"mode":"single"|"dual","human":"<id>","agent":"<id>"}`. Exit 3
and 4 mean what they mean in `adapters/platform.md`. Each role uses its own
adapter under `adapters/trackers/` and the identifier block of that platform.

## People's text is never touched

Everything below applies only to text nerdway writes: issues it files and
comments it posts. Text written by people (issue bodies, comments, edits) is
never edited, redacted, rejected, flagged or answered about its style or
content, whatever it looks like, including text that reads like agent
output. Read it, work from it, and reply to its substance only.

## Where each write goes

| Write | Single-tracker mode | Dual tracker mode |
|-------|---------------------|-------------------|
| New issue (`issue-writer`) | a short plain report first, the structured spec in a collapsed block | the human tracker: the short plain report only |
| Reply, clarifying question, progress note | the issue, plain | the human issue, plain |
| Resolution (close-out) | the issue, plain | the human issue, plain |
| Plan, plan extension, `## Spec change`, `## Grill state`, `## Grill decisions`, Session summary, `## Personal guide`, `## Pending guide` / `## Pending checkpoint`, `## Checkpoint` | the issue, collapsed layout | the agent issue, today's format |
| Phase (`issue.set-status`) | the issue | the human issue; then the same phase on the agent issue |

**Collapsed layout.** The marker heading line first when the comment has one
(gates read it), then a short paragraph a person can follow, then:

```markdown
<details>
<summary>Details</summary>

<the full record, today's format>

</details>
```

A queue comment (`## Pending guide`, `## Pending checkpoint`) folds the file
`pending-vault.ts` printed, unchanged, with its `Page:` or `Path:` lines. A
part keeps its `(part i/n)` heading as the first line.

## Dual tracker mode

- **Agent issue.** When work starts (the first planning turn), create it in
  the agent tracker with `issue.create`, titled like the human issue. Its
  body names the human issue as inline code, for example
  `` `acme/widgets#12` `` or `` `PROJ-12` ``, never as a link or a bare
  mention, so no tracker puts a back-link on the human issue. This is the one
  exception to *Clickable links*. Find an existing one by that reference
  before creating another.
- **The human issue never references the agent issue or the agent
  tracker**: no link, key, mention or relation, and not in a PR/MR
  description either (it shows on the human issue).
- **Phase.** The user steers on the human tracker; read the phase there. The
  agent issue mirrors it. Gates that look for marker comments (`## Implementation
  plan`, `## Personal guide`) read the agent issue.
- **Branch and PR/MR** stay tied to the human issue (`issue.create-branch`,
  magic words).

## Voice on the human tracker

Write like a support engineer before AI tools: short, plain replies; a
clarifying question when something is unclear; a brief progress note only
when there is real news; and a closing comment that says what was fixed or
changed and how the problem was solved. Every comment must make sense to a
person and to another agent without the agent tracker. No plans,
checklists, phase logs, long structured dumps, tool or model names, or
workflow vocabulary.

## Guard every nerdway write to the human tracker

Before `issue.create` or `issue.comment` on the human tracker, write the
body to a file and run:

```bash
node "<plugin root>/scripts/tracker-roles.ts" guard [--part human] [--agent-ref <agent issue key or URL>]... body.md
```

`--part human` for the collapsed layout (single mode); in dual mode pass the
agent issue key, its URL and the agent tracker host as `--agent-ref`. Exit 0
→ post. Exit 1 → do not post; rewrite the text per the reasons on stderr and
run the guard again. Writes to the agent tracker are not guarded.
