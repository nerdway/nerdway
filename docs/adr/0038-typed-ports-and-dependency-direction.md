# ADR-0038: Every adapter operation is a typed port, and dependencies point at the core

## Status

Accepted (2026-12-25)

## Context

[ADR-0005](0005-platform-adapters-as-reference-files.md) made the adapter
contract data: the `adapters` block of `workflow-graph.json` lists the
operation IDs of each axis, and a validator rejects an adapter that misses
one. The list held only names. What `issue.comment` needs, what it gives
back and whether it changes anything stood in each adapter's own words, so
nothing could hold a new adapter to it. Nothing said either which operations
an adapter may leave out: a `—` row passed for any of them.

Three more things differ between agent hosts and had no operation: asking the
user (`grill` and the host files each keep a list of ask tools), running
subagents (branches in `planning.md` and `review.md`), and choosing who
implements a plan (`decideDispatch`).

No ADR recorded which way dependencies point. One already pointed the wrong
way: `scripts/lib/tracker-write.ts` imported `shellSegments` from
`hooks/require-issue.ts`.

## Decision

**A port is one operation of the `adapters` block with its signature.** The
signature says what the operation does and leaves out how:

| Field | Meaning |
|---|---|
| `id` | the operation ID a skill names |
| `summary` | what it does, in one sentence |
| `inputs` | what the caller passes, by name; `{}` when nothing |
| `output` | what comes back; `null` when nothing |
| `effect` | `read` changes nothing outside the session; `write` may change the tracker, the code host, git, the wiki or the machine. An operation that can do either is `write` |
| `optional` | whether an adapter may mark it `—` |

An input or output has a JSON Schema `type`, or a `schema` naming an entry of
the contract's schema registry, and a `description`. An input may be
`optional`. Values from the platform config (repository, project, status map,
merge method) and the current checkout are not inputs: the adapter reads them
itself, as before.

**An adapter is one Markdown file that implements every port of its axis for
one platform, vault transport or agent host.** A `—` row is legal only for an
optional operation, and an empty command cell is never legal.
`scripts/validate-workflow-graph.ts` checks both the signatures (rule 28) and
the rows (rule 29).

**Three host operations join the contract:** `user.ask`, `subagents.run` and
`executor.choose`. Their rows record what the skills do today. A test holds
the ask tools listed in `grill` equal to the `user.ask` rows. Two hosts stand
on one side only: Codex has no host adapter, and `grill` does not name Grok
Bot's `SendToUser`.

**Dependencies point at the core.** The core is the skills, the contract and
the code under `scripts/lib/` and `scripts/types/`. It names ports. Adapters
implement them, and hooks and command-line scripts call the core. Nothing
under `scripts/lib/` or `scripts/types/` imports from `hooks/`, tests
included; `scripts/import-direction.test.ts` checks static and dynamic
imports.

## Relation to earlier decisions

- [ADR-0005](0005-platform-adapters-as-reference-files.md) is extended, not
  replaced. Adapters stay Markdown that an agent reads, and no script runs an
  adapter's command.
- [ADR-0012](0012-host-adapters-for-post-plan.md) left asking the user outside
  the hosts axis and said a later issue may widen it. This is that widening.
- [ADR-0013](0013-orchestrate-host-parallel-without-new-op.md) stands.
  `subagents.run` says whether and how a host runs subagents; how many
  `auto-issue-mode` runs may go in parallel stays in
  `scripts/lib/orchestrate-dispatch.ts`.

## Considered options

- **A full JSON Schema for every input and output**: rejected. It adds much
  more text for 61 operations, and nothing reads it yet. A value that needs a
  shape names a registry schema.
- **Signatures inside the adapter files**: rejected. The same text would be
  repeated in every adapter of an axis, and skills would read it in every
  session.
- **`operations` as an object keyed by ID**: rejected. A repeated key is
  silently dropped when JSON is parsed, so the duplicate check would be lost.
- **`workstation.exec` as a required operation**: rejected. Every host already
  gives `—` for some of its sessions, inside the recipe.

## Consequences

- A new adapter can be checked against the contract before anyone runs it. The
  validator checks that a signature is complete, not that it describes the
  command correctly; that takes reading it against each adapter's row.
- Adding an operation now means writing its signature and a row in every
  adapter of the axis.
- Signatures cost a session nothing: `scripts/adapter-op.ts` prints none of
  their text, and a test holds that. The three new rows do reach the host
  files.
- Skills do not call the three host operations yet, and `decideDispatch` still
  compares against `github`. Both are separate changes.
