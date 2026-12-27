---
name: nerdbrain-search
description: >-
  Search the nerdbrain wiki: phrase search, outgoing links, backlinks and
  the 1-hop graph of an entity page. Use when another skill's recall step
  needs to find wiki content or follow its links. To write a page, use
  nerdbrain-wiki.
---

# nerdbrain-search: the four recall operations

**Start-up.** Before the first step run
`node <base>/../../scripts/skill-start.ts nerdbrain-search --ask-tool <tool>`
once: `<base>` is this skill's base directory, `<tool>` the first of
`SendToUser`, `clarify`, `AskUserQuestion`, `AskQuestion` you have (none: leave
it out). It prints the platform, tracker roles, host, vault and skill
extensions; apply the `before` ones now, the `after` ones after the last step.
If it fails, go on without extensions.

Four operations against the wiki directory `<WIKI>`. This skill owns what each
one means and how its result is used.

**Operations.** Run what
`node ${CLAUDE_PLUGIN_ROOT}/scripts/adapter-op.ts <operation-id>` prints: the
command of the configured platform, its values filled in. Put `trackers` or
`vcs` before `auth.check`; add `--no-cli` once that adapter's `## CLI` was
printed; `<axis> --section "<heading>"` prints one section. On an error do what
it says, never another platform's command. Without a shell, or when the script
cannot run, follow *By hand* in `${CLAUDE_PLUGIN_ROOT}/adapters/platform.md`.

If `${CLAUDE_PLUGIN_ROOT}` was not substituted, the plugin root is two
directories up from this skill's base directory; when no `adapters/` directory
is there, stop with `nerdway plugin root not found: this skill needs the
nerdway plugin install (README, Install)` and improvise no tracker or VCS
command.

**Tier.** `<WIKI>` and the tier come from the start-up output's `vault:` line;
`## Tier` of `${CLAUDE_PLUGIN_ROOT}/adapters/vault/mcp.md` settles a
`connector` (`wiki.connector`, whatever its name). `none` means no recall.

On tier `mcp` the graph operations (`graph.links`, `graph.backlinks`,
`graph.hop1`) are not supported: skip them and add the annotation
`graph recall unavailable on tier mcp` to the result; `vault.search` and
`page.read-section` still run. A missing operation degrades the result, it
never fails the recall.

To read a page whose path you already know (not a search), use
`page.read-section`; the operations below are for when you don't yet know
which file(s) you need. The vault gatherer inside
`workflows/plan-context-fanout.js` (the contract's `wiki-recall` node) runs
the same operations from the workflow island, through the adapter path the
island's prompt names.

## 1. `vault.search`: phrase in vault

Cheap, capped search before opening any file; cast a narrow net first. Ask
for filenames first, then for snippets, and review them before opening
anything with `page.read-section`.

## 2. `graph.links`: outgoing `[[links]]` from a page

Returns both regular links (`[[slug]]`, `[[slug|alias]]`) and embeds
(`![[slug]]`). Strip the brackets and any `|alias` suffix to get the target
slug. One pass over the whole page covers frontmatter `related:` and body,
since both use the same `[[slug]]` syntax.

## 3. `graph.backlinks`: backlinks to a page

Given a page's `slug`, returns the files that link to it, aliased links
(`[[slug|alias]]`) and embeds (`![[slug]]`) included.

## 4. `graph.hop1`: 1-hop graph for an entity page

Operations 2 and 3 composed: outgoing links (frontmatter `related:` + body)
unioned with backlinks. Dedupe the two result sets before reading anything
further.

## Limits are the caller's job

This skill only supplies *what to search for*. Hard limits on *how much to
read* (max related pages per session, reviewing snippets before a full
read) are owned by the calling skill (e.g. `nerdbrain-wiki`'s Graph recall
section); `vault --section "Limits"` holds only the gotchas of its transport.
