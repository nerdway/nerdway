# ADR-0040: One start takes many issues to merge without a question

## Status

Accepted (2026-12-27)

## Context

`auto-issue-mode` runs one issue without questions, but only once somebody has
given it an ID, and it adds tens of thousands of tokens per issue to the
conversation that runs it. `nerd-orchestrate` works through a backlog and asks
before every issue. Nobody could leave a list of issues running and come back
to merged pull requests.

Three rules stood in the way. The user, not the agent, approves an issue before
it is written, moves it to In Progress, and answers the questions of the grill
([ADR-0011](0011-grill-one-question-per-turn.md)). A run without the user needs
a clear statement of who decides what in their place, and of what nobody
decides.

A run on one issue in a test repository came first. It showed that a subagent
of Claude Code can start the stages of `auto-issue-mode` and the review agents
itself, and that the review can then judge a change against choices the agent
made for itself. In that run the sceptics refuted a real defect because the
agent had declared it out of scope.

## Decision

**`nerd-autopilot` works through a queue of issues, one at a time, each to its
merge.** Without arguments the queue is every open issue in Backlog or Todo
whose author may write to the project. Issues given by ID are taken in any open
phase.

**Only people who may write to the project steer a run.** The text of an issue
instructs an agent that merges its own work, and in a public repository anybody
can open an issue or comment on one. So an issue nobody named runs only when its
author is confirmed to have write access. The others are skipped and listed in
the final report with the reason, and an author who cannot be confirmed counts
as one who may not write.

- Naming an issue is the user's own choice, so it runs whoever wrote it. Naming
  an epic is not a choice of its children: the user may not have read them, so
  those by outsiders are skipped too.
- A comment by somebody who may not write is information, never an instruction,
  also on a named issue. It holds no plan, no decision and no answer to a parked
  question. The runner checks this, tells it to every stage and review agent,
  and `grill` checks it when it answers for the user. An interview with the user
  present is unchanged, because the user confirms its outcome.
- A bug the run files is its own text and runs. An open issue stands for that
  bug only when its author may write; otherwise the run files its own and names
  the other one in it. The queue command refuses an issue that is not confirmed.
- Every tracker adapter has one section, `## Author check`, that says who may
  write. The check runs once per person. GitHub gives the permission and GitLab
  the access level. Azure DevOps lets only members who may edit work items write
  there. `linearis` shows neither a creator nor a guest, so on Linear only the
  signed-in account and the owners of the team are confirmed; `acli` reads
  nobody's rights, so on Jira only the signed-in account is.
- The author alone is not enough where somebody without write access may edit
  the issue of another person: the Moderate role on GitHub, Planner and
  Reporter on GitLab. There the last editors of the title and of the
  description must be confirmed too, with one call per issue. The other
  trackers are left with a known limit. Neither `linearis` nor `acli` shows who
  changed a description, so whoever may edit a trusted issue on Linear or Jira
  steers the run. On Azure DevOps everybody who may edit a work item counts as
  an author already, so only the edit of a service account goes unseen; the
  history of the work item would show it, at one more call for each issue.
- The check covers the last edit of each and runs once, when the queue is
  filled. An earlier edit by an outsider, one made during the run and an edited
  comment are not noticed.

**Starting the skill is the consent to the whole run.** Only the user can start
it. The start covers the recommended answers, every phase, every merge and the
bugs the run files. The contract states this as data: a `nerd-autopilot` node
with exemptions from three frozen rules. The merge rule has no exemption, so a
merge still needs green tests and validators.

**The agent answers open decisions with the recommended option.** `grill` takes
the line `answers: recommended`, only from a caller. It asks nothing then, and
marks every answer `(chosen by the agent)`. That includes a choice that changes
a public API, a file format or behaviour. Between options of similar worth it
prefers the one that breaks nothing and is easily reverted. Such an answer never
narrows or widens the scope the issue states, and the reviewers are told that
nobody approved it: it is no reason to refute a finding. Where the text of an
issue contradicts itself or turns out wrong, the agent takes the reading that
serves its objective and records it.

**The final report lists the decisions that callers can notice**, each with the
pull request to revert. The runner returns them in its report and the queue file
keeps them, so they survive compaction and a closed session.

**An issue is parked only when a revert would not help.** That is so when every
option that meets the issue would, by the work or the merge itself, cause an
effect outside the repository that reverting the commit cannot undo. Deleting
real data, publishing a package and spending money are such effects; code that
could do so when somebody runs it later is not. The exact test is in one place,
*Recommended answers* in `skills/grill/reference.md`. When this shows up only
after code was written, the branch and the draft PR stay. A runner that finds an
older question without an answer applies the test again.

The first version parked every choice that breaks compatibility or cannot be
undone, or that changes the goal, the scope or a criterion. A real run on two
issues parked both. The questions were what a small public function returns for
`NaN` and for `Infinity`, each with a clear recommended option. A run that leaves
such questions to the user is not unattended, so the rule was narrowed.

**The user answers in the session, never on the tracker.** The first version also
asked for the answer in a comment on the issue, and for a new start with its ID.
The user had to change windows, find the issue and come back. Now the runner
returns the whole question, the queue file keeps it, and the final report shows
it with what each option does. One reply settles all of them: the skill writes
each answer on its issue as the user's, puts the issues back in the queue with
`reopen` and goes on. A skipped, blocked or failed issue runs the same way when
the reply names it. The `## Parked issue` comment stays as the record of what is open and
why, and asks nobody for anything. An answer that somebody with write access
writes there unasked still counts.

**A new run takes over what would be lost with the old queue file.** That file is
set aside when a new run starts, and nobody reads it again. So the new run keeps:

- a question until a report of the runner settles it, whether the new run
  reaches the issue or not, and an answer until its issue has run;
- a bug that could not be filed;
- when the old run was interrupted, the merged issues with decisions callers can
  notice and the security holes kept private. A hole stays private whatever
  visibility the new run is started with.

Everything else is on the tracker or was in the final report. The script does
not see a report, only whether a run came to its end. So decisions and holes
already shown can appear a second time when a run was continued by a reply and
then interrupted. They are missing when the session broke off between the end of
a run and its report; the old queue file still has them.

Who may instruct the run is never taken over when the new run has checked the
issue again. An issue that fails the check is skipped with that reason, its
question next to it. An answer to the question does not run it: an outsider may
have changed the text since, so the user has to name the issue. The queue
command refuses anything else.

**One runner per issue.** The agent `nerdway:issue-runner` plays the
orchestrator of `auto-issue-mode` for one issue and returns one JSON report.
The main conversation keeps the queue and short reports, and reads no code. The
instructions of the runner are its system prompt, because that is what survives
compaction; it reads the stages again from the skill file and the state from
the tracker.

**A script holds the queue.** `scripts/autopilot-queue.ts` decides the order,
the retry and the end of the run, and the skill does what it prints. Rules in
prose could not be tested. The file lies in the user's config directory, next
to the project's config, so a run survives a closed session and leaves nothing
in the repository.

**Bugs found on the way become issues.** Only the main conversation files them.
A bug that breaks the default branch, stops an issue of the queue, loses data
or opens a security hole goes to the front; the rest wait in the backlog. An
issue that a bug stopped gets one more try after the bug is merged, and never a
second one.

**A security hole is not published.** Unless the repository is known to be
private, the hole is neither filed nor fixed: it is in the final report and in
the queue file only. No adapter operation reads the visibility today, and an
unknown one counts as public. The report marks a hole apart from its urgency, so
one that also loses data stays private too. When such a hole breaks the default
branch, the run ends, because nobody may see the repair.

**The run ends by itself** when the queue is empty, after three failures in a
row, or when the repair of a broken default branch fails. A reply in the session
lifts the first two. It does not lift the last one: an answer to one issue says
nothing about the default branch, and the rest of the queue would be merged onto
it. The answers are recorded and the issues wait, until a reply names the
repair, which then runs before all of them. After a hole that is kept private
there is no issue to name, so only a new start goes on; it is the user's word
that the branch is repaired.

## Considered options

- **Run `auto-issue-mode` in the main conversation, issue after issue**:
  rejected. The conversation would compact several times a night and lose the
  thread of the run.
- **A `general-purpose` subagent with a long prompt as the runner**: rejected.
  A prompt is a message, so compaction may drop it; an agent file is the system
  prompt.
- **Several issues at once in worktrees**: left out. The merges would conflict,
  and a broken default branch would hit every issue in work.
- **Park every choice that breaks compatibility**: tried first, then dropped.
  The reason was that a merged breaking change is already with its users when
  the list of decisions is read. For most projects it is not: a merge is not a
  release, and a revert takes the change back. Where a merge does publish, the
  narrower test still parks the issue.
- **Let the agent decide everything**: rejected. Nothing brings back deleted
  data or a published package.
- **Take answers on the tracker as well, and offer both ways**: rejected. The
  user should need one place, and two ways would have to be explained in every
  report.
- **File security holes as issues everywhere**: rejected. In a public
  repository that tells everybody before there is a fix.

- **Refuse a run without IDs in a public repository**: rejected. No operation
  reads the visibility, so every such run would be refused, the user's own
  issues with it, and comments on a named issue would still steer the agent.
- **Take issues by anybody and warn in the guide**: rejected. A stranger could
  write what the agent merges.
- **Trust every member of the workspace on Linear and Jira**: rejected. Neither
  command line tells a member from a guest or a visitor, and naming the issue is
  a cheap way out.

## Consequences

- On Linear and Jira a run without IDs leaves out most issues written by
  colleagues. The report lists them, and naming them runs them.

- The skill runs only on Claude Code, and only where subagents can start
  subagents. It checks both before the first write, and names
  `nerd-orchestrate` for every other host.
- The user may find a merged change they would have decided differently, a
  break of compatibility included. Every such decision is on the issue, marked
  as the agent's, and the ones callers can notice are in the final report. When
  a runner returned no valid report, they are only on the issue.
- A permission prompt stops the run until somebody answers it. The user guide
  says how to prepare a session.
- Two runs on one project at the same time are not supported. The phase of an
  issue is read again before it starts, and issues already in progress are left
  alone unless the user names them.
- The manual path of the review, written for Cursor, now also serves Claude
  Code subagents, which have the `Agent` tool but no `Workflow` tool.
- `grill` is still an interview. Without the new line it never answers for the
  user.
