# Issue workflow: code review phase

Phase file of `nerdway:issue-workflow`, read when the dispatch in
`SKILL.md` enters this phase. The shared core of `SKILL.md` (first step,
platform and adapters, phases, hard gates, dispatch) still applies here;
`${CLAUDE_PLUGIN_ROOT}` is the plugin root resolved there.

## Code review phase (`in-review`, or right after implementation)

The review runs along **four fixed, mutually independent axes**, mapped in
parallel, reduced deterministically, verified adversarially, judged where axes
collide, and only then synthesized. Each axis carries its own instructions in
`workflows/review-verify.js`; no external review skill drives an axis, and
`/code-review` stays outside this flow.

| Axis | What it checks | Rule source |
|---|---|---|
| `spec-compliance` | the change does what the issue asked, no more, no less | the issue's acceptance criteria (tracker adapter `issue.read`) |
| `repo-standards` | the diff obeys the repo coding standards | the repo's rule files: glossary `## Standards`, `CONTRIBUTING.md`, `AGENTS.md`, `CLAUDE.md`, ADRs; only without any, a baseline of twelve code smells from Fowler's *Refactoring* (chapter 3, as Matt Pocock's `code-review` lists them), each a judgement call of at most `minor` severity |
| `correctness-regressions` | logic errors, broken edge cases, regressions | the diff itself |
| `security` | injection, secrets, unsafe access the diff introduces | the diff itself |

**Confirm the request (review-menu, conversational).** Default the range to
`main...HEAD` and confirm it with the user, printing the clickable issue
link (`[<ID>](<url>)` from `issue.url`); all four axes always run, so
there is nothing else to choose.

**Run the island.** With the `Workflow` tool available, run
`workflows/review-verify.js` via
`Workflow({name: "nerdway:review-verify", args: {issueId: "<ID>", request: {range: "...", reuse: "<the plan's Reuse section, verbatim, if any>"}, platform: <platform>}})`
— `args` as a real JSON object, never a JSON-encoded string. The island does:

1. **Map** — one mapper per axis, all four concurrent, each confined to its
   axis.
2. **Reduce** — plain code, no model: schema-invalid records dropped, dedup by
   `file:line` within one axis (the most severe finding of that axis wins the
   anchor; findings of different axes on one anchor all go on to
   verification), sorted by severity, capped at 12 findings.
3. **Verify** — 3 independent sceptics per finding, each prompted to *refute*
   it (the opposite goal to the reviewer's). **Rejection rule: 2 or more
   refutations out of 3.** A finding with fewer than 2 cast votes is dropped
   as unverified — it never passes because verification failed. Sceptic pairs
   run in batches of at most 8, honouring the node's `maxWidth: 8` budget by
   construction.
4. **Judge** — only when verified findings from different axes share one
   `file:line` anchor (an **axis conflict**, detected by plain code). One
   `review-judge` per conflict, in batches of at most 8, answers which axis
   prevails, or `both` when the findings are compatible. The reducer applies
   the verdict: an overruled finding leaves `findings` and stays verbatim in
   `conflicts`; a missing or invalid verdict keeps every finding and adds a
   `gaps` entry. A review without conflicts runs no judge at all.
5. **Synthesize** — the agent writes *only* the summary; the findings list is
   assembled verbatim by the reducer, so no model can add a finding after
   verification, and the judge can only set one aside with a recorded reason.

**When `Workflow` is absent but `Agent` (a Claude Code subagent) or `Task`
(Cursor) is available, run the island manually, stage by stage** —
`workflows/review-verify.js` remains the single source of the prompts and
shapes. Every agent below is one call with its name as `subagent_type`; Claude
Code registers them with the plugin prefix (`nerdway:review-mapper`). Start a
batch in one message, in the foreground. Add to each prompt the repository's
absolute path and the JSON shape of the script's `schema`. Parse each
strict-JSON return; re-ask once on failure, then treat it as failed (`null`).
`<reduce>` is `node ${CLAUDE_PLUGIN_ROOT}/scripts/island-reduce.ts review`.

1. **Map** — read the four axis prompts from the script verbatim (spec source
   and diff instruction included) and spawn four `review-mapper` agents at
   once.
2. **Reduce** — pipe the four mapper returns (a JSON array, axis order
   preserved) through `<reduce> candidates`.
3. **Verify** — for each candidate, spawn three `review-sceptic` agents with
   the script's sceptic prompt verbatim, in batches of at most 8, collecting
   one `{refuted, justification}` vote per sceptic.
4. **Reduce** — pipe `{candidates, votes, mappedCount, overflowCount}` through
   `<reduce> verdicts`. `mappedCount` comes from the candidates output;
   `overflowCount` is the length of its `overflow` array.
5. **Judge** — pipe the verdicts output through `<reduce> conflicts`. For each
   listed conflict, in order, spawn one `review-judge` with the script's judge
   prompt verbatim (batches of at most 8), collecting one `{prevails, reason}`
   verdict. With no conflicts, spawn nothing and pass an empty list. Then pipe
   `{verified, stats, judgments}` (`verified` and `stats` from the verdicts
   output, `judgments` in the conflicts order) through `<reduce> judgments` —
   always, since it stamps `stats.overruled`.
6. **Synthesize** — one `review-synthesizer` with the script's summary prompt
   and the judged findings + stats. Assemble `ReviewFindings` (`summary`,
   `findings`, `stats`, `conflicts`) verbatim from the runner output —
   findings are never hand-edited after verification.

Each step returns only its own `gaps`: join those of all steps. A non-zero
runner exit becomes a `gaps` entry too, and the runner's `stats` + `gaps` go
into the session summary's metrics section exactly as after a `Workflow` run.
Never reduce in chat.

Rejected findings stay out of the result, but every drop is counted:
`stats { mapped, verified, rejected, unverifiedOverflow, overruled }` is
required in `ReviewFindings`, and the counters go into the tracker comment (the node
reports as `tracker-comment`) — degradation is visible, never silent. Run
failures (a dead mapper, missing votes) arrive in `gaps` beside the payload,
plus one line naming the rule files `repo-standards` read, or the baseline.

Address the verified findings, push fixes to the PR branch. Check each finding
against the code before fixing it: a finding that does not hold up there is
not applied, and the session summary records it with the technical reason.

**Degradation — same two paths as the plan-phase island:**

- **(a) Agent without the `Workflow`, `Agent` and `Task` tools**: run the axes
  sequentially in the main agent — one review pass per axis with the same
  prompts and rule sources, then dedup and present the findings. The degraded
  run is flagged in the session summary's metrics (no island stats), never
  silent.
- **(b) Claude Code with dynamic workflows unavailable or off** (below
  v2.1.154, plan without workflows, `disableWorkflows`, the */config* toggle,
  `CLAUDE_CODE_DISABLE_WORKFLOWS=1`, managed settings): same sequential
  fallback.

**UX cost:** in the default permission mode every workflow run prompts for
consent — a review on every issue means a prompt on every issue. Silence it
with "don't ask again" (per workflow, per project).
