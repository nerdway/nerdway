---
name: nerd-personal-docs
description: >-
  Write or update a human-readable guide for the user in the wiki directory
  (guides/{topic}.md) whenever finished work created or changed something the
  user will use, operate, fix or do by hand - a tool, service, machine, config
  or workflow. Mandatory before an issue is closed: issue-workflow and
  auto-issue-mode run it before issue-close, which refuses to merge without
  it. Based on nerd-documentation-write, reversed: the reader is the user, so
  links to the issues, PRs and commits are REQUIRED. Covers usage, the manual
  steps only the user can do, troubleshooting, where secrets and config
  live, and the history. Writes only to the live wiki (the wiki directory on
  a user workstation, or the user's vault connector) and verifies the write;
  with neither reachable it queues the text on the issue, and its drain mode
  writes the queue later. Use also when the user
  asks ("udokumentuj dla mnie", "napisz przewodnik", "personal docs", "write
  a guide in nerdbrain", "drain pending guides").
---

# nerd-personal-docs: guides for the user in nerdbrain

**Skill extensions.** Before the first step run
`node <base>/../../scripts/skill-extensions.ts load nerd-personal-docs before`, with
`<base>` this skill's base directory, and after the last step the same with
`after`. Follow what it prints; a failed command or a missing script means no
extensions.

Documentation for the user personally, kept in their wiki directory (the
path `resolveVault` returns: a plain folder, or a folder inside an Obsidian
vault; Obsidian is optional). Agents tend to leave knowledge only in issue and PR
descriptions, which the user does not read day to day. A guide is the one
place that says how a thing works, how to use it and what the user must do
by hand. Its style follows `nerdway:nerd-documentation-write`, with the
reversals listed below.

## When it runs

- **Before an issue is closed.** The callers of `nerdway:issue-close` run
  this skill first, on the session model, with the issue ID:
  `nerdway:issue-workflow` in its close-out and `nerdway:auto-issue-mode`
  at the start of its close-out stage. `issue-close` itself only checks the
  result (its Step 0) and stops the close-out when it is missing; with the
  wiki off neither runs it nor checks (`enabled: false`, below). Decide
  whether the work created or changed something the user uses, operates or
  may have to do by hand. If yes, write or update the guide. If no (a
  refactor, a test, a typo), say so in one line, post the not-needed comment
  of [Finishing](#finishing) step 3 and stop: that answer is the step's
  result, not a skip.
- **On request**, when the user asks to document something for themselves.
- **Drain**, as `/nerdway:nerd-personal-docs drain` or when the SessionStart
  line asks for it: see [Drain](#drain).

No guide for work that needs one means the issue is not finished.

## Live wiki and paths

A guide is written only to the **live wiki**: the wiki directory
`resolveVault` returns on a user workstation, or the vault the user's
connector serves (tier `mcp`). A copy of the directory on a remote agent
machine is never written, even a complete one: nothing guarantees it reaches
the user (ADR-0025, ADR-0028).

- Detect the host first (`host.detect` of `${CLAUDE_PLUGIN_ROOT}/adapters/hosts/`),
  then resolve and probe the wiki once:

  ```bash
  node "${CLAUDE_PLUGIN_ROOT}/scripts/resolve-vault.ts" --json --host <host> "$(git rev-parse --show-toplevel)"
  ```

  If `${CLAUDE_PLUGIN_ROOT}` was not substituted, the plugin root is two
  directories up from this skill's base directory; when no `adapters/`
  directory is there, stop with `nerdway plugin root not found: this skill
  needs the nerdway plugin install (README, Install)` and improvise no tracker
  or VCS command. `path` is `<WIKI>`, the wiki directory itself; every path
  below is relative to it.
- `enabled: false`: the wiki is off. Say so in one chat line and stop,
  drain included: nothing is written, queued or posted (no `Not needed:`
  either), and the caller records `wiki-off`.
- Take the first target that is reachable:
  1. `live: true`: write the file here, then verify (below).
  2. The probe of `## Tier` in `${CLAUDE_PLUGIN_ROOT}/adapters/vault/mcp.md`
     gives a connector (named, or confirmed by the user's yes to its one
     question): write the guide through it and verify by reading it back,
     as that adapter's `## Verify` says.
  3. The host adapter's `workstation.exec` has a recipe and a user
     workstation is reachable: run the probe there (it must print
     `live: true`), then the write and the verify, all on that machine.
  4. None of them: queue the guide on the issue (below).

  Never write into a directory whose probe says `live: false`.
- Guides live in `<WIKI>/guides/{topic}.md`, one file per tool, service or
  solution, named with a short kebab-case slug (`home-assistant.md`,
  `pangolin.md`). Search first with `nerdway:nerdbrain-search` and update
  the existing guide instead of creating a near-duplicate.
- The project's entity page (`<WIKI>/entities/projects/{slug}.md`) links to
  its guides in a `## Documentation` section; add the section when it is
  missing. A page that lists its guides under another heading (an older
  `## Dokumentacja`) keeps it. Write the entity page through
  `nerdway:nerdbrain-wiki`.
- On the `file` tier, before editing an existing file, copy it next to
  itself with a `.bak` suffix, and delete the copy once the write is
  verified. After every write, read the file back and check that non-ASCII
  characters survived.

### Verify

Right after a write to the directory, on the same machine (a write through
the connector uses `verify-vault-file.ts --content`, as the `mcp` adapter's
`## Verify` says, and prints the same line):

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/verify-vault-file.ts" <WIKI> guides/{topic}.md --contains <issue URL>
```

Exit 0 prints one line, `verified guides/{topic}.md <bytes> bytes
sha256:<hash> <date>`; that line is the evidence for the
`Verified:` line of [Finishing](#finishing). Any other exit means the guide
does not count: exit 1 (missing, empty, no issue URL) is fixed and verified
once more; exit 3 (not the live wiki) means the next target of the list
above. "Written" without this line is never reported.

### Queue

With no live wiki reachable, post the full guide text on the issue so any
session that reaches the live wiki can write it later. Write the text to a
file, then:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/pending-vault.ts" format-guide --path guides/{topic}.md --mode create --entity <slug> --out <dir> < <guide file>
```

`--mode update` when an existing guide was found (the text is then the whole
updated guide), `--entity none` when the project has no entity page. The
command prints one file per comment (`## Pending guide`, split into numbered
parts above the tracker's comment limit); post each with the tracker
adapter's `issue.comment`, in order. Then post the `Pending:` outcome of
[Finishing](#finishing) step 3. The entity page link and the log line wait
for the drain.

## Links in guides and outputs

Collect the links before writing, and follow *Clickable links* in
`${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md` in the guide and every output
outside the guide (chat reports, tracker comments, drain summaries):

- the issue link (`[<ID>](<url>)`) from the tracker adapter's `issue.url`
  operation (`${CLAUDE_PLUGIN_ROOT}/adapters/trackers/{tracker}.md`);
- the PR or MR link (`[PR #<n>](<url>)` / `[MR !<n>](<url>)`): the tracker
  adapter's `issue.read` shows the PR or MR linked to the issue, and the
  VCS adapter's `## URL` section
  (`${CLAUDE_PLUGIN_ROOT}/adapters/vcs/{vcs}.md`) says how the host forms it;
- repository (`[<owner>/<repo>](<url>)`), commit (`[<shortSha>](<url>)`),
  branch (`[<branch>](<url>)`), tracked file (`[<path>](<url>)`), and
  comment (`[<label>](<url>)`) links whenever a web URL exists;
- host/service URLs (`[<host-or-service>](<url>)`) and vault pages.

The caller passes the platform; when it did not, resolve it the way
`nerdway:issue-close` does.

## Structure of a guide

Write in the user's language, as one person to another: the language of the
guides already in the wiki, else the language the user writes in. The
section names below are English; use their equivalents in the guide's
language, and keep the headings an existing guide already has. Use these
sections in this order and skip only the ones that are truly empty:

1. **What it is and where it runs**: one short paragraph on what it is,
   where it runs (host, VM or container ID, IP, DNS name) and which agent or
   bot owns it.
2. **How to use it**: the everyday tasks, with the real addresses, commands
   and UI paths.
3. **Manual steps**: every step only the user can do, now or one day:
   logins, approvals, UI clicks, physical actions, secrets to rotate,
   decisions waiting on them. Mark each one as one-time, recurring or
   emergency. This section is the reason the skill exists: a manual step
   never lives only in an issue.
4. **When something breaks**: known symptoms and their fixes, plus how to
   roll back.
5. **Where secrets and config live**: password-manager item names, repo
   paths, config files. Never a secret value.
6. **History and links**: the issues, PRs and commits that created or
   changed it, newest first, each a full working link with one line on what
   it changed, e.g. `[DEMO-400](https://linear.app/...)` or
   `[repo#14](https://github.com/...)`.

When updating a guide, rewrite the sections the work changed so they state
the current behaviour, and prepend the new history entries.

## Style rules

Kept from `nerdway:nerd-documentation-write`:

- **Facts, not a repair log.** State the requirement or the current
  behaviour and its consequence; the investigation trail stays in the issue
  the guide links to.
- **Sentences open with a real word**, not an inline-code token.
- **A plain hyphen (-), never an em dash.** No emoji.
- **Bold and italic only for structural weight**, never for emphasis on an
  ordinary word.
- **Headings are noun phrases** ("Adding a socket", not "We add a socket").
- **No loanword jargon in prose** when the guide's language has a plain
  word; identifiers stay as they are.
- **One runnable command per fenced code block**, with its description in a
  sentence above it and no `#` step comments inside. Join commands only when
  splitting them could silently give a wrong result.

Reversed, because the reader is the user inside their own stack:

- **Clickable links for every linkable resource**, in guides and in all
  other skill outputs (chat reports, tracker comments, drain summaries):
  issues, PRs/MRs, repos, commits, branches, tracked files, comments,
  hosts/service URLs and vault pages appear as clickable Markdown links
  (`[label](url)`), inline ("changed in [DEMO-401](...)") and in the history
  section, never as bare IDs or bare IDs beside URLs.
- **Internal names are fine**: bot names, hostnames, VM IDs,
  password-manager item names.

## Finishing

1. Link the guide on the project's entity page under its guides section
   (live wiki only; a queued guide is linked by the drain).
2. Append one line to `<WIKI>/log.md`:
   `## [YYYY-MM-DD] guide | {topic} ({short note})` (live wiki only).
3. Post a comment on the issue with the tracker adapter's `issue.comment`
   operation. Its first line is `## Personal guide`, followed by exactly one
   of these outcomes, printed by
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/pending-vault.ts" format-outcome verified|pending|not-needed ...`:

   ```
   Guide: guides/{topic}.md
   Verified: verified guides/{topic}.md <bytes> bytes sha256:<hash> <date>
   ```

   ```
   Pending: guides/{topic}.md
   ```

   ```
   Not needed: {one-line reason}
   ```

   Post it in the not-needed case too: it is the durable record
   `issue-close` reads. `Guide:` without the `Verified:` line from the verify
   command is not an outcome. The guide's history entry carries the issue ID
   as the link text (`[DEMO-400](...)`) and the full issue URL, which is what
   the verify command checks.
4. Report to the caller using clickable links (`[<ID>](<url>)` per
   *Clickable links* in `${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md`): the
   guide path with the verify line, or "guide pending on [<ID>](<url>): no
   live wiki reachable, queued on the issue", or the one-line reason no
   guide was needed.

## Drain

`/nerdway:nerd-personal-docs drain`, or the SessionStart line "drain
pending guides", writes the queued items to the live wiki: it reads the
active issues and the Done issues of the last 30 days, and `drain since
<YYYY-MM-DD>` reaches further back. Read `drain.md` beside this file and
follow it; it is needed only in drain mode.

## Checklist

- [ ] The guide was written to the live wiki and verified there, or it is
      queued on the issue as `## Pending guide`.
- [ ] Every manual or future step for the user is in the manual steps section.
- [ ] Every linkable resource (issue, PR/MR, repo, commit, branch, file, comment, host/service URL, vault page) is a clickable Markdown link, never a bare ID, including in the history section and the skill's report.
- [ ] The entity page links to the guide (live wiki only).
- [ ] The issue has a `## Personal guide` comment with `Guide:` plus
      `Verified:`, `Pending:`, or `Not needed:`.
- [ ] A line is appended to `<WIKI>/log.md` (live wiki only).

## Related skills

- `nerdway:issue-workflow`, `nerdway:auto-issue-mode` - run this skill
  before their close-out.
- `nerdway:issue-close` - reads the `## Personal guide` comment in its
  Step 0: `Verified:` or `Not needed:` continue, `Pending:` merges with
  `Refs <ID>` and leaves the issue In Review, anything else stops.
- `nerdway:nerd-documentation-write` - the style this skill adapts, for
  readers outside the user's stack.
- `nerdway:nerdbrain-search` - finds an existing guide before a new one is
  written.
- `nerdway:nerdbrain-wiki` - writes the entity page and the log.
