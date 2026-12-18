# Issue workflow: planning phase

Phase file of `nerdway:issue-workflow`, read when the dispatch in
`SKILL.md` enters this phase. The shared core of `SKILL.md` (first step,
platform and adapters, phases, hard gates, dispatch) still applies here;
`${CLAUDE_PLUGIN_ROOT}` is the plugin root resolved there.

## Planning phase (`backlog` / `todo`, or `in-progress` with no plan)

### Context fan-out (workflow island, when available)

When the `Workflow` tool is available, gather the planning context through the
island instead of reading sequentially: run `workflows/plan-context-fanout.js`
(as `/plan-context-fanout` / `/nerdway:plan-context-fanout`, or directly via
`Workflow({name: "nerdway:plan-context-fanout", args: {issueId: "<ID>", spec: <IssueSpec>, platform: <platform>, pluginRoot: "<plugin root>"}})`
— pass `args` as a real JSON object, never as a JSON-encoded string). One
script realises both contract nodes (`wiki-recall` + `plan-context-fanout`):
five gatherers run concurrently, a deterministic reducer (plain code, not an
agent) dedupes, drops empties and trims to the `nerdbrain-wiki` limits (≤ 3
related pages, ≤ 5 search results), and the island returns typed
`PlanContext` + `ProjectContext` plus a `gaps` list.

When `Workflow` is absent but `Task` is available (Cursor), run the island
manually — the script is the single source of its prompts and shapes:

1. Read `workflows/plan-context-fanout.js` and take the five gatherer prompts
   verbatim from it (issue header, adapter instructions and shapes included —
   do not paraphrase them into this skill), with `pluginRoot` set to the
   plugin root.
2. Spawn five `Task` calls concurrently with `subagent_type: plan-gatherer`,
   one per gatherer, in the script's fixed order: repo-layout, conventions,
   prior-plans, tracker-relations, vault. The subagent's final message must be
   strict JSON matching the script's per-gatherer shape.
3. Parse each return. On a parse failure re-ask once; still unparsable → treat
   that gatherer as failed (`null`). A dead gatherer takes the same `null` —
   never a silent skip.
4. Assemble the five outputs into one JSON object
   (`{repoFacts, conventions, priorPlans, trackerRelations, vault}`) and pipe
   it through `node scripts/island-reduce.ts plan`. A non-zero exit becomes a
   `gaps` entry, not a guess.
5. Use the runner's typed `PlanContext` + `ProjectContext` + `gaps` exactly as
   the island's return above.

Never reduce these outputs in chat — the reducer is code, so the same
gatherer output always reduces to the same context and the same stats.

| Source | What it contributes | Schema field |
|---|---|---|
| Repo code (layout, `README.md`, `CONTRIBUTING.md` at the root or in `docs/`, `CLAUDE.md`) | directories/files the change touches; test, build and validator commands | `PlanContext.repoLayout`, `.commands` |
| The repo's rule files (`CONTRIBUTING.md`, `AGENTS.md`, `CLAUDE.md`), glossary, ADRs + commit style | hard in-repo rules the plan must not break | `PlanContext.conventions` |
| Prior plans (`docs/plans/`) and merged PRs | precedents: how similar changes were cut and committed | `PlanContext.priorArt` |
| Related tracker issues (parent, siblings, links) | parent AC, cross-issue agreements and dependencies | `PlanContext.priorArt` |
| Entity page + 1-hop graph (`nerdbrain-search` recipes) | project decisions, active context, related pages | `ProjectContext.slug`, `.decisions`, `.activeContext`, `.relatedPages` |

When the island ran, its `ProjectContext` covers steps 0 and 0b below — skip
them and draft from the returned context, reading sequentially only what the
`gaps` list flags as missing. A failed vault gatherer never kills the run:
`ProjectContext` comes back absent and flagged.

**Degradation — two explicit paths, both land on the sequential steps 0/0b/1:**

- **(a) Agent without the `Workflow` and `Task` tools** (Agent Skills
  portability): the topology is readable as prose here and in
  `workflow-graph.json`; gather the same sources sequentially. The degraded
  run is flagged in the session summary's metrics (no island stats), never
  silent.
- **(b) Claude Code with dynamic workflows unavailable or off**: workflows
  need v2.1.154+ and a paid plan (on Pro additionally enabling them in
  `/config`), and they can be disabled via `disableWorkflows` in settings, the
  *Dynamic workflows* toggle in `/config`,
  `CLAUDE_CODE_DISABLE_WORKFLOWS=1`, or an organisation's managed settings.

**UX cost, so it does not surprise anyone:** in the default permission mode
every workflow run prompts for consent — the plan phase running on every issue
means a prompt on every issue. Silence it with "don't ask again" (per workflow,
per project).

### 0. Read `## Decisions` from the entity page

If the SessionStart inject for this project contains an `[omitted: ...
Decisions ...]` marker, `Read` the full entity page at the path given in that
marker and extract `## Decisions` (per `nerdbrain-wiki`'s lazy-section
contract). Cursor `sessionStart` is fire-and-forget — the inject may arrive
after the first turn. If no inject is present, infer `<slug>` from the repo
and resolve `<WIKI>` once with
`node "${CLAUDE_PLUGIN_ROOT}/scripts/resolve-vault.ts" "$(git rev-parse --show-toplevel)"`,
then `Read` `<WIKI>/entities/projects/<slug>.md` when
that file exists; on tier `mcp` (no directory, a vault connector connected)
read `<H1>::Decisions` with `page.read-section` of
`${CLAUDE_PLUGIN_ROOT}/adapters/vault/mcp.md`. Skip this step silently — no error — if the vault is
unreachable (`tier=none`), the page is a stub, or the section is missing/empty.

Treat any decisions found as constraints while drafting the plan: the
Technical Approach must not contradict one without flagging it.

### 0b. Graph recall (optional)

If the issue **explicitly** touches another project/concept already present
in the graph (in the current entity page's `related:`, or named directly by
the user or the issue), follow `nerdbrain-wiki`'s **Graph recall (on-demand)**
patterns before drafting the Technical Approach — same triggers and limits,
not duplicated here. Skip silently otherwise; don't read the graph
speculatively.

### 0c. Refine the spec (complex issues only)

An issue the grilling session (1a) classifies as small skips this step. For a
medium or large issue, before the plan:

1. Compare the description with the **full** variant of
   `issue-writer/issue-template.md`.
2. Settle every missing or vague section in a grilling session (1a). A section
   nobody discussed stays empty: capture what was said, never invent a
   criterion, a constraint or a scope line.
3. End each acceptance criterion with how it is checked —
   `— check: <test or command>`. A criterion that cannot name a check is too
   vague: settle it in the session or leave it as an open question. A
   decision the session tagged **glossary term** becomes the glossary
   criterion the grill outcome prints; without a glossary file the term
   stays in the issue. The entry is written during implementation, never
   while refining the spec.
4. Extend the user's text, never drop it: `issue.update-description` replaces
   the whole description.
5. Show the full new description in chat and write it with
   `issue.update-description` only after the user accepts it (gate
   `no-tracker-write-before-approval` on `plan-draft`).

### 1. Draft plan

Use the bundled `plan-template.md` sections (Polish or English — match the
issue language):

- **Objective**, **Scope** (in/out), **Technical Approach**,
  **Affected Files**, **Reuse**, **Implementation Steps**, **Test approach**,
  **Acceptance Criteria**, **Risks**, **Dependencies**

**Affected Files** lists every file or directory the implementation will
change; it is what the scope stop in step 6 checks against. Each acceptance
criterion names its check (`— check: <test or command>`), copied from the spec
or added here for a small issue. A glossary-term criterion (step 0c) puts
its glossary file on the list, so the entry can be written in the same PR.

**Reuse** names the existing code the change uses, picked from
`PlanContext.reuseCandidates` (sequentially: `node
${CLAUDE_PLUGIN_ROOT}/scripts/reuse-candidates.ts <dirs>` on the Affected
Files directories), or says `None, because …`. Optional for now: a plan
without it gets one chat line, `Reuse section missing`, and is posted anyway.

**Test approach** is `TDD` by default, with the seams the tests will be written
against. Choose `no tests` only with a reason and the nearest runnable check
that stands in for a test — a change with no behaviour to drive, such as pure
prose. The user approves the mode together with the plan; step 5 reads it.

An issue labelled **Bug** (the label is in the `issue.read` JSON) is planned
around `nerdway:debug`: the first implementation step is its feedback loop
(one command, already run, red on this bug), the regression test for the
confirmed cause is the first red of `tdd`, and the fix comes after both. The
plan says so in Implementation Steps; the test approach stays `TDD`.

`plan-template.md` and `session-summary-template.md` are **generated** from the
`ImplementationPlan` and `SessionSummary` schemas in `workflow-graph.json`
(`node scripts/render-templates.ts`); change a section by editing the schema, not
the file. Filling them stays prose — no step in this skill asks anyone for JSON.

For ambiguous requirements, run the **grilling session** of 1a through
`nerdway:grill` before posting the plan. The skill says the size of the
issue out loud first; a small, clear issue gets no interview — go straight to
the plan.

If a plan comment already exists, refine it (post a follow-up or update) rather
than duplicating it.

### 1a. Grilling session (adaptive, before the plan is posted)

Invoke **`nerdway:grill`** with the two argument lines `issue: <ID>` and
`topic: the issue description`. The skill announces the size, checks facts in
the repo itself, asks the decisions one question per turn, each as a menu of
options with a recommended one, and records a `## Grill state` comment on the
issue after every answer, so the session resumes from the tracker on any
machine. Its confirmed
outcome feeds step 0c (the refined spec) and step 1 (the plan) **on the
same `<ID>`**. After `Confirmed shared understanding: yes` with
`issue: <ID>`, return to refining the spec and drafting the plan on
that issue. No menu, widget or suggestion to "załóż follow-up na
implementację" / "create an implementation issue" whose only purpose is
implementing this grill's decisions. Out of scope in the spec or the
plan may name a different topic — never "Out of scope: implementacja w
osobnym issue", "implementation in a separate issue", or any line that
only defers this issue's implementation elsewhere.

Do not post the plan before the skill has returned a confirmed outcome. The
outcome tags each decision for the docs discipline — ADR, glossary term, or
`## Decisions` on the entity page — with its target in the repo; act on those
tags with the plan: an ADR goes into the affected files, a glossary term
becomes the criterion of step 0c with the glossary file in the affected files,
a tag without a target stays in the issue, and the entity-page write goes
through `nerdbrain-wiki` (see *Nerdbrain entity-page integration* in
`SKILL.md`).

### 2. Post plan to the tracker and write `todo`

Save the plan to a temp file, then:

Run `issue.comment` with the plan file as the body, then `issue.set-status`
with the phase `todo`.

In dual tracker mode, create or find the agent issue first and post the plan
there; in single-tracker mode use the collapsed layout
(`${CLAUDE_PLUGIN_ROOT}/adapters/tracker-roles.md`).

The posted body **must** start with `## Implementation plan` (no status line).
If step 0 found relevant decisions, note which ones the plan is consistent
with, and mark any deviation as `Odstępstwo od decyzji YYYY-MM-DD — powód`.

### 3. End the turn

If this turn posted the plan because it was missing, the phase is `todo`.
On **`nerdway:auto-issue-mode`**, skip the hosts axis: write
`in-progress` with `issue.set-status` (AIM autonomy) and continue Start —
do not ask. Otherwise run `host.detect`, read
`${CLAUDE_PLUGIN_ROOT}/adapters/hosts/<host>.md`, and run
`post-plan.after-plan`:

- **Grok Bot** — native ask/widget (`SendToUser` or equivalent):
  **Implementuj teraz** / **Później**. Implementuj teraz → write
  `in-progress` with `issue.set-status` and continue Start. Później →
  stop, leave `todo`.
- **Claude Code** and **Cursor** — stop. Ask for the move to
  `in-progress` in the shape *Asking the human to move a phase* in
  `${CLAUDE_PLUGIN_ROOT}/adapters/statuses.md`, and do **not** write
  `in-progress` yourself.

An implement command that arrived **without** a plan does not unlock
Start on this turn. The hard gate still holds: no Start, no repo edit,
no CloudAgent without the `## Implementation plan` comment.

If the plan comment **already existed** at the start of the turn and the
user gave an explicit implement command (`zaimplementuj`, `implement`, a
clear Start / implement approval), do not stop: write `in-progress` with
`issue.set-status` and continue to Implementation.
