---
name: nerdbrain-wiki
description: >-
  How to create or update a project's entity page in the nerdbrain wiki:
  section edits, checkpoint format, page template, index.md and log.md
  lines. Use before any such write, for example when a write trigger fired
  or a checkpoint is due. Only to look something up, use nerdbrain-search.
---

# nerdbrain-wiki: writing entity pages

**Skill extensions.** Before the first step run
`node <base>/../../scripts/skill-extensions.ts load nerdbrain-wiki before`, with
`<base>` this skill's base directory, and after the last step the same with
`after`. Follow what it prints; a failed command or a missing script means no
extensions.

This skill is the **HOW**. [`triggers.md`](triggers.md) next to it says
**WHEN** to write and holds the safety rules (wiki root, never git against
the wiki). Pages are plain Markdown with `[[slug]]` links.

Entity pages live at `<WIKI>/entities/projects/<slug>.md` and are **English-only**
(tokenization efficiency). Index and log entries follow the language the
wiki is already written in.

## Section update modes
- **Edit (rewrite):** Purpose, Stack, Commands, Conventions, References.
- **Append (chronological):** Gotchas, Decisions.
- **Prepend, capped (newest first, at most 10 entries):** Checkpoints — see
  [Checkpoints](#checkpoints) for the entry format and the cap.
- **Edit + flag staleness:** Active context (flag when updated > 14 days ago).

Always bump frontmatter `updated: YYYY-MM-DD` on every write.

## Inject budget: always vs lazy sections

The SessionStart hook (`hooks/session-start.ts`) does NOT inject the whole
entity page. It injects a fixed whitelist and drops the rest:

- **Always in inject:** frontmatter + H1, Purpose, Stack, Commands,
  Conventions, Active context.
- **Lazy (not injected):** Gotchas, Decisions, Checkpoints, References, and
  every section outside the whitelist (custom sections like Skills).
  Append-only sections grow without bound, so they can never live in the
  inject; Checkpoints is capped but stays lazy so the whitelist never grows.

When sections are dropped, the inject ends with a marker listing them and the
full page path, e.g.
`[omitted: Gotchas, Decisions — read <path> before debugging or when a
decision's rationale matters]`. The whole inject also has a hard byte budget
(default 8192, env `NERDBRAIN_INJECT_BUDGET`); overflow is cut with
`[truncated — read full page: <path>]`.

**Reading lazy sections:** `page.read-section` the page the marker names. Any
skill that relies on a lazy section — Decisions when planning, Gotchas
before debugging, Checkpoints when resuming a project — must read the page
itself; the inject alone is not enough.

## Graph recall (on-demand)

Beyond the current entity page, the vault is a graph: `related:` links to
other entity pages, and any page may already document a problem you're about
to solve again. Follow the graph **on demand**, not speculatively.

**When to reach into the graph:**
1. The task **explicitly** touches another project/concept already present
   in the graph — listed in the current page's `related:`, or named directly
   by the user or the issue.
2. You're debugging or planning something that might have a precedent
   elsewhere — a non-trivial bug or a recurring gotcha. Search on the
   problem's specific keywords, not the whole task description.

Do not read related pages or run vault searches outside these two triggers.

**`related:`/`[[link]]` follow:** an entity page's `related:` frontmatter
holds `"[[slug]]"` entries; `slug` → path
`<WIKI>/entities/projects/<slug>.md` (same convention as the rest of this
skill). The path is already known, so `page.read-section` it directly, only
the section(s) relevant to the task — same always/lazy contract as the
current page, not the whole file.

**Vault search:** when you don't yet know which file(s) you need, use the
`nerdbrain-search` skill's operations — `vault.search`, `graph.links`,
`graph.backlinks`, `graph.hop1` — cast a narrow net first, review
filenames/snippets, then `page.read-section` only what looked relevant.

**Hard limits (textual, not code-enforced — treat as a hard gate, not a
suggestion):**
- Max **3** related pages read in full per session (the page already
  injected by SessionStart doesn't count against this).
- From each related page, take only the sections relevant to the task.
- Cap search results at **5** and review the list/snippets before reading
  any file in full.

**Debugging flows:** a debugging session should consult this same pattern
before reaching for a vault search.

## Commands

Every vault access is an operation of the `vault` adapter axis; the skill
names the operation, the adapter for the current tier holds the recipe:

```
${CLAUDE_PLUGIN_ROOT}/adapters/vault/<tier>.md
```

If `${CLAUDE_PLUGIN_ROOT}` was not substituted, the plugin root is two
directories up from this skill's base directory; when no `adapters/` directory
is there, stop with `nerdway plugin root not found: this skill needs the
nerdway plugin install (README, Install)` and improvise no tracker or VCS
command.

**Wiki root.** Resolve `<WIKI>`, the wiki directory itself, once:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/resolve-vault.ts" "$(git rev-parse --show-toplevel)"
```

**Tier probe** (the steps are `## Tier` of `adapters/vault/mcp.md`): the
wiki off (`enabled: false`) → `none`. The directory `<WIKI>` exists →
`file`. Otherwise the connector `wiki.connector` names → `mcp`; a server
found only by its tools, under whatever name, is asked about first. None →
`none`. Connector tools are loaded one operation at a time, as the adapter
says.

| Step | Operation |
|------|-----------|
| read the page, or a lazy section before editing it | `page.read`, `page.read-section` |
| Edit (rewrite) a section | `page.replace-section` |
| Append (chronological) | `page.append-section` |
| Prepend, capped (Checkpoints) | `page.prepend-capped` |
| create a new page | `page.create`, then `index.append` and `log.append` |
| every write | `page.bump-updated` |

**If the probe gives `tier=none`**: wiki is unreachable this session. Do not attempt writes. Mention briefly if the
user asks something the wiki would have answered.

**Checkpoints entries go to the live wiki only** (frozen rule
`vault-write-live-and-verified`, ADR-0025, ADR-0028): the wiki directory on
a user workstation, or the vault connector. When this skill is the
`wiki-write` node after a Session summary, probe first:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/resolve-vault.ts" --json --host <host> "$(git rev-parse --show-toplevel)"
```

0. `enabled: false` (the wiki is off) → no write and no queue; the
   Checkpoint field says `skipped: wiki off`.
1. `live: true` → `page.prepend-capped` on the `file` tier, then verify on
   the same machine with the entry's first 60 characters:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/verify-vault-file.ts" <WIKI> entities/projects/<slug>.md --contains "<first 60 characters of the entry>"
   ```

   The Session summary's Checkpoint field names the page and the printed
   `verified …` line.
2. `live: false` and a vault connector is connected → `page.prepend-capped`
   on the `mcp` tier, then the adapter's `## Verify` (read the section back,
   `verify-vault-file.ts --content`), with the same Checkpoint field.
3. Neither → run the probe, the write and the verify on a workstation
   through the host adapter's `workstation.exec` when it has a recipe and a
   workstation is reachable. Never write into a wiki copy on a remote
   machine.
4. Nothing reachable → queue the entry on the issue with
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/pending-vault.ts" format-checkpoint --page entities/projects/<slug>.md --entry "<entry>" --out <dir>`
   and the tracker adapter's `issue.comment`; the Checkpoint field says
   `pending: queued on the issue`. `nerdway:nerd-personal-docs drain`
   writes it later.

   Print an operation by its ID with
   `node ${CLAUDE_PLUGIN_ROOT}/scripts/adapter-op.ts <trackers|vcs> <name> <operation-id>`
   and run what it shows (`--no-cli` once that adapter's `## CLI` was printed;
   `--section "<heading>"` for one section). Without a shell, or when the
   resolver cannot run, read the adapter file.

A failed write or verify on the live wiki with an entity page is a failed
step, not a skip (`killsRun`). The only allowed skips, named out loud, are
a project with no entity page (`skipped: no entity page`) and the wiki off
(`skipped: wiki off`); a queued entry is named too, never silent.

## Checkpoints

`## Checkpoints` is the project's structured "where are we" history: one
bullet per working session, newest first, written by `issue-workflow`'s
session-summary step, by `auto-issue-mode`'s Nerdbrain stage after the merge,
and by `project-continue` (which also reads it). It sits
between `## Decisions` and `## Active context`. `## Active context` stays the
free-form narrative; a checkpoint is the one-line pointer that survives a
machine switch.

**Entry format — one line, one bullet, English:**

```
- YYYY-MM-DD — <ISSUE-ID> · <phase> · <branch> @ <7-char HEAD> — next: <one line>
```

| Field | Value |
|-------|-------|
| date | day the entry was written |
| issue ID | the issue the session worked on (one entry = one issue) |
| phase | the issue's canonical phase at the time of writing (`in-progress`, `in-review`, …), read through the status strategy; older entries hold the tracker's state name (`In Progress`), which `project-continue` maps back |
| branch | the git branch the session worked on; after a merge (`auto-issue-mode`), the base branch |
| HEAD | `git rev-parse --short HEAD` after the last commit of the session; after a merge, the merge commit on the base branch |
| next | the first item of the session summary's next steps, trimmed to one line; `auto-issue-mode` takes the run's first follow-up, else the next active issue |

The branch and hash are what make drift detectable later: `project-continue`
checks that the hash is still an ancestor of the branch tip and that the
issue's phase still matches. The date is a git-independent "how old is this" hint;
never rely on it alone, since a synced copy of the wiki can arrive late.

**Write mode — Prepend, capped:** insert the new entry directly under the
heading, before the existing ones, and drop entries beyond the newest **10**.
The cap is what keeps the section from growing like `## Active context`; a
project's older history is already in Linear's session-summary comments.

The heading is the line that is exactly `## Checkpoints` at the start of a
line. A mention of that string inside Gotchas, Decisions or any other body
is not the heading and must not be used as the Edit or replace span — that
substring match has truncated `## Active context` and the sections after it.
The section ends at the next line-start `## ` (or EOF). On `file` the
adapter's `page.prepend-capped` recipe is that span; on `mcp` the heading
path is `<H1>::Checkpoints`.

**If the heading is missing** on an older page (no line that is exactly
`## Checkpoints`), add it between the line-start `## Decisions` and the
line-start `## Active context` and treat the section as empty.

## Index and log maintenance

**New entity page created:**
1. `index.append` under the heading of `<WIKI>/index.md` that lists the
   project pages (`## Projects` in a new wiki):
   `- [[<slug>]] — <one-line description>` (description in the wiki's language)
2. `log.append` to `<WIKI>/log.md`:
   `## [YYYY-MM-DD] entity | <slug> (new project page)`

Write page + index + log together as one logical wiki write.

**Entity page updated:**
`log.append` only:
`## [YYYY-MM-DD] entity | <slug> (<short note>)`

Write page + log together as one logical wiki write.

## Creating a new page

Use the template in [`entity-page-template.md`](entity-page-template.md). Fill
what you know with confidence; leave sections empty rather than guessing.
Initialize `local-paths` with the current `host:$PWD` pair. Set `slug:` and
`remote:` from the hook-injected values.

**`platform:` is REQUIRED.** It holds the project's platform config — the
same YAML object as the user-owned nerdway store
(`tracker`, `vcs`, and the identifier block of each platform in use; schema
`PlatformConfig` in `workflow-graph.json`). Establish it before writing the
page — never save a page with empty or placeholder values:
- If the user nerdway config has the object, copy it. Read it from
  disk as `adapters/platform.md` at the plugin root describes, never from
  context.
- If unknown, invoke `nerdway:determine-platform`; it reads the repo, infers
  or asks, and returns the object to copy. For a Linear tracker both
  `linear.team` (key) and `linear.project` (**UUID**, not the name — stable
  across renames) must be filled.
- If the project has no tracker, set `tracker: none` (explicit "checked, none
  exists" — not an omission).

**Legacy `linear:` alias.** Older pages carry `linear: {team, project}` (or
`linear: none`) instead of `platform:`. Read it as `tracker: linear` with
those identifiers (`linear: none` = no tracker recorded) and the VCS inferred
from `remote:`; such pages keep working without edits. Never write `linear:`
on a new page; `determine-platform` replaces it with `platform:` when it
mirrors the config.

Then run the index + log maintenance steps above.

## Advisory boundary cases
- Two repos map to the same slug → use `.nerdbrain-slug` in one to differentiate.
- Active context > 14 days old → treat as possibly stale; verify with the user
  before relying on it, and re-flag staleness on edit.
