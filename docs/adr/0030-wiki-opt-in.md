# The wiki is opt-in

*2026-12-18. Amends ADR-0025 and ADR-0028.*

#89. The wiki was documented as optional, but four behaviours assumed every
user had one. The close-out required a `## Personal guide` comment, so a user
with no wiki got the whole guide text posted on the issue as
`## Pending guide`, a merge with `Refs` instead of `Fixes`, and an issue left
In Review for a drain that never came; work that needed no guide still got a
`Not needed:` comment on every issue. The SessionStart hook injected a wiki
block in every session of every repository. That block and `nerdbrain-wiki`
sent the reader to write triggers in the user's own `CLAUDE.md`, which a new
user does not have. And the tier probe wrote into any connected server that
looked like a notes vault, with no question asked.

**The wiki is off until the user turns it on. `resolveVault` returns
`enabled`, and `resolve-vault.ts --json` prints it: env `NERDWAY_WIKI`,
`NERDBRAIN_VAULT` or `NERDWAY_WIKI_CONNECTOR` turns it on; then a recorded
`wiki.enabled` decides (the project file first); then `wiki.path`,
`wiki.connector` or an existing `<config dir>/wiki` turns it on. A bare
machine has it off. With the wiki off nothing about it is injected, asked
for or posted: the hook prints nothing, the tier is `none` with no tool
search, the close-out runs no guide step and writes no Checkpoints entry,
and `issue-close` merges with `Fixes` and reaches Done. A vault connector is
written to only when the user named it (`wiki.connector`, the env variable,
or a yes to one question of the tier probe, saved to `wiki.connector`).**

Only the output of `resolve-vault.ts --json` decides the off state. No
skill concludes it by judgement, and `issue-close` runs the command itself,
so an agent cannot skip the guide gate by claiming the wiki is off.

`nerdway-setup` asks once whether the user wants a wiki and records the
answer as `wiki.enabled`. "No" is a complete setup: the wiki checks report
`ok` and preflight no longer blocks on a missing wiki directory. The write
triggers of the entity page ship with the plugin in
`skills/nerdbrain-wiki/triggers.md`, one per section, with the two safety
rules; no shipped text points at the user's own rule files for them.

## Considered Options

- **A required `wiki.enabled: true`** — rejected: every current wiki user
  would lose the wiki until they set it. The existing default directory,
  `wiki.path` and `wiki.connector` keep turning it on.
- **Remove the `personal-docs` node from the graph when the wiki is off** —
  rejected: the contract has no conditional nodes. A typed outcome,
  `PersonalGuide.outcome: wiki-off`, and the skip `skipped: wiki off` of
  `SessionSummary.checkpoint` are the smaller change.
- **Let the hook decide the tier** — rejected: the tier probe belongs to
  the skills (ADR-0010); the hook only reads `enabled`.
- **Keep writing to a server found by its tools** — rejected: a notes server
  the user connected for their own purposes received guides, an entity page
  and Checkpoints entries without a question. Discovery by capability stays
  a way to find a candidate, not consent to write to it.
- **Save a "no" to the connector question** — not chosen for now: the
  answer is not saved, the tier is `none` for that session, and the question
  returns in the next one.
- **Treat the kill-switch files as "wiki off"** — not chosen: they keep
  silencing the hook only. Their legacy names are out of scope.

## Consequences

- `resolveVault` returns `enabled`, `resolve-vault.ts --json` prints it, and
  the `wiki` config section and `PlatformConfig.wiki` gain the boolean
  `enabled`.
- `project-config.ts set` accepts `wiki.enabled` and `wiki.connector`; both
  are keys `nerdway-setup` owns, next to `wiki.path`. A new `wiki-choice`
  probe backs the first check of the registry; the `wiki-dir` probe reports
  the off state as `ok`.
- The frozen rules `session-summary-requires-checkpoint` and
  `vault-write-live-and-verified` allow the wiki off as a skip, decided by
  the command alone.
- `## Tier` of `adapters/vault/mcp.md` checks `enabled` first, and asks
  before it uses a server the user did not name; where nothing can be asked
  (`auto-issue-mode`, a subagent) such a server gives tier `none`.
- A user who keeps a wiki and works where no nerdway config exists, such as
  a cloud session, now has the wiki off there unless
  `NERDWAY_WIKI_CONNECTOR` is set in that environment or `wiki.connector`
  sits in a repo-located project config. The upgrade notes say so.
- With the wiki on, the guide gate, the Checkpoints entry and the pending
  queue behave as before, including a merge with `Refs` while the wiki is
  on but not reachable in the session.
- Issues left In Review by the old behaviour are not rewritten; with the
  wiki off they are moved to Done by hand.
