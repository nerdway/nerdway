# Issue workflow: session summary

Phase file of `nerdway:issue-workflow`, read when the dispatch in
`SKILL.md` enters this phase. The shared core of `SKILL.md` (first step,
platform and adapters, phases, hard gates, dispatch) still applies here;
`${CLAUDE_PLUGIN_ROOT}` is the plugin root resolved there.

## Session summary (mandatory)

After each session (including partial work), post it with `issue.comment`:
on the agent issue in dual tracker mode, in the collapsed layout in
single-tracker mode (`${CLAUDE_PLUGIN_ROOT}/adapters/tracker-roles.md`).

The bundled `session-summary-template.md` has these sections ready. Body **must**
start with `## Session summary` and include:

- what changed (files / areas),
- scope completed vs remaining,
- current status,
- validation / test results,
- the criteria verification table, once implementation is complete,
- open questions / next steps,
- metrics, whenever an island ran this session,
- every referenced issue, PR/MR, repo, commit, branch, file or comment formatted as a clickable Markdown link (`[label](url)`) per `${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md` *Clickable links*,
- **Checkpoint** — the entity-page path that received the `## Checkpoints`
  entry with the verify line, or `pending: queued on the issue`, or the
  explicit skip `skipped: no entity page` or `skipped: wiki off`.

The summary must be enough to resume from the tracker alone. The `metrics` section is
where a run's `PlanContext.stats` and `gaps` become durable — the comment is the
only place they are stored, so a session that ran the plan island and omits them
loses the figure for good.

**Checkpoint on the entity page (same step).** Right after the comment is
posted, record the session as one `## Checkpoints` entry on the project's
nerdbrain entity page, following `nerdbrain-wiki`'s **Prepend, capped** mode
(entry format, cap of 10, `updated:` bump, `log.md` line live there). The
entry goes only to the live wiki and is verified there; with no live wiki
reachable it is queued on the issue as `## Pending checkpoint` (the
`nerdbrain-wiki` *Checkpoints entries go to the live wiki only* steps):

```
- YYYY-MM-DD — <ID> · <phase after the session> · <branch> @ <git rev-parse --short HEAD> — next: <one line, English>
```

The `next` line takes the first source that yields something: the first item
of the summary's own next steps (remaining work on this issue); else an open
issue related to this one through `issue.read-relations` (parent, sibling,
link), run on the issue and then on its parent; else the first other open
issue `issue.list-open` returns, Backlog included (ID and title); else
`none`. It is the same logical wiki write as any other entity-page update
from this session, so bump `updated:` once and add one log line.

This is the same step as the tracker comment, not a follow-up. Posting
`## Session summary` without that write is an **incomplete failed step**:
the session is not finished, and it is not a green light for
`nerd-personal-docs` or `issue-close`. The frozen rule
`session-summary-requires-checkpoint` holds it; `personal-docs` depends on
`wiki-write`, and a failed write or verify on the live wiki kills the run.

Skip only when the project has no entity page, or the wiki is off
(`enabled: false` from `resolve-vault.ts --json`: no write, no queue), and
name that skip in the summary's **Checkpoint** field and in the report
(`skipped: no entity page`, `skipped: wiki off`). A queued entry is named the same way (`pending: queued on the
issue`). Never skip it silently; the Session summary comment is not a
substitute for the entity-page entry. This entry is what
`project-continue` reads back when the user asks "where were we" on this or
another machine, so the branch and hash must be the real values after the
session's last push.
