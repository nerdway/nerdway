# Vault adapter: MCP connector

Selected by tier `mcp`: the wiki directory is absent on this machine (a
cloud session, for example) and the vault connector the user named is
connected: an MCP server whose tools read and write the user's wiki. The server is the user's
and carries any name; nothing here depends on it. Every operation is a tool
call, nothing is a file. The recipes give bare tool names such as
`vault_read`; the full name is whatever the host shows for the connector
(`mcp__<server>__vault_read` in Claude Code).

## Tier

The probe is the calling skill's, in this order:

1. Resolve `<WIKI>` once with
   `node "<plugin root>/scripts/resolve-vault.ts" --json "$(git rev-parse --show-toplevel)"`
   (`${CLAUDE_PLUGIN_ROOT}` or two directories up from the skill).
   `enabled: false` (the wiki is off) → tier `none`, with no tool search,
   no question and nothing queued. `exists: true` → tier `file`; this
   adapter is not read.
2. Otherwise look for the connector among the session's tools (`ToolSearch`
   where tools are deferred, else the tool list). When the output's
   `connector` is set (`wiki.connector` or `NERDWAY_WIKI_CONNECTOR`), take
   that server → tier `mcp`. When it is `null`, search for the tools the
   table below names (`vault_read`, `vault_patch`). A server found by its
   tools alone is never written to: ask the user once whether it (or which
   of several) holds the wiki, save a yes with
   `node "<plugin root>/scripts/project-config.ts" set wiki.connector <server> --layer defaults`,
   then tier `mcp`. A no, or a run where nothing can be asked
   (`auto-issue-mode`, a subagent), → tier `none` for the session. None →
   tier `none`: no adapter, no read, no write.

The connector's vault is the user's own, so this tier is a live wiki: it
serves reads and every write, guides and Checkpoints entries included. A
write counts once it is read back and verified (`## Verify`). A session
whose wiki directory exists but is not live (a copy on a remote machine)
reads the files and sends those writes through this adapter.

Load only the tools an operation needs, right before the call; never the
whole connector.

## Paths

Paths inside the connector's vault. `<WIKI>` on this tier is the folder of
that vault holding the wiki content (`index.md` and `entities/`): find it once
with `vault_list {path: ""}`. When they sit at the vault root, drop the
`<WIKI>/` prefix below:

```
PAGE=<WIKI>/entities/projects/<slug>.md
INDEX=<WIKI>/index.md
LOG=<WIKI>/log.md
GUIDE=<WIKI>/guides/<topic>.md
```

A section is addressed by its **heading path**: the text of the page's H1,
`::`, the section's heading text, as in `My project::Decisions`. The root is
the H1 text as `vault_get_document_map` lists it, not the slug, so take it
from the document map and never guess it. `<Index H1>` and `<Projects>`
below are the H1 of `index.md` and its heading that lists the project pages,
both read from the document map of `INDEX`.

## Operations

| Operation | Recipe | Notes |
|-----------|--------|-------|
| `page.read` | `vault_get_document_map {path: PAGE}` | the heading paths, block IDs and frontmatter keys of the page, no content; content comes through `page.read-section`, one section at a time |
| `page.read-section` | `vault_read {path: PAGE, targetType: "heading", target: "<H1>::<Section>"}` | returns the section's markdown alone; `<H1>` from the document map |
| `page.replace-section` | `vault_patch {path: PAGE, targetType: "heading", target: "<H1>::<Section>", operation: "replace", content}` | content without the heading line; the heading stays |
| `page.append-section` | `vault_patch {path: PAGE, targetType: "heading", target: "<H1>::<Section>", operation: "append", content, rejectIfContentPreexists: true}` | the guard makes a retry idempotent |
| `page.prepend-capped` | `page.read-section` of `<H1>::Checkpoints`, then `vault_patch {path: PAGE, targetType: "heading", target: "<H1>::Checkpoints", operation: "replace", content}` with the new entry followed by the newest 9 existing entries | `operation: "prepend"` alone would not enforce the cap of 10 |
| `page.create` | `vault_list {path: "<WIKI>/entities/projects/"}` and stop if `<slug>.md` is listed; then `vault_write {path: PAGE, content}` | `vault_write` overwrites without warning, so the listing is the existence check |
| `page.bump-updated` | `vault_patch {path: PAGE, targetType: "frontmatter", target: "updated", operation: "replace", content: "YYYY-MM-DD"}` | any other frontmatter key (`platform`) is read with `vault_read` and replaced with `vault_patch` the same way, `target: "<key>"` |
| `vault.search` | `search_simple {query: "<term>", contextLength: 100}` | full-text search, `{filename, score, matches}` sorted by score; the caller keeps 5 results at most |
| `index.append` | `vault_patch {path: INDEX, targetType: "heading", target: "<Index H1>::<Projects>", operation: "append", content, rejectIfContentPreexists: true}` | both names from `vault_get_document_map {path: INDEX}` on the first write of a session |
| `log.append` | `vault_append {path: LOG, content}` | end of file |
| `graph.links` | — | not offered on this tier; the caller annotates the result, see `## Limits` |
| `graph.backlinks` | — | as above |
| `graph.hop1` | — | as above |

A guide is one small file: read it with `vault_read {path: GUIDE}` and write
the whole text with `vault_write {path: GUIDE, content}`.

## Verify

After a guide or Checkpoints write, read the text back through the
connector (`vault_read {path: GUIDE}`, or `page.read-section` of the changed
section), save exactly what came back to a temporary file and run:

```bash
node "<plugin root>/scripts/verify-vault-file.ts" --content <temp file> <path relative to WIKI> --contains "<issue URL or the entry's first 60 characters>"
```

Exit 0 prints the `verified …` line that is the evidence on the issue. Any
other exit means the write does not count: repeat it, or queue the text.

## Other connectors

The tool names above are those of MCP servers built on the Obsidian Local
REST API. A connector with other names serves the same operations: bind
each one to the tool that does the same job by its description (read a
file or one heading of it, patch under a heading, write a file, list a
folder, search). Without a heading-level tool, read the file, change the
section and write the file back.

## Limits

- Prefer section reads. An untargeted `vault_read` of an entity page
  returns the whole content plus links and backlinks, which can cost tens
  of thousands of tokens; `page.read` is the document map and content comes
  section by section. Guides are the exception.
- The heading path root is the H1 text, not the slug; a patch with a wrong
  root fails instead of creating the section, which is the safe direction.
- The graph operations are `—` in this version, so a recall on this tier
  skips them and reports `graph recall unavailable on tier mcp` in its result
  rather than failing.
- Tools that move or delete files, open them in an editor or run editor
  commands are bound to no operation: do not call them.
- The connector's address and credentials live in the host's connector
  settings alone; nothing in this repository carries them.
