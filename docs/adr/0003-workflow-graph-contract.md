# Portable topology contract plus Workflow scripts as the Claude Code runtime

*Amended by DEMO-300: skills renamed (linear-issue-writer → issue-writer, linear-issue-workflow → issue-workflow, linear-issue-close → issue-close), frozen rule no-linear-write-before-approval → no-tracker-write-before-approval, gate mechanism linear-status → tracker-status; names below are the ones in force when written.*

*Amended by ADR-0005 (DEMO-301): the contract gains `exemptions` on a frozen rule (rule 23 — a validated exception naming a node, its scope and reason) and a top-level `adapters` block declaring each platform axis's required sections and operation IDs (rule 24); `platform-determine` replaces `issue-write` as the axis entry.*

*Amended by DEMO-331: the contract describes island topology, not the orchestrating host. An island is realisable as a Workflow script — Claude Code, the `script` binding and the drift check — or as Task + subagent orchestration over the same agents with `node scripts/island-reduce.ts` as the deterministic reducer — Cursor — emitting the same typed payloads. Runtime mentions below that read Claude-Code-only are scoped to the Workflow realisation; `workflows/*.js` stays that realisation, held verbatim by the drift check.*

*Amended by [#42](https://github.com/nerdway/nerdway/issues/42): the registry gains four optional fields for reuse at plan time. `ImplementationPlan.reuse` names the existing code a change uses (`existing` rows of symbol, path and use, or a `none` reason) and renders as the `### Reuse` section of the plan template; `PlanContext.reuseCandidates` carries the exported symbols `scripts/reuse-candidates.ts` lists for the directories the change touches, capped at 2,000 characters; `ReviewRequest.reuse` passes the plan's Reuse section to the review; `ReviewFinding.kind` is `defect` (the default when absent) or `duplicates-existing`, which the reducers hold at severity `minor` and the sceptics vote on like any finding. Every field is optional, so earlier payloads stay valid, and Reuse only warns when it is missing until the evals show it does not lower the score. The inline copies in `workflows/*.js` change with the registry under rules 17 and 18.*

The issue lifecycle axis (`linear-issue-writer` → `linear-issue-workflow` →
`linear-issue-close` → `nerdbrain-wiki`/`nerdbrain-search`) was described only in
prose spread across `SKILL.md` files, so its edges carried status ("hands off
to") instead of data, and none of its rules were enforceable. We adopt a
**hybrid**: `workflow-graph.json` in the repo root is the single source of truth
for the topology — nodes, typed edges, gates, failure policies, budgets — and
`scripts/validate-workflow-graph.ts` enforces it offline; the Claude Code
`Workflow` scripts under `workflows/` are one *runtime* rendering of the
graphable islands of that contract, not the contract itself. Agents without the
`Workflow` tool read the same topology as prose and degrade to the existing
sequence.

## Considered Options

- **Workflow scripts only** — rejected: the topology would exist only as Claude
  Code JavaScript, breaking the Agent Skills portability the README promises,
  and nothing outside Claude Code could read or check it.
- **Prose only** (the status quo) — rejected: this is the anti-pattern the work
  targets. A rule without enforcement is not a rule; the manifest version
  lockstep broke exactly this way (commit `1269084`).

## Consequences

- **The main trade-off: the contract is unreadable at runtime, so schemas are
  duplicated.** A workflow script has no filesystem or shell access, and a
  script containing `import()` fails *before the run starts*. The script
  therefore cannot read `workflow-graph.json` or import edge schemas — every
  schema a workflow enforces must be inlined into the script as a JSON Schema
  literal, passed to `agent({schema})` or used as the island's own exit check.
  Consistency between the contract and
  those inline copies is bought with a **drift check in the validator**, not
  with a shared definition: `scripts/validate-workflow-graph.ts` greps each
  `workflows/*.js` for schema literals and rejects any name absent from the
  contract's registry. The check can only read the scripts as text, so it keys
  off a naming convention — **a workflow script must declare its schemas as
  `const SCHEMA_<Name> = {...}`, where `<Name>` is the contract's schema id**.
  A script that names them anything else is invisible to the check and passes
  vacuously. Since DEMO-247 the check also runs in the other direction: a
  workflow node whose island is built carries a `script` binding, every schema
  in that node's `out` must be inlined in the bound script (rule 17), and each
  inline literal must be strict JSON deep-equal to the registry body
  (rule 18) — so drift by omission and drift by divergence both fail loudly.
  This duplication is deliberate, and the drift check is an
  acceptance criterion rather than a nice-to-have, because it is the only
  defence against the two drifting apart.
- The contract describes the **whole axis**, including nodes that will never
  become a workflow. Each node declares `runtime`: `conversational` (needs
  mid-run human interaction, stays in the main agent), `workflow` (a graphable
  island), or `chain` (sequential and irreversible on purpose). The runtime
  allows no mid-run user input, so decision gates cannot live inside a workflow
  — the validator enforces that as a data rule.
- **A node belongs to exactly one skill**, which is what splits work that runs
  concurrently across several nodes: the vault recall (`nerdbrain-search`) and
  the in-repo plan fan-out (`linear-issue-workflow`) are siblings sharing an
  upstream, not one node, even though one island runs both. Concurrency is
  expressed by two nodes depending on the same predecessor, never by nesting —
  so a shared upstream is the only thing that means "these may run at once",
  and a `dependsOn` edge always means a real data dependency.
- `workflows/*.js` is plain JavaScript, the only untyped place in a repo that
  otherwise runs on Node 24 native type stripping. `Date.now()`,
  `Math.random()` and argument-less `new Date()` throw inside a script (they
  would break resume), so timestamps arrive through `args` or are stamped after
  the run returns.
- The contract file sits in the repo root next to `cli-dependencies.json`, and
  the validator follows `scripts/validate-cli-dependencies.ts` 1:1 (pure
  `validateContract()` in `scripts/types/`, thin runner, `node --test`). There
  is no CI: the validator runs locally, exactly like the existing one.
