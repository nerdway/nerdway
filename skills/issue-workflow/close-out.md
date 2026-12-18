# Issue workflow: close-out

Phase file of `nerdway:issue-workflow`, read when the dispatch in
`SKILL.md` enters this phase. The shared core of `SKILL.md` (first step,
platform and adapters, phases, hard gates, dispatch) still applies here;
`${CLAUDE_PLUGIN_ROOT}` is the plugin root resolved there.

## Close-out (on user request, or phase `done` set manually)

Only when the user asks to close/merge (or set `done` manually with the PR still
open). `personal-docs` depends on `wiki-write`: a Session summary comment
without the Checkpoints write is not a finished session and not a green light
for this close-out.

1. **Checkpoint must already exist.** The session's `## Checkpoints` entry on
   the entity page, written to the live wiki and verified, or queued on the
   issue (`pending: queued on the issue`), or the explicit skip
   (`skipped: no entity page`, `skipped: wiki off`) named in the Session summary, is a
   precondition. If this
   session posted `## Session summary` without that write, the session-summary
   step failed: stop, write the checkpoint (or name the skip), and only then
   continue. Do not treat the tracker comment as enough.
2. **Guide for the user.** With the wiki off (`enabled: false` from
   `resolve-vault.ts --json`) skip this step: no guide, no comment. Else invoke **`nerdway:nerd-personal-docs`** with the
   issue ID and the resolved platform, here in the main session, so the guide
   is written on the session model and not on `issue-close`'s Haiku. It writes
   or updates the guide in the live wiki and verifies it there, or queues the
   text on the issue when no live wiki is reachable, and records the
   outcome as a `## Personal guide` comment (`Guide:` plus `Verified:`,
   `Pending:`, or `Not needed:`). Report the guide as verified or pending,
   never as "written" alone. If it stops with an error, stop and report; do
   not call `issue-close`.
3. **Close.** Invoke **`nerdway:issue-close`** with the issue ID. Its
   Step 0 reads the guide outcome from step 1 and stops the close-out
   without `Verified:`, `Pending:` or `Not needed:`; with `Pending:` it
   merges with `Refs <ID>` and leaves the issue In Review until the drain;
   its Step 0b stops it while any child of the issue is not `done`; its
   Step 0c stops it while the PR/MR description is still the start draft
   (write the readiness description with step 6b of
   `implementation.md`, then close again). Then it
   mechanically commits any leftover changes, pushes, merges the
   PR/MR (GitHub or GitLab), switches the local checkout to the PR/MR base
   branch, and sets the issue's phase to `done`. It is deliberately
   lightweight (Haiku-friendly).

Before step 3, post the resolution comment on the human issue: what was
fixed or changed and how the problem was solved, in the support-engineer
voice, through the guard (`${CLAUDE_PLUGIN_ROOT}/adapters/tracker-roles.md`).

If the merge fails (e.g. conflicts), it stops and reports — resolve, then
re-run. When it stops on unfinished children, report the children it lists
and stop: never merge the PR/MR, write `done` or close a child by another
route. The children check lives only in `issue-close`, so this close-out and
`auto-issue-mode`'s apply the same rule.
