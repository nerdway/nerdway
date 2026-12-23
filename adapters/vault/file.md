# Vault adapter: filesystem

Selected by tier `file`: the resolved wiki directory `<WIKI>` exists on
this machine, so the wiki is plain files, read with `Read` and `rg` and
written with `Edit` and `Write`, identically on desktop and headless server.
`<WIKI>` is any directory: the default `<config dir>/wiki`, a plain folder
named by `wiki.path`, or a folder inside an Obsidian vault. Obsidian is one
optional way to keep the files; nothing here checks for it. How copies reach
other machines is whatever the user runs, and the plugin never relies on it.

## Tier

`file` is the default wherever the wiki directory exists. The tier probe of
the calling skill resolves `<WIKI>` and checks that directory before
anything else, so a connector that happens to be configured on a machine
with the files never wins over them. Tier `none` (no directory and no
connector) selects no adapter: nothing is read and nothing is written.
With `enabled: false` the wiki is off: tier `none`, nothing queued.

Reads work on every machine that has the directory. Writes of a personal
guide or a Checkpoints entry need the **live wiki**: `resolve-vault.ts
--json` prints `live: true` when the directory exists and the session runs
on a user workstation (`NERDWAY_MACHINE=workstation` says so where the probe
cannot tell). A directory on a remote agent machine is a copy, even when it
is complete, and is never written: there the write goes through the vault
connector when one is connected (`adapters/vault/mcp.md`). After a write
here, run
`node "<plugin root>/scripts/verify-vault-file.ts" <WIKI> <path> --contains <issue URL>`
on the same machine; the write counts only when it exits 0, and its printed
line is the evidence on the issue. Only with no live wiki at all (no
connector either, and a host without `workstation.exec`) is the text queued
on the issue as a `## Pending guide` or `## Pending checkpoint` comment
(ADR-0025, ADR-0028).

## Paths

Resolve `<WIKI>` once per session. `<plugin root>` is
`${CLAUDE_PLUGIN_ROOT}`, or two directories up from the skill's base
directory when that variable was not substituted:

```bash
node "<plugin root>/scripts/resolve-vault.ts" "$(git rev-parse --show-toplevel)"
```

Stdout is the absolute path of the wiki directory itself, the one that
holds `guides/`, `entities/`, `index.md` and `log.md`: any directory, for
example the wiki subfolder of an Obsidian vault. Every path below is
relative to it; no skill appends a fixed segment. Older prompts call the
same path `<VAULT>`. `--json` prints
`{path, source, exists, live, machine, reason, connector, enabled}` where `source` is
`env`, `project`, `defaults` or `default`, `machine` is `workstation` or
`remote`, `reason` is `workstation`, `remote` or `missing` and `connector`
is the MCP server the user named for the wiki, or `null`; `enabled` is
whether the user turned the wiki on. Pass `--host <host>`
with the detected host so a chat host counts as remote. The command
does not create the directory. The resolution order is documented on
`resolveVault` in `scripts/lib/nerdway-config.ts`.

Absolute paths under `<WIKI>`:

```
PAGE=<WIKI>/entities/projects/<slug>.md
INDEX=<WIKI>/index.md
LOG=<WIKI>/log.md
```

`<slug>` is the entity page slug the SessionStart hook injects. A related
page is the same path with its own slug.

## Operations

| Operation | Recipe | Notes |
|-----------|--------|-------|
| `page.read` | `Read $PAGE` | the hook pre-loads only the always-in-inject sections |
| `page.read-section` | `node "<plugin root>/scripts/wiki-section.ts" "$PAGE" "<name>"` | prints its line range, then the section; `Read` those lines before an `Edit`. Exit 1: no section, 3: no page. Without a shell, or when it cannot run or names an open fence, `Read $PAGE` from the line that is exactly `## <name>` to the next `## `, skipping closed code fences |
| `page.replace-section` | `Edit $PAGE` | old_string = the section's current content, new_string = the updated content |
| `page.append-section` | `Edit $PAGE` | old_string = the section's last existing line, new_string = that line + the new entry |
| `page.prepend-capped` | recipe 5 below | heading is the line that is exactly `## Checkpoints`; a mention in Gotchas is not |
| `page.create` | `Write $PAGE` | content = the filled entity-page-template.md; the file must not exist yet |
| `page.bump-updated` | `Edit $PAGE` | old_string = the frontmatter `updated:` line, new_string = `updated: YYYY-MM-DD` |
| `vault.search` | recipe 1 below | filenames first, then snippets capped at 40 lines |
| `index.append` | `Edit $INDEX` | old_string = the last line under the heading of `index.md` that lists the project pages (`## Projects` in a new wiki), new_string = that line + the new `- [[<slug>]] — <one-line description>` line |
| `log.append` | `Edit $LOG` | old_string = the last line of the file, new_string = that line + the new `## [YYYY-MM-DD] entity ...` line |
| `graph.links` | recipe 2 below | one pass over the whole file covers frontmatter `related:` and body |
| `graph.backlinks` | recipe 3 below | aliased links and embeds included |
| `graph.hop1` | recipe 4 below | recipes 2 and 3, deduped |

### Recipe 1: `vault.search`

Filenames only, then context snippets capped at 40 lines:

```bash
rg -il "<term>" <WIKI>/

rg -i -n -C2 "<term>" <WIKI>/ | head -n 40
```

### Recipe 2: `graph.links`

```bash
rg -o '!?\[\[[^\]]+\]\]' <page>
```

Matches both regular links (`[[slug]]`, `[[slug|alias]]`) and embeds
(`![[slug]]`); the leading `!` is optional in the pattern.

### Recipe 3: `graph.backlinks`

```bash
SLUG=<slug>
rg -l '!?\[\['"${SLUG}"'(\|[^\]]*)?\]\]' <WIKI>/
```

### Recipe 4: `graph.hop1`

Outgoing links of the page, then its backlinks:

```bash
PAGE=<WIKI>/entities/projects/<slug>.md
SLUG=<slug>

rg -o '!?\[\[[^\]]+\]\]' "$PAGE"

rg -l '!?\[\['"${SLUG}"'(\|[^\]]*)?\]\]' <WIKI>/
```

### Recipe 5: `page.prepend-capped`

The same line-start rule as `## Platform` (read from disk as
`adapters/platform.md` describes; the `mcp` equivalent is the heading path
`<H1>::Checkpoints`):

1. Split `$PAGE` into lines.
2. The heading is the line whose text is exactly `## Checkpoints` after a
   trailing-space trim. It starts with `## `. A substring `## Checkpoints`
   inside Gotchas, Decisions, a bullet or backticks is not the heading.
3. The section is that line through the line before the next line-start
   `## ` (or EOF). `## Active context`, the guides section and `## References`
   sit after that next heading and stay out of the span.
4. `Edit $PAGE` with old_string = that whole span and new_string =
   `## Checkpoints` plus the new entry plus the newest 9 existing bullets
   from the span.

If step 2 finds no such line, the heading is missing: insert `## Checkpoints`
between the line-start `## Decisions` and the line-start `## Active context`
and treat the section as empty.

## Limits

- The leading `!?` of recipes 3 and 4 stays single-quoted rather than inside a
  double-quoted string: bash's default `histexpand` treats a bare `!` in a
  double-quoted string as history expansion and errors out (or, worse,
  silently empties the variable it is assigned to, turning the next `rg` into
  an unfiltered match-everything).
- A `## ` heading is the line that is exactly that text at the start of the
  line. A mention of the heading in body text is not the heading and must
  not be used as an Edit span.
- The caps on how much to read (related pages per session, search results
  before a full read) are the calling skill's, not this adapter's.
