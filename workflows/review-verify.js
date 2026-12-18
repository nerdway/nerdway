export const meta = {
  name: 'review-verify',
  description: 'Review a change range along 4 independent axes, reduce deterministically, verify adversarially, synthesize a summary',
  whenToUse: 'Review phase of issue-workflow, after review-menu confirmed the change range',
  phases: [
    { title: 'Map', detail: 'one mapper per review axis, all four concurrent' },
    { title: 'Verify', detail: '3 sceptics per finding, batches of at most 8' },
    { title: 'Judge', detail: 'one judge per axis conflict, only when verified findings from different axes share an anchor' },
    { title: 'Synthesize', detail: 'one agent writes the summary from the verified set' },
  ],
}

// The island behind the `review-verify` contract node: map → reduce → verify → synthesize.
// Input arrives as args: { issueId: "TEAM-123", request: <ReviewRequest>, platform: <PlatformConfig> }
// (the request may carry `reuse`, the plan's Reuse section verbatim)
// — the ReviewRequest edge payload, the issue id the spec-compliance mapper queries by, and the
// platform with `adapters: { tracker, vcs }` holding absolute adapter file paths, null when
// unavailable (same convention as plan-context-fanout).

// Verbatim copy of the registry body in workflow-graph.json — the script cannot read the
// contract at runtime, so the drift check (validator rules 17-18) holds this literal
// deep-equal to the registry. It is also the island's live exit check: the reducer keeps
// only findings satisfying its $defs required list, and the result is checked against its
// top-level required list before returning.
const SCHEMA_ReviewFindings = {
  "type": "object",
  "title": "Review findings",
  "properties": {
    "summary": {
      "type": "string",
      "title": "Summary",
      "description": "One paragraph: what the review covered and whether the change is ready."
    },
    "findings": {
      "type": "array",
      "title": "Findings",
      "description": "One row per finding that survived verification.",
      "items": { "$ref": "#/$defs/ReviewFinding" }
    },
    "stats": {
      "type": "object",
      "title": "Stats",
      "description": "Degradation made visible: what each stage let through, so a silent drop is impossible.",
      "properties": {
        "mapped": {
          "type": "integer",
          "title": "Mapped",
          "description": "Raw findings the axis mappers returned, before reduction."
        },
        "verified": {
          "type": "integer",
          "title": "Verified",
          "description": "Findings that survived adversarial verification."
        },
        "rejected": {
          "type": "integer",
          "title": "Rejected",
          "description": "Findings refuted by 2 or more of the 3 sceptics."
        },
        "unverifiedOverflow": {
          "type": "integer",
          "title": "Unverified overflow",
          "description": "Findings that never got a verdict: past the verification cap, or with fewer than 2 votes cast."
        },
        "overruled": {
          "type": "integer",
          "title": "Overruled",
          "description": "Verified findings the judge set aside in favour of another axis on the same anchor; each one is kept verbatim in conflicts."
        }
      },
      "required": ["mapped", "verified", "rejected", "unverifiedOverflow", "overruled"]
    },
    "conflicts": {
      "type": "array",
      "title": "Conflicts",
      "description": "One row per anchor where verified findings from different axes collided and the judge gave a valid verdict; empty when no axes collided.",
      "items": { "$ref": "#/$defs/AxisConflict" }
    }
  },
  "required": ["summary", "findings", "stats", "conflicts"],
  "$defs": {
    "AxisConflict": {
      "type": "object",
      "title": "Axis conflict",
      "description": "Verified findings from different axes on one file:line, and the judge's verdict on which takes precedence.",
      "properties": {
        "file": {
          "type": "string",
          "title": "File",
          "description": "Repo-relative path of the shared anchor."
        },
        "line": {
          "type": "integer",
          "title": "Line",
          "description": "1-indexed line of the shared anchor."
        },
        "axes": {
          "type": "array",
          "title": "Axes",
          "description": "The axes whose findings collided, in arrival order.",
          "items": {
            "type": "string",
            "enum": ["spec-compliance", "repo-standards", "correctness-regressions", "security"]
          }
        },
        "prevails": {
          "type": "string",
          "title": "Prevails",
          "description": "The axis whose finding takes precedence, or both when the findings do not contradict each other and all stay. A security finding is never overruled: when security is among the axes, any verdict other than security or both is invalid, so every finding stays and the conflict becomes a gap.",
          "enum": ["spec-compliance", "repo-standards", "correctness-regressions", "security", "both"]
        },
        "reason": {
          "type": "string",
          "title": "Reason",
          "description": "The judge's one- or two-sentence justification."
        },
        "overruled": {
          "type": "array",
          "title": "Overruled",
          "description": "The findings set aside, verbatim; empty when the verdict is both.",
          "items": { "$ref": "#/$defs/ReviewFinding" }
        }
      },
      "required": ["file", "line", "axes", "prevails", "reason", "overruled"]
    },
    "ReviewFinding": {
      "type": "object",
      "title": "Finding",
      "description": "A single verified finding.",
      "properties": {
        "axis": {
          "type": "string",
          "title": "Axis",
          "description": "The review axis that raised the finding.",
          "enum": ["spec-compliance", "repo-standards", "correctness-regressions", "security"]
        },
        "file": {
          "type": "string",
          "title": "File",
          "description": "Repo-relative path the finding sits in."
        },
        "line": {
          "type": "integer",
          "title": "Line",
          "description": "1-indexed line the finding anchors to."
        },
        "claim": {
          "type": "string",
          "title": "Claim",
          "description": "One sentence stating the defect."
        },
        "evidence": {
          "type": "string",
          "title": "Evidence",
          "description": "Concrete inputs or state that make the claim fail — what makes it checkable."
        },
        "severity": {
          "type": "string",
          "title": "Severity",
          "description": "How much damage it does if left in.",
          "enum": ["critical", "major", "minor"]
        },
        "confidence": {
          "type": "string",
          "title": "Confidence",
          "description": "How sure the verification pass is that the finding is real: high only when all 3 sceptics cast a vote and none refuted; medium when one refuted or a sceptic returned no vote.",
          "enum": ["high", "medium", "low"]
        },
        "kind": {
          "type": "string",
          "title": "Kind",
          "description": "What the finding is: a defect (the default when absent), or new code that duplicates an existing helper, module or pattern the change could have used. A duplicates-existing finding is a warning: its severity is minor, never higher.",
          "enum": ["defect", "duplicates-existing"]
        }
      },
      "required": ["axis", "file", "line", "claim", "evidence", "severity", "confidence"]
    }
  }
}

// The rejection rule and width budget, mirrored from the contract (the script cannot read
// it at runtime): 3 sceptics per finding, 2 or more refutations reject it; at most 12
// findings enter verification; at most 8 agents run concurrently (review-verify
// budget.maxWidth = 8) — honoured constructively by batching, not by a runtime limit.
const VOTES = 3
const REJECT_AT = 2
const MAX_VERIFIED_FINDINGS = 12
const BATCH = 8

const AXES = ['spec-compliance', 'repo-standards', 'correctness-regressions', 'security']
const SEVERITY_RANK = { critical: 0, major: 1, minor: 2 }

// The Workflow harness has been observed delivering `args` as a JSON-encoded string even
// when the caller passed a real object (live run wf_7dbcb074, Claude Code 2.1.226).
let input = args
if (typeof input === 'string') {
  try {
    input = JSON.parse(input)
  } catch {
    input = {}
  }
}
const issueId = input && input.issueId ? String(input.issueId) : ''
const request = input && input.request ? input.request : {}
const range = typeof request.range === 'string' && request.range.length > 0 ? request.range : 'main...HEAD'
const reuse = typeof request.reuse === 'string' && request.reuse.trim().length > 0 ? request.reuse.trim() : null
const platform = input && input.platform ? input.platform : {}
const adapters = platform.adapters || {}
const trackerAdapter = typeof adapters.tracker === 'string' && adapters.tracker.length > 0 ? adapters.tracker : null
const vcsAdapter = typeof adapters.vcs === 'string' && adapters.vcs.length > 0 ? adapters.vcs : null

function adapterInstruction(path, operation) {
  return `Platform commands come from the adapter file \`${path}\`: read its "## CLI" and "## Operations" sections and run operation \`${operation}\` exactly as its table gives it. If that operation's command is \`—\`, skip it and say so.`
}

const gaps = []
if (issueId === '') {
  gaps.push('spec-compliance axis ran without an issue id — acceptance criteria not read from the tracker')
} else if (trackerAdapter === null) {
  gaps.push(`tracker adapter unavailable (${platform.tracker || 'no platform'}) — acceptance criteria not read from the tracker`)
}
if (vcsAdapter === null) {
  gaps.push(`vcs adapter unavailable (${platform.vcs || 'no platform'}) — the pull request is not readable, the change is read through git only`)
}

let specSource
if (issueId !== '' && trackerAdapter !== null) {
  specSource = `Read the issue's acceptance criteria first: run the read-only operation \`issue.read\` on ${issueId} and use its description. ${adapterInstruction(trackerAdapter, 'issue.read')} `
} else if (vcsAdapter !== null) {
  specSource = `Acceptance criteria are not readable from the tracker: read the pull request description and review the change against the intent stated there. ${adapterInstruction(vcsAdapter, 'pr.view')} `
} else {
  specSource = `Neither the tracker nor the pull request is readable: review the change against the intent stated in its commit messages (\`git log ${range}\`). `
}

const AXIS_PROMPTS = {
  'spec-compliance':
    `Review ONLY for spec compliance: does the change do what the issue asked, no more and no less? ` +
    specSource +
    `Report each unmet or violated acceptance criterion as a finding anchored to the diff line that misses it.`,
  'repo-standards':
    "Review ONLY against the repository's own coding standards. First find its rule sources and read, in this order, those that exist: " +
    'the "## Standards" section of the glossary file (the first that exists of `CONTEXT.md`, `GLOSSARY.md`, `docs/glossary.md`); ' +
    '`CONTRIBUTING.md` (at the root, in docs/ or in .github/); `AGENTS.md`; `CLAUDE.md`; ' +
    'the ADR folder (the directory a `.adr-dir` file names, else the first that exists of `docs/adr/`, `doc/adr/`, `adr/`, `docs/decisions/`, `docs/architecture/decisions/`). ' +
    'Return rulesFrom: the repo-relative path of every source you read (a section as `CONTEXT.md ## Standards`), or an empty list when none exists. ' +
    'Check the diff only against the rules in them that a diff can be checked against, and report each violation as a finding citing the rule and its file in the claim. ' +
    'Only when none of these sources exists, check the diff against this baseline of code smells instead (Fowler, Refactoring, chapter 3): ' +
    'Mysterious Name (a name that hides what the thing does or holds); ' +
    'Duplicated Code (the same logic written twice within the change); ' +
    'Feature Envy (a function working mostly on another module\'s data); ' +
    'Data Clumps (the same group of values always passed around together); ' +
    'Primitive Obsession (a bare string or number standing in for a domain concept); ' +
    'Repeated Switches (the same branching on the same value in several places); ' +
    'Shotgun Surgery (one logical change spread over many small edits across files); ' +
    'Divergent Change (one module edited for several unrelated reasons); ' +
    'Speculative Generality (parameters, hooks or abstractions no requirement asks for); ' +
    'Message Chains (a caller walking a long chain of objects to reach what it needs); ' +
    'Middle Man (a function or class that only forwards to another); ' +
    'Refused Bequest (an implementer that ignores or overrides most of what it inherits). ' +
    'A smell is always a judgement call, never a hard violation: name the smell in the claim and give it severity minor, never higher. ' +
    'Separately, check whether new code in the diff duplicates a helper, module or pattern that already exists elsewhere in the repo (search with rg for similar names and bodies)' +
    (reuse === null ? '. ' : `, and whether it uses what the plan's Reuse section names:\n${reuse}\n`) +
    'Report each such case with kind duplicates-existing, naming the existing symbol and its path in the evidence; it is a warning, severity minor. Every other finding has kind defect.',
  'correctness-regressions':
    'Review ONLY for correctness bugs and regressions: logic errors, broken edge cases, behaviour the change silently alters. ' +
    'Report only defects the diff introduces, each with concrete failing inputs or state as evidence.',
  'security':
    'Review ONLY for security: injection, secrets in the diff, unsafe file or process access, trust-boundary violations. ' +
    'Report only issues the diff introduces or worsens.',
}

// Intermediate shapes — deliberately NOT named SCHEMA_<Name>: they are not contract edges,
// so they must stay invisible to the drift check. The finding item is the flattened
// ReviewFinding minus axis (the reducer stamps the axis deterministically) and minus
// confidence (only the verification pass can say how sure it is).
const findingListShape = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'Repo-relative path the finding sits in' },
          line: { type: 'integer', description: '1-indexed line the finding anchors to' },
          claim: { type: 'string', description: 'One sentence stating the defect' },
          evidence: { type: 'string', description: 'Concrete inputs or state that make the claim fail' },
          severity: { type: 'string', enum: ['critical', 'major', 'minor'] },
          kind: { type: 'string', enum: ['defect', 'duplicates-existing'], description: 'duplicates-existing when new code repeats an existing helper; otherwise defect' },
        },
        required: ['file', 'line', 'claim', 'evidence', 'severity'],
      },
    },
    rulesFrom: { type: 'array', items: { type: 'string' }, description: 'repo-standards axis only: repo-relative paths of the rule sources read, an empty list when none exists' },
  },
  required: ['findings'],
}

const voteShape = {
  type: 'object',
  properties: {
    refuted: { type: 'boolean', description: 'true when the finding does not hold up' },
    justification: { type: 'string', description: 'Why the finding stands or falls — one or two sentences' },
  },
  required: ['refuted', 'justification'],
}

const summaryShape = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'One paragraph: what the review covered and whether the change is ready' },
  },
  required: ['summary'],
}

const diffInstruction =
  `Change range under review: \`${range}\`. Read the diff yourself: \`git diff ${range}\`` +
  (vcsAdapter === null
    ? '. '
    : ` (or, when the range points at a pull request, the read-only operation \`pr.diff\` — ${adapterInstruction(vcsAdapter, 'pr.diff')}). `) +
  `Anchor every finding to a file and line in that diff.`

phase('Map')
log(`Mapping 4 review axes over ${range}`)

const mapped = await parallel(
  AXES.map((axisId) => () =>
    agent(
      `You are one review axis of a four-axis code review. ${AXIS_PROMPTS[axisId]}\n\n` +
        `${diffInstruction}\n\n` +
        `Stay strictly on your axis — the other three are covered by other reviewers. ` +
        `Return an empty findings list rather than padding with weak findings.`,
      { label: `map:${axisId}`, phase: 'Map', schema: findingListShape, agentType: 'nerdway:review-mapper' },
    ),
  ),
)

// --- Deterministic reducer: plain code, no agents, no clock, no randomness. ---

const FINDING_REQUIRED = SCHEMA_ReviewFindings.$defs.ReviewFinding.required
const SEVERITIES = SCHEMA_ReviewFindings.$defs.ReviewFinding.properties.severity.enum

function isWellFormed(finding) {
  if (typeof finding !== 'object' || finding === null) return false
  if (typeof finding.file !== 'string' || finding.file.trim().length === 0) return false
  if (!Number.isInteger(finding.line)) return false
  if (typeof finding.claim !== 'string' || finding.claim.trim().length === 0) return false
  if (typeof finding.evidence !== 'string' || finding.evidence.trim().length === 0) return false
  return SEVERITIES.includes(finding.severity)
}

// Where the repo-standards mapper looked, as one line of gaps. The same literals as
// scripts/lib/island-reducer.ts (scripts/island-prompts.test.ts holds them equal).
function ruleSourceLine(rulesFrom) {
  if (!Array.isArray(rulesFrom)) return 'repo-standards mapper did not name its rule sources'
  const sources = [...new Set(rulesFrom.filter((item) => typeof item === 'string').map((item) => item.trim()).filter((item) => item.length > 0))]
  return sources.length === 0
    ? "repo-standards found no rule file (looked for: the glossary's ## Standards, CONTRIBUTING.md, AGENTS.md, CLAUDE.md, an ADR folder): built-in baseline used"
    : 'repo-standards rules read from: ' + sources.join(', ')
}

let mappedCount = 0
const deduped = []
const anchorIndex = new Map()
for (let i = 0; i < AXES.length; i++) {
  if (mapped[i] === null) {
    gaps.push(`${AXES[i]} mapper failed: the axis is missing from this run`)
    continue
  }
  if (AXES[i] === 'repo-standards') gaps.push(ruleSourceLine(mapped[i].rulesFrom))
  const findings = Array.isArray(mapped[i].findings) ? mapped[i].findings : []
  mappedCount += findings.length
  for (const finding of findings) {
    if (!isWellFormed(finding)) continue
    const anchor = `${AXES[i]}|${finding.file.trim()}:${finding.line}`
    // duplicates-existing is a warning: held at minor; any other kind is a defect (no kind).
    const duplicates = finding.kind === 'duplicates-existing'
    const entry = {
      axis: AXES[i],
      file: finding.file.trim(),
      line: finding.line,
      claim: finding.claim.trim(),
      evidence: finding.evidence.trim(),
      severity: duplicates ? 'minor' : finding.severity,
      ...(duplicates ? { kind: 'duplicates-existing' } : {}),
    }
    const at = anchorIndex.get(anchor)
    if (at === undefined) {
      anchorIndex.set(anchor, deduped.length)
      deduped.push(entry)
    } else if (SEVERITY_RANK[entry.severity] < SEVERITY_RANK[deduped[at].severity]) {
      deduped[at] = entry
    }
  }
}

const candidates = deduped
  .map((finding, index) => ({ finding, index }))
  .sort((a, b) => SEVERITY_RANK[a.finding.severity] - SEVERITY_RANK[b.finding.severity] || a.index - b.index)
  .map((entry) => entry.finding)

const overflow = candidates.splice(MAX_VERIFIED_FINDINGS)
let unverifiedOverflow = overflow.length

log(`Reduced: ${mappedCount} mapped → ${deduped.length} well-formed and deduped, ${candidates.length} to verify, ${overflow.length} over the cap`)

phase('Verify')

// One (finding, vote) pair per sceptic, batched so at most BATCH agents run at once —
// the contract's maxWidth honoured by construction.
const pairs = candidates.flatMap((finding, findingIndex) =>
  Array.from({ length: VOTES }, (_, voteIndex) => ({ finding, findingIndex, voteIndex })),
)
const votes = []
for (let start = 0; start < pairs.length; start += BATCH) {
  const batch = pairs.slice(start, start + BATCH)
  const results = await parallel(
    batch.map((pair) => () =>
      agent(
        `You are sceptic ${pair.voteIndex + 1} of ${VOTES}, verifying one code-review finding. ` +
          `Your goal is the OPPOSITE of the reviewer's: try to REFUTE the finding. It stands only if it survives your attack.\n\n` +
          `${diffInstruction}\n\n` +
          `The finding, from the ${pair.finding.axis} axis:\n${JSON.stringify(pair.finding, null, 2)}\n\n` +
          `Check the claim against the actual diff and repo. Refute it if the defect is not real, ` +
          `not introduced by this change, not at the stated location, or the evidence does not hold. ` +
          (pair.finding.kind === 'duplicates-existing'
            ? `This finding says new code duplicates existing code: refute it unless the existing symbol named in the evidence exists at that path and already does what the new code does. ` +
              (reuse === null ? '' : `The plan's Reuse section:\n${reuse}\n`)
            : '') +
          `When genuinely uncertain, refute.`,
        { label: `verify:${pair.findingIndex + 1}/${candidates.length} vote ${pair.voteIndex + 1}`, phase: 'Verify', schema: voteShape, agentType: 'nerdway:review-sceptic' },
      ),
    ),
  )
  votes.push(...results)
}

const verified = []
let rejected = 0
for (let findingIndex = 0; findingIndex < candidates.length; findingIndex++) {
  const cast = votes
    .slice(findingIndex * VOTES, (findingIndex + 1) * VOTES)
    .filter((vote) => vote !== null && typeof vote.refuted === 'boolean')
  if (cast.length < REJECT_AT) {
    unverifiedOverflow++
    gaps.push(`finding ${candidates[findingIndex].file}:${candidates[findingIndex].line} got ${cast.length} of ${VOTES} votes — dropped unverified, never passed by default`)
    continue
  }
  const refutations = cast.filter((vote) => vote.refuted).length
  const fullVote = cast.length === VOTES
  if (refutations >= REJECT_AT) {
    rejected++
    if (!fullVote) {
      gaps.push(`finding ${candidates[findingIndex].file}:${candidates[findingIndex].line} rejected on ${cast.length} of ${VOTES} votes`)
    }
    continue
  }
  if (!fullVote) {
    gaps.push(`finding ${candidates[findingIndex].file}:${candidates[findingIndex].line} verified on ${cast.length} of ${VOTES} votes — confidence capped at medium`)
  }
  verified.push({ ...candidates[findingIndex], confidence: fullVote && refutations === 0 ? 'high' : 'medium' })
}

log(`Verified: ${verified.length} stand, ${rejected} rejected, ${unverifiedOverflow} unverified`)

const collisionsByAnchor = new Map()
for (const finding of verified) {
  const anchor = `${finding.file}:${finding.line}`
  const group = collisionsByAnchor.get(anchor)
  if (group === undefined) {
    collisionsByAnchor.set(anchor, { file: finding.file, line: finding.line, findings: [finding] })
  } else {
    group.findings.push(finding)
  }
}
const collisions = [...collisionsByAnchor.values()].filter((group) => new Set(group.findings.map((f) => f.axis)).size > 1)

const judgments = []
if (collisions.length > 0) {
  phase('Judge')
  log(`Judging ${collisions.length} axis conflicts`)
  for (let start = 0; start < collisions.length; start += BATCH) {
    const batch = collisions.slice(start, start + BATCH)
    const results = await parallel(
      batch.map((collision) => () => {
        const axes = collision.findings.map((f) => f.axis)
        return agent(
          `You judge one axis conflict of a four-axis code review of \`${range}\`. ` +
            `These findings survived adversarial verification on different axes and share the anchor ${collision.file}:${collision.line}:\n` +
            `${JSON.stringify(collision.findings, null, 2)}\n\n` +
            `Decide whether they ask for contradictory changes. Answer prevails with one of ${axes.join(', ')} when that finding takes precedence and the others are set aside, ` +
            `or with both when the findings are compatible and every one of them stays.` +
            (axes.includes('security')
              ? ` A security finding is never set aside: answer security or both — any other verdict is discarded and every finding stays.`
              : ''),
          {
            label: `judge:${collision.file}:${collision.line}`,
            phase: 'Judge',
            schema: {
              type: 'object',
              properties: {
                prevails: { type: 'string', enum: [...axes, 'both'], description: 'The axis whose finding takes precedence, or both' },
                reason: { type: 'string', description: 'Why — one or two sentences a reader can check' },
              },
              required: ['prevails', 'reason'],
            },
            agentType: 'nerdway:review-judge',
          },
        )
      }),
    )
    judgments.push(...results)
  }
}

const conflicts = []
const overruled = new Set()
collisions.forEach((collision, index) => {
  const axes = collision.findings.map((f) => f.axis)
  const judgment = judgments[index]
  const prevails = judgment ? judgment.prevails : undefined
  const reason = judgment ? judgment.reason : undefined
  const validVerdict = prevails === 'both' || axes.includes(prevails)
  if (!validVerdict || typeof reason !== 'string' || reason.trim().length === 0) {
    gaps.push(`conflict at ${collision.file}:${collision.line} got no valid judge verdict — all ${collision.findings.length} findings kept, nothing resolved silently`)
    return
  }
  if (axes.includes('security') && prevails !== 'security' && prevails !== 'both') {
    gaps.push(`conflict at ${collision.file}:${collision.line}: verdict ${prevails} would overrule a security finding — all ${collision.findings.length} findings kept`)
    return
  }
  const losers = prevails === 'both' ? [] : collision.findings.filter((f) => f.axis !== prevails)
  for (const loser of losers) overruled.add(loser)
  conflicts.push({ file: collision.file, line: collision.line, axes, prevails, reason: reason.trim(), overruled: losers })
})
const findings = verified.filter((f) => !overruled.has(f))

const stats = { mapped: mappedCount, verified: findings.length, rejected, unverifiedOverflow, overruled: overruled.size }
if (collisions.length > 0) log(`Judged: ${conflicts.length} of ${collisions.length} conflicts resolved, ${overruled.size} findings overruled`)

phase('Synthesize')

// The synthesizer writes ONLY the summary; the findings list is assembled verbatim by the
// reducer, so no model can mutate or add a finding after verification.
const synthesis = await agent(
  `Write the one-paragraph summary of a four-axis code review of \`${range}\`. ` +
    `Say what was covered (axes: ${AXES.join(', ')}) and whether the change is ready to merge.\n\n` +
    `Verified findings (the only ones that survived adversarial verification and, where axes collided, the judge):\n${JSON.stringify(findings, null, 2)}\n\n` +
    `Stats: ${JSON.stringify(stats)}\n\n` +
    `Do not restate the findings as a list — they travel separately. Judge readiness from their severity and the stats.`,
  { label: 'synthesize:summary', phase: 'Synthesize', schema: summaryShape, agentType: 'nerdway:review-synthesizer' },
)

let summary
if (synthesis === null) {
  gaps.push('synthesizer failed: summary is a deterministic fallback, not a model judgement')
  summary = `Four-axis review of ${range}: ${stats.verified} verified findings (${stats.rejected} rejected, ${stats.unverifiedOverflow} unverified).`
} else {
  summary = synthesis.summary
}

const reviewFindings = { summary, findings, stats, conflicts }

for (const field of SCHEMA_ReviewFindings.required) {
  const value = reviewFindings[field]
  if (value === undefined || value === null || (typeof value === 'string' && value.trim().length === 0)) {
    gaps.push(`ReviewFindings.${field} is empty — the run is incomplete`)
  }
}
for (const finding of findings) {
  for (const field of FINDING_REQUIRED) {
    if (finding[field] === undefined || finding[field] === null) {
      gaps.push(`finding ${finding.file}:${finding.line} is missing ${field} — the run is incomplete`)
    }
  }
}

return { reviewFindings, gaps }
