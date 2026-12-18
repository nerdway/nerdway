# The vault connector: found by what it offers, and a write target

*2026-12-18.*

*Amended by ADR-0030 (2026-12-18): discovery by capability finds a candidate, but a server found by its tools alone is never written to. The tier probe uses the connector the user named (`wiki.connector` or `NERDWAY_WIKI_CONNECTOR`), or asks once and saves a yes to `wiki.connector`; where nothing can be asked the tier is `none`. With the wiki off the probe gives `none` without a tool search.*

#83 undoes two rules that tied the wiki to one setup. The `mcp` tier probe
accepted only tools carrying one connector's prefix, written into the
adapter, two skills, the SessionStart hint, an agent's tool allowlist and a
test. A connector with any other name, which is every other user's and the
same one under another host, gave tier `none`: no recall, no entity page,
no write. And ADR-0025, which stopped guides being written into a wiki copy
on a remote machine, also barred the `mcp` tier from guides and Checkpoints
entries, although the connector reaches the user's own vault. A cloud
session could then only queue, and no issue reached Done without a
workstation.

**The vault connector is any MCP server whose tools read and write the
user's wiki, under whatever name the user gave it. The tier probe finds it
by the tools it offers; `wiki.connector` (or `NERDWAY_WIKI_CONNECTOR`)
names one only when several fit. No file of the plugin names a server or a
tool prefix. The connector's vault is a live wiki: guides and Checkpoints
entries are written through it and count once the text read back through
the connector passed `verify-vault-file.ts --content`.**

The rest of ADR-0025 stands. A wiki directory on a remote agent machine is
a copy and is never written, a write counts only with its verify line, and
the pending queue remains, now as the last resort when neither a live
directory, a connector nor `workstation.exec` is reachable.

The same pass removed other literals that bound the plugin to one setup:
guides are written in the user's language, with the section names given in
English and translated; the entity page lists guides under
`## Documentation` and a page with an older heading keeps it; the index
recipes take the projects heading from the file; the start-of-work commit
is `Start work on <ID>` and the trace check still accepts the older
subject; `issue-close` follows the repository's own commit convention.

## Considered Options

- **A second hardcoded prefix** — rejected: it fixes one host and repeats
  the defect for every other user.
- **A required config key for the connector name** — rejected: an agent
  sees the tools and can tell a vault connector without being told its
  name; a required key is a setup step that only exists to satisfy the
  plugin.
- **Discovery by capability, with an optional pin** — chosen: no setup in
  the common case, and one key when two servers fit.
- **Keep the `mcp` tier read-only and widen only the probe** — rejected:
  the queue is drained on a workstation, so a user who works in cloud
  sessions never closes an issue.
- **Trust a connector write without a check** — rejected: the reason of
  ADR-0025 for a verify line holds on every transport. The text is read
  back through the connector and checked by the same script.
- **An allowlist of the connector's read tools on `plan-gatherer`** —
  rejected: an allowlist has to name the server. The agent now inherits the
  session's tools minus the file-editing ones, and its prompt forbids
  connector tools that write.

## Consequences

- `resolveVault` and `resolve-vault.ts --json` return `connector`
  (`string` or `null`); the `wiki` config section gains the optional
  `connector` key.
- `verify-vault-file.ts` gains `--content <file> <path>`: the same checks
  and the same `verified …` line, for text read back through a connector,
  on any machine.
- `adapters/vault/mcp.md` describes the probe, a `## Verify` section and
  `## Other connectors` (binding the operations to a connector with other
  tool names); its recipes name bare tool names only.
- The frozen rule `vault-write-live-and-verified` keeps its id; its text
  names the connector as a live wiki. `EntityPageUpdate.tier` allows `mcp`
  for these writes.
- `CONTEXT.md`: `Live wiki` and `Tier` are redefined, `Vault connector` is
  new.
- `scripts/setup-neutral.test.ts` fails when a tracked agent-facing file or
  human document names a concrete MCP server or tool, or one of the removed
  literals.
- ADR-0010 and ADR-0025 are amended by this record.
- Left for their own decisions, listed in #83: the closed host list, the
  legacy `NERDBRAIN_*` names and `~/.claude` paths, the trackers
  `new-project-workflow` supports, model pins, and fixed prompts in one
  language.
