export const meta = {
  name: 'plan-context-fanout',
  description: 'Gather planning context for a tracker issue in parallel: repo, ADRs, prior plans, related issues, nerdbrain vault',
  whenToUse: 'Planning phase of issue-workflow, before drafting the implementation plan',
  phases: [
    { title: 'Gather', detail: '4 repo gatherers + 1 vault gatherer, all concurrent' },
  ],
}

// One script, two contract nodes (ADR-0003: one island runs both): `plan-context-fanout`
// produces PlanContext from the repo, `wiki-recall` produces ProjectContext from the vault.
// Input arrives as args: { issueId: "TEAM-123", spec: <IssueSpec>, platform: <PlatformConfig>, pluginRoot?: "<abs>" } —
// the IssueSpec edge payload, the issue id the relations gatherer queries by, and the platform
// with `adapters: { tracker, vcs }` holding absolute adapter file paths, null when unavailable,
// and the plugin root the repo-layout gatherer runs scripts/reuse-candidates.ts from.

// Verbatim copies of the registry bodies in workflow-graph.json — the script cannot read
// the contract at runtime (no fs, no import()), so the drift check (validator rules 17-18)
// holds these literals deep-equal to the registry.
const SCHEMA_PlanContext = {
  "type": "object",
  "title": "Plan context",
  "properties": {
    "repoLayout": {
      "type": "string",
      "title": "Repo layout",
      "description": "The directories and files the change will touch."
    },
    "conventions": {
      "type": "array",
      "title": "Conventions",
      "description": "In-repo rules the plan must follow, from the repository's own rule files, glossary, ADR folder and commit style, each item prefixed with its source file; one item starting with `sources:` names what was read and what was looked for and not found.",
      "items": { "type": "string" }
    },
    "priorArt": {
      "type": "array",
      "title": "Prior art",
      "description": "Earlier plans, related issues and merged PRs worth reading before drafting.",
      "items": { "type": "string" }
    },
    "commands": {
      "type": "array",
      "title": "Commands",
      "description": "Test, build and validator commands the plan will cite.",
      "items": { "type": "string" }
    },
    "reuseCandidates": {
      "type": "array",
      "title": "Reuse candidates",
      "description": "Exported symbols already in the files the change will likely touch, one line per file (`path: name, name`), as `scripts/reuse-candidates.ts` lists them, capped at 2,000 characters in total. Optional: absent when nothing was listed.",
      "items": { "type": "string" }
    },
    "stats": {
      "type": "object",
      "title": "Fan-out stats",
      "description": "Passive observability of the fan-out, counted by the reducer from what the run already produced. Optional: absent whenever the context was gathered sequentially instead of as an island.",
      "properties": {
        "gatherers": {
          "type": "array",
          "title": "Per gatherer",
          "description": "One row per gatherer the island spawns, in its fixed spawn order — a failed gatherer stays in the list with zeros rather than vanishing.",
          "items": {
            "type": "object",
            "title": "Gatherer stats",
            "description": "What one gatherer contributed to the reduced context.",
            "properties": {
              "source": {
                "type": "string",
                "title": "Source",
                "description": "The gatherer this row counts, e.g. `conventions`."
              },
              "returned": {
                "type": "integer",
                "title": "Returned",
                "description": "Non-empty list items the gatherer returned, before reduction."
              },
              "unique": {
                "type": "integer",
                "title": "Unique",
                "description": "Items it was the first to contribute that survived into the reduced context. A gatherer at zero across successive runs is a removal candidate."
              }
            },
            "required": ["source", "returned", "unique"]
          }
        },
        "duplicatesDropped": {
          "type": "integer",
          "title": "Duplicates dropped",
          "description": "Returned items the reducer discarded as duplicates or past a recall limit — the fan-out's redundancy."
        },
        "gapsCount": {
          "type": "integer",
          "title": "Gaps",
          "description": "Gaps the run reported: the node-failure count for this island."
        }
      },
      "required": ["gatherers", "duplicatesDropped", "gapsCount"]
    }
  },
  "required": ["repoLayout", "conventions"]
}

const SCHEMA_ProjectContext = {
  "type": "object",
  "title": "Project context",
  "properties": {
    "slug": {
      "type": "string",
      "title": "Slug",
      "description": "Slug of the entity page the SessionStart hook injected."
    },
    "decisions": {
      "type": "array",
      "title": "Decisions",
      "description": "Recorded project decisions the plan must not contradict without flagging it.",
      "items": { "type": "string" }
    },
    "activeContext": {
      "type": "string",
      "title": "Active context",
      "description": "What the entity page says is currently in flight."
    },
    "relatedPages": {
      "type": "array",
      "title": "Related pages",
      "description": "One hop out: pages linked from the entity page or linking back to it.",
      "items": { "type": "string" }
    }
  },
  "required": ["slug", "decisions"]
}

// Width: 4 repo gatherers + 1 vault gatherer = 5, within the contract budgets
// (plan-context-fanout.budget.maxWidth = 6, wiki-recall.budget.maxWidth = 1).
// The script cannot read the contract, so the number lives here as a constant.
const GATHERERS = 5

// Reduction limits, from nerdbrain-wiki's graph-recall contract.
const MAX_RELATED_PAGES = 3
const MAX_SEARCH_RESULTS = 5

// Character cap of PlanContext.reuseCandidates, the same default as scripts/reuse-candidates.ts.
const MAX_REUSE_CHARS = 2000

let input = args
if (typeof input === 'string') {
  try {
    input = JSON.parse(input)
  } catch {
    input = {}
  }
}
const issueId = input && input.issueId ? String(input.issueId) : ''
const spec = input && input.spec ? JSON.stringify(input.spec) : '(no IssueSpec provided — gather generically)'
const platform = input && input.platform ? input.platform : {}
const adapters = platform.adapters || {}
const trackerAdapter = typeof adapters.tracker === 'string' && adapters.tracker.length > 0 ? adapters.tracker : null
const vcsAdapter = typeof adapters.vcs === 'string' && adapters.vcs.length > 0 ? adapters.vcs : null
const vaultAdapter = typeof adapters.vault === 'string' && adapters.vault.length > 0 ? adapters.vault : null
const pluginRoot = input && typeof input.pluginRoot === 'string' && input.pluginRoot.length > 0 ? input.pluginRoot : null

function adapterInstruction(path, operation) {
  return `Platform commands come from the adapter file \`${path}\`: read its "## CLI" and "## Operations" sections and run operation \`${operation}\` exactly as its table gives it. If that operation's command is \`—\`, skip it and say so.`
}

// Intermediate gatherer shapes — deliberately NOT named SCHEMA_<Name>: they are not
// contract edges, so they must stay invisible to the drift check.
const repoFactsShape = {
  type: 'object',
  properties: {
    repoLayout: { type: 'string', description: 'Directories and files the change will touch, one compact paragraph' },
    commands: { type: 'array', items: { type: 'string' }, description: 'Test, build and validator commands, verbatim' },
    reuseCandidates: { type: 'array', items: { type: 'string' }, description: 'Lines of scripts/reuse-candidates.ts output, verbatim' },
  },
  required: ['repoLayout', 'commands'],
}

const stringListShape = {
  type: 'object',
  properties: {
    items: { type: 'array', items: { type: 'string' } },
  },
  required: ['items'],
}

const gaps = []
if (trackerAdapter === null) gaps.push(`tracker adapter unavailable (${platform.tracker || 'no platform'}) — related issues not gathered`)
if (vcsAdapter === null) gaps.push(`vcs adapter unavailable (${platform.vcs || 'no platform'}) — merged PRs not gathered`)

phase('Gather')
log(`Fanning out ${GATHERERS} context gatherers for ${issueId || 'the issue'}`)

const issueHeader = `Issue being planned: ${issueId}\nIssueSpec: ${spec}\n\n`

const [repoFacts, conventions, priorPlans, trackerRelations, vault] = await parallel([
  () =>
    agent(
      issueHeader +
        'Map the repository for a planning agent. Read README.md and the top-level layout, find the directories and files this issue will likely touch, and collect the exact test/build/validator commands the repo documents (README, CONTRIBUTING.md at the root or under docs/, CLAUDE.md, scripts). Return repoLayout as one compact paragraph and commands as verbatim shell commands. ' +
        (pluginRoot === null
          ? 'Return reuseCandidates as an empty list.'
          : `Then list the existing symbols a plan could reuse: run \`node "${pluginRoot}/scripts/reuse-candidates.ts" <dir>...\` from the repository root with the directories of the files this issue will likely touch, and return its output lines verbatim as reuseCandidates (an empty list when it prints nothing).`),
      { label: 'gather:repo-layout', phase: 'Gather', schema: repoFactsShape, agentType: 'nerdway:plan-gatherer' },
    ),
  () =>
    agent(
      issueHeader +
        'Collect the in-repo rules a plan for this issue must follow, from the files this repository already has. Read, in this order and only where they exist: ' +
        'the rule files (`CONTRIBUTING.md` at the root, in docs/ or in .github/, `AGENTS.md`, `CLAUDE.md`); ' +
        "the glossary file (the file the repository's own docs name as its glossary, else the first that exists of `CONTEXT.md`, `GLOSSARY.md`, `docs/glossary.md`); " +
        'every ADR in the ADR folder (the directory a `.adr-dir` file names, else the first that exists of `docs/adr/`, `doc/adr/`, `adr/`, `docs/decisions/`, `docs/architecture/decisions/`); ' +
        'then infer the commit-message style from `git log --oneline -15`. ' +
        'Return items: one string per rule or constraint, each prefixed with the file it comes from, e.g. "CONTRIBUTING.md: ...", "doc/adr/0003-use-postgres.md: ...", "commits: ...". ' +
        'One item starts with "sources:" and lists what was read and what was looked for and not found, e.g. "sources: read CONTRIBUTING.md, doc/adr/ (5 ADRs); not found: AGENTS.md, CLAUDE.md, a glossary file". ' +
        'Never create a file.',
      { label: 'gather:conventions', phase: 'Gather', schema: stringListShape, agentType: 'nerdway:plan-gatherer' },
    ),
  () =>
    agent(
      issueHeader +
        (vcsAdapter === null
          ? 'Collect prior art inside this repo: read every file under docs/plans/ (if present). '
          : `Collect prior art inside this repo: read every file under docs/plans/ (if present) and the last few merged PRs. ${adapterInstruction(vcsAdapter, 'pr.list-merged')} `) +
        'Return items: one string per precedent — what it was and what a planner should copy from it.',
      { label: 'gather:prior-plans', phase: 'Gather', schema: stringListShape, agentType: 'nerdway:plan-gatherer' },
    ),
  () =>
    issueId === '' || trackerAdapter === null
      ? Promise.resolve({ items: [] })
      : agent(
          issueHeader +
            `Collect the issues related to ${issueId}: its parent, sub-issues and linked issues, then the parent's other sub-issues. ${adapterInstruction(trackerAdapter, 'issue.read-relations')} Run it on ${issueId}, then on the parent. Return items: one string per related issue — "TEAM-123 (state): title — why it matters to this plan". If the CLI is unavailable, return an empty list.`,
          { label: 'gather:tracker-relations', phase: 'Gather', schema: stringListShape, agentType: 'nerdway:plan-gatherer' },
        ),
  () =>
    vaultAdapter === null
      ? Promise.resolve(null)
      : agent(
          issueHeader +
            `Recall project context from the nerdbrain vault with the preloaded nerdbrain-search operations. Vault recipes come from the adapter file \`${vaultAdapter}\`: read its "## Paths" and "## Operations" sections, resolve <VAULT> once as that Paths section says (scripts/resolve-vault.ts), and run only the read operations page.read, page.read-section, vault.search, graph.links, graph.backlinks and graph.hop1 exactly as its table gives them; skip an operation whose recipe is \`—\` and say so in the result. Find the project entity page under entities/projects/, extract its slug, the "## Decisions" section (one string per decision) and "## Active context", then assemble the 1-hop graph (graph.hop1) for relatedPages. Keep at most ${MAX_SEARCH_RESULTS} search results per query and at most ${MAX_RELATED_PAGES} related pages. If the vault is unreachable, fail rather than invent content.`,
          { label: 'gather:vault', phase: 'Gather', schema: SCHEMA_ProjectContext, agentType: 'nerdway:plan-gatherer' },
        ),
])

// --- Deterministic reducer: plain code, no agents, no clock, no randomness. ---

// Fixed spawn order: a gatherer that failed keeps its row at zero instead of vanishing,
// which is what makes the node-failure half of the metric readable.
const SOURCES = ['repo-layout', 'conventions', 'prior-plans', 'tracker-relations', 'vault']

const tally = new Map(SOURCES.map((source) => [source, { source, returned: 0, unique: 0 }]))

// Deduplicates a list assembled from one or more gatherers and attributes every surviving
// item to the first gatherer that contributed it, in the fixed order above.
function reduce(entries, limit) {
  const seen = new Set()
  const values = []
  const owners = []
  for (const entry of entries) {
    const row = tally.get(entry.source)
    for (const item of Array.isArray(entry.items) ? entry.items : []) {
      if (typeof item !== 'string') continue
      const trimmed = item.trim()
      if (trimmed.length === 0) continue
      row.returned++
      if (seen.has(trimmed)) continue
      seen.add(trimmed)
      values.push(trimmed)
      owners.push(row)
    }
  }
  const kept = limit === undefined ? values : values.slice(0, limit)
  for (const row of owners.slice(0, kept.length)) row.unique++
  return kept
}

// Missing required fields per the inlined out-schema — the island's own exit check.
function missingRequired(schema, value) {
  return schema.required.filter((field) => {
    const v = value === null ? undefined : value[field]
    if (v === undefined || v === null) return true
    if (typeof v === 'string') return v.trim().length === 0
    if (Array.isArray(v)) return v.length === 0
    return false
  })
}

if (repoFacts === null) gaps.push('repo-layout gatherer failed: repoLayout and commands are missing')
// The same two lines as scripts/lib/island-reducer.ts (scripts/island-prompts.test.ts holds them equal).
if (conventions === null) {
  gaps.push("conventions gatherer failed: the repo's rule files, glossary and ADR constraints are missing")
} else if (!(Array.isArray(conventions.items) ? conventions.items : []).some((item) => typeof item === 'string' && item.trim().startsWith('sources:'))) {
  gaps.push('conventions gatherer named no sources: which rule files, glossary and ADR folder it read is unknown')
}
if (priorPlans === null) gaps.push('prior-plans gatherer failed: docs/plans precedents are missing')
if (trackerRelations === null) gaps.push('tracker-relations gatherer failed: related issues are missing')

const planContext = {
  repoLayout: repoFacts !== null && typeof repoFacts.repoLayout === 'string' ? repoFacts.repoLayout.trim() : '',
  conventions: reduce([{ source: 'conventions', items: conventions !== null ? conventions.items : [] }]),
  // Cap: two prior-art sources (plans + tracker), each held to the search-result limit.
  priorArt: reduce(
    [
      { source: 'prior-plans', items: priorPlans !== null ? priorPlans.items : [] },
      { source: 'tracker-relations', items: trackerRelations !== null ? trackerRelations.items : [] },
    ],
    2 * MAX_SEARCH_RESULTS,
  ),
  commands: reduce([{ source: 'repo-layout', items: repoFacts !== null ? repoFacts.commands : [] }]),
}

// Reuse candidates: deduped, whole lines kept within MAX_REUSE_CHARS with a note on what
// was left out (the same rule as capLines in scripts/lib/reuse-candidates.ts), outside the
// gatherer stats, and present only when the gatherer listed any.
const reuseLines = [...new Set((repoFacts !== null && Array.isArray(repoFacts.reuseCandidates) ? repoFacts.reuseCandidates : [])
  .filter((item) => typeof item === 'string').map((item) => item.trim()).filter((item) => item.length > 0))]
const joinedSize = (lines) => lines.reduce((total, line, index) => total + line.length + (index > 0 ? 1 : 0), 0)
const reuseKept = []
for (const line of reuseLines) {
  if (joinedSize([...reuseKept, line]) > MAX_REUSE_CHARS) break
  reuseKept.push(line)
}
if (reuseKept.length < reuseLines.length) {
  const note = (left) => `+${left} more file(s) not listed (cap ${MAX_REUSE_CHARS} characters)`
  while (reuseKept.length > 0 && joinedSize([...reuseKept, note(reuseLines.length - reuseKept.length)]) > MAX_REUSE_CHARS) reuseKept.pop()
  reuseKept.push(note(reuseLines.length - reuseKept.length))
}
if (reuseKept.length > 0) planContext.reuseCandidates = reuseKept
for (const field of missingRequired(SCHEMA_PlanContext, planContext)) {
  gaps.push(`PlanContext.${field} is empty — degrade to the sequential context read for that part`)
}

// Vault failure never kills the run (wiki-recall failure policy): ProjectContext is
// simply absent and the gap is flagged for the planning agent.
let projectContext = null
if (vault === null) {
  gaps.push(
    vaultAdapter === null
      ? 'vault adapter unavailable (tier none): ProjectContext is absent'
      : 'vault gatherer failed (vault unreachable or no entity page): ProjectContext is absent',
  )
} else {
  projectContext = {
    slug: typeof vault.slug === 'string' ? vault.slug.trim() : '',
    decisions: reduce([{ source: 'vault', items: vault.decisions }]),
    activeContext: typeof vault.activeContext === 'string' ? vault.activeContext.trim() : '',
    relatedPages: reduce([{ source: 'vault', items: vault.relatedPages }], MAX_RELATED_PAGES),
  }
  const missing = missingRequired(SCHEMA_ProjectContext, projectContext)
  if (missing.length > 0) {
    gaps.push(`ProjectContext incomplete (${missing.join(', ')} empty) — treat vault context as partial`)
    projectContext = null
  }
}

const gatherers = [...tally.values()]
planContext.stats = {
  gatherers,
  duplicatesDropped: gatherers.reduce((total, row) => total + row.returned - row.unique, 0),
  gapsCount: gaps.length,
}

log(`Reduced: ${planContext.conventions.length} conventions, ${planContext.priorArt.length} prior-art entries, vault ${projectContext !== null ? 'ok' : 'absent'}`)
log(`Fan-out: ${gatherers.map((row) => `${row.source} ${row.unique}/${row.returned}`).join(', ')}; ${planContext.stats.duplicatesDropped} dropped, ${gaps.length} gaps`)

return { planContext, projectContext, gaps }
