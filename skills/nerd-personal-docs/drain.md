# Drain

Read only in drain mode of `nerdway:nerd-personal-docs`
(`/nerdway:nerd-personal-docs drain`, or the SessionStart line "drain
pending guides"). `${CLAUDE_PLUGIN_ROOT}`, `<WIKI>` and the write targets
are the ones `SKILL.md` resolves; Verify and Finishing are its sections.

The drain runs wherever the live wiki is reachable. It needs the platform
config and a write target of *Live wiki and paths* in `SKILL.md`; when the
list there ends at its step 4, report "no live wiki here, nothing drained"
and stop.

1. **List the issues.** Run the tracker adapter's `issue.list-active` (Todo,
   In Progress, In Review) and `issue.list-done` with `<SINCE>` 30 days
   before today. `drain since <YYYY-MM-DD>` sets `<SINCE>` to that date, for
   entries queued before the window. A checkpoint is often queued after the
   close-out moved its issue to Done, so the Done list is not optional. In
   dual tracker mode both lists run on the agent tracker, where
   `adapters/tracker-roles.md` puts the queue comments. An issue on both
   lists is read once.
2. **Find the open items.** For each issue, read it with `issue.read`, take
   the comment bodies oldest first as a JSON array of strings (GitHub's
   `issue.read` JSON may be passed as it is) and pipe them to
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/pending-vault.ts" open`. It prints
   the items still waiting: a guide whose newest `## Personal guide` outcome
   is `Pending:`, and every `## Pending checkpoint` that no later verified
   `## Checkpoint` comment answers. Guides are drained on In Review and Done
   issues; checkpoints on every listed issue, because a Checkpoints entry is
   queued after any working session. An item of kind `unreadable` is a queue
   comment the script could not read (`comment`: its position in the input,
   `reason`): write nothing for it, post no answer and never guess the page
   or the path, even when the text looks complete.
3. **A pending guide:** write it to `<WIKI>/<path>` (`create`: a new file,
   or an update of the guide that appeared since; `update`: replace the
   guide with the queued text), link it under the guides section of the
   entity page the item names, append the log line, run Verify, and post the
   `Verified:` outcome of Finishing step 3. When the issue is In Review and
   its PR/MR is already merged (the close-out left it there only for the
   guide), write phase `done` with `issue.set-status`. An issue already
   `done` gets no phase write; any other phase stays as it is.
4. **Pending checkpoints:** take the open checkpoints of all listed issues
   together and write them oldest first, by the date each entry starts with
   (`- YYYY-MM-DD`, ties in comment order), so the newest ends on top. Prepend
   each to `## Checkpoints` of `<WIKI>/<page>` through
   `nerdway:nerdbrain-wiki` (`page.prepend-capped`, cap 10, `updated:`
   bumped), verify with `--contains` the entry's whole first line, on a
   connector too, because similar entries share their beginning, and post on
   its issue the answer printed by
   `pending-vault.ts format-checkpoint-outcome --page <page> --verification <verify line> --entry <entry>`.
   The `Entry:` line names that one entry, so a second entry queued for the
   same page stays open until it is written too. A second drain finds
   nothing open and writes nothing.
5. **Report** the date used as `<SINCE>`, how many issues each list returned,
   then one line per drained item and per item that failed, with its
   reason. An unreadable item counts as failed: give its reason, a link to
   the comment (the issue when `issue.read` gives no comment URL) and the way
   out: add the missing line to the comment, or delete the comment when its
   text is already in the wiki. A failed item stays queued; the queue
   comments stay as history.
