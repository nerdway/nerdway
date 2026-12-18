import { DEFAULT_MAX_CHARS, capLines } from "./reuse-candidates.ts";

export interface PlanLimits {
  maxRelatedPages: number;
  maxPriorArt: number;
  // Character cap of PlanContext.reuseCandidates; DEFAULT_MAX_CHARS when absent.
  maxReuseChars?: number;
}

export interface GathererStats {
  source: string;
  returned: number;
  unique: number;
}

export interface PlanStats {
  gatherers: GathererStats[];
  duplicatesDropped: number;
  gapsCount: number;
}

export interface PlanContext {
  repoLayout: string;
  conventions: string[];
  priorArt: string[];
  commands: string[];
  reuseCandidates?: string[];
  stats?: PlanStats;
}

export interface ProjectContext {
  slug: string;
  decisions: string[];
  activeContext: string;
  relatedPages: string[];
}

export interface StringList {
  items?: unknown;
}

export interface RepoFacts {
  repoLayout?: unknown;
  commands?: unknown;
  reuseCandidates?: unknown;
}

export interface VaultOutput {
  slug?: unknown;
  decisions?: unknown;
  activeContext?: unknown;
  relatedPages?: unknown;
}

export interface PlanGathererOutput {
  repoFacts: RepoFacts | null;
  conventions: StringList | null;
  priorPlans: StringList | null;
  trackerRelations: StringList | null;
  vault: VaultOutput | null;
}

export interface PlanReduceResult {
  planContext: PlanContext & { stats: PlanStats };
  projectContext: ProjectContext | null;
  gaps: string[];
}

const PLAN_SOURCES = ["repo-layout", "conventions", "prior-plans", "tracker-relations", "vault"] as const;

const PLAN_CONTEXT_REQUIRED: ReadonlyArray<keyof PlanContext> = ["repoLayout", "conventions"];

const PROJECT_CONTEXT_REQUIRED: ReadonlyArray<keyof ProjectContext> = ["slug", "decisions"];

// The conventions gatherer reads the repository's own rule files, glossary and ADR
// folder, and says in one item, starting with "sources:", what it read and what it
// looked for and did not find. These lines equal the ones of workflows/plan-context-fanout.js
// (scripts/island-prompts.test.ts holds them equal).
const CONVENTIONS_FAILED_GAP = "conventions gatherer failed: the repo's rule files, glossary and ADR constraints are missing";
const CONVENTIONS_NO_SOURCES_GAP = "conventions gatherer named no sources: which rule files, glossary and ADR folder it read is unknown";

function isSourcesItem(item: unknown): boolean {
  return typeof item === "string" && item.trim().startsWith("sources:");
}

function asStringList(items: unknown): unknown[] {
  return Array.isArray(items) ? items : [];
}

function missingRequired<T extends object>(required: ReadonlyArray<keyof T>, value: T): string[] {
  return required.filter((field) => {
    const v = value[field];
    if (v === undefined || v === null) return true;
    if (typeof v === "string") return v.trim().length === 0;
    if (Array.isArray(v)) return v.length === 0;
    return false;
  }) as string[];
}

export function reducePlanContext(output: PlanGathererOutput, limits: PlanLimits): PlanReduceResult {
  const gaps: string[] = [];
  const tally = new Map<string, GathererStats>(PLAN_SOURCES.map((source) => [source, { source, returned: 0, unique: 0 }]));

  function reduce(entries: Array<{ source: string; items: unknown }>, limit?: number): string[] {
    const seen = new Set<string>();
    const values: string[] = [];
    const owners: GathererStats[] = [];
    for (const entry of entries) {
      const row = tally.get(entry.source);
      if (row === undefined) continue;
      for (const item of asStringList(entry.items)) {
        if (typeof item !== "string") continue;
        const trimmed = item.trim();
        if (trimmed.length === 0) continue;
        row.returned++;
        if (seen.has(trimmed)) continue;
        seen.add(trimmed);
        values.push(trimmed);
        owners.push(row);
      }
    }
    const kept = limit === undefined ? values : values.slice(0, limit);
    for (const row of owners.slice(0, kept.length)) row.unique++;
    return kept;
  }

  const { repoFacts, conventions, priorPlans, trackerRelations, vault } = output;

  if (repoFacts === null) gaps.push("repo-layout gatherer failed: repoLayout and commands are missing");
  if (conventions === null) {
    gaps.push(CONVENTIONS_FAILED_GAP);
  } else if (!asStringList(conventions.items).some(isSourcesItem)) {
    gaps.push(CONVENTIONS_NO_SOURCES_GAP);
  }
  if (priorPlans === null) gaps.push("prior-plans gatherer failed: docs/plans precedents are missing");
  if (trackerRelations === null) gaps.push("tracker-relations gatherer failed: related issues are missing");

  const planContext: PlanContext = {
    repoLayout: repoFacts !== null && typeof repoFacts.repoLayout === "string" ? repoFacts.repoLayout.trim() : "",
    conventions: reduce([{ source: "conventions", items: conventions !== null ? conventions.items : [] }]),
    priorArt: reduce(
      [
        { source: "prior-plans", items: priorPlans !== null ? priorPlans.items : [] },
        { source: "tracker-relations", items: trackerRelations !== null ? trackerRelations.items : [] },
      ],
      limits.maxPriorArt,
    ),
    commands: reduce([{ source: "repo-layout", items: repoFacts !== null ? repoFacts.commands : [] }]),
  };
  // Reuse candidates (#42): deduped and capped in characters, outside the
  // gatherer stats, and present only when the gatherer listed any.
  const reuseCandidates = capLines(
    [...new Set(asStringList(repoFacts?.reuseCandidates).filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter((item) => item.length > 0))],
    limits.maxReuseChars ?? DEFAULT_MAX_CHARS,
  );
  if (reuseCandidates.length > 0) planContext.reuseCandidates = reuseCandidates;
  for (const field of missingRequired(PLAN_CONTEXT_REQUIRED, planContext)) {
    gaps.push(`PlanContext.${field} is empty — degrade to the sequential context read for that part`);
  }

  let projectContext: ProjectContext | null = null;
  if (vault === null) {
    gaps.push("vault gatherer failed (vault unreachable or no entity page): ProjectContext is absent");
  } else {
    const candidate: ProjectContext = {
      slug: typeof vault.slug === "string" ? vault.slug.trim() : "",
      decisions: reduce([{ source: "vault", items: vault.decisions }]),
      activeContext: typeof vault.activeContext === "string" ? vault.activeContext.trim() : "",
      relatedPages: reduce([{ source: "vault", items: vault.relatedPages }], limits.maxRelatedPages),
    };
    const missing = missingRequired(PROJECT_CONTEXT_REQUIRED, candidate);
    if (missing.length > 0) {
      gaps.push(`ProjectContext incomplete (${missing.join(", ")} empty) — treat vault context as partial`);
    } else {
      projectContext = candidate;
    }
  }

  const gatherers = [...tally.values()];
  planContext.stats = {
    gatherers,
    duplicatesDropped: gatherers.reduce((total, row) => total + row.returned - row.unique, 0),
    gapsCount: gaps.length,
  };

  return { planContext, projectContext, gaps };
}

export const REVIEW_AXES = ["spec-compliance", "repo-standards", "correctness-regressions", "security"] as const;
export type ReviewAxis = (typeof REVIEW_AXES)[number];

export const SEVERITIES = ["critical", "major", "minor"] as const;
export type Severity = (typeof SEVERITIES)[number];

// A finding without a kind is a defect. duplicates-existing (#42) is a warning:
// the reducer holds its severity at minor.
export const DUPLICATES_EXISTING = "duplicates-existing";
export type FindingKind = "defect" | typeof DUPLICATES_EXISTING;

const SEVERITY_RANK: Record<Severity, number> = { critical: 0, major: 1, minor: 2 };

export interface MappedFinding {
  file?: unknown;
  line?: unknown;
  claim?: unknown;
  evidence?: unknown;
  severity?: unknown;
  kind?: unknown;
}

export interface CandidateFinding {
  axis: ReviewAxis;
  file: string;
  line: number;
  claim: string;
  evidence: string;
  severity: Severity;
  kind?: typeof DUPLICATES_EXISTING;
}

export interface Vote {
  refuted: unknown;
  justification?: unknown;
}

export interface VerifiedFinding extends CandidateFinding {
  confidence: "high" | "medium";
}

export interface ReviewLimits {
  votes: number;
  rejectAt: number;
  maxVerifiedFindings: number;
}

export interface MappedReduceResult {
  candidates: CandidateFinding[];
  overflow: CandidateFinding[];
  mappedCount: number;
  gaps: string[];
}

export interface VerdictsReduceInput {
  mappedCount: number;
  overflowCount: number;
}

export interface VerdictsReduceResult {
  verified: VerifiedFinding[];
  stats: ReviewStats;
  gaps: string[];
}

function isWellFormed(finding: MappedFinding): finding is MappedFinding & {
  file: string;
  line: number;
  claim: string;
  evidence: string;
  severity: Severity;
} {
  if (typeof finding !== "object" || finding === null) return false;
  if (typeof finding.file !== "string" || finding.file.trim().length === 0) return false;
  if (!Number.isInteger(finding.line)) return false;
  if (typeof finding.claim !== "string" || finding.claim.trim().length === 0) return false;
  if (typeof finding.evidence !== "string" || finding.evidence.trim().length === 0) return false;
  return SEVERITIES.includes(finding.severity as Severity);
}

// The repo-standards mapper reads the repository's own rule files before the built-in
// baseline and returns them as rulesFrom; the run reports where it looked in one line
// of gaps. These literals equal the ones of workflows/review-verify.js
// (scripts/island-prompts.test.ts holds them equal).
const RULES_READ_FROM = "repo-standards rules read from: ";
const RULES_NOT_FOUND =
  "repo-standards found no rule file (looked for: the glossary's ## Standards, CONTRIBUTING.md, AGENTS.md, CLAUDE.md, an ADR folder): built-in baseline used";
const RULES_NOT_NAMED = "repo-standards mapper did not name its rule sources";

function ruleSourceLine(rulesFrom: unknown): string {
  if (!Array.isArray(rulesFrom)) return RULES_NOT_NAMED;
  const sources = [
    ...new Set(rulesFrom.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter((item) => item.length > 0)),
  ];
  return sources.length === 0 ? RULES_NOT_FOUND : RULES_READ_FROM + sources.join(", ");
}

export function reduceMappedFindings(
  mapped: unknown[],
  axes: ReadonlyArray<ReviewAxis>,
  limits: ReviewLimits,
): MappedReduceResult {
  const gaps: string[] = [];
  let mappedCount = 0;
  const deduped: CandidateFinding[] = [];
  const anchorIndex = new Map<string, number>();

  for (let i = 0; i < axes.length; i++) {
    const axis = axes[i];
    const result = mapped[i];
    if (result === null || typeof result !== "object") {
      gaps.push(`${axis} mapper failed: the axis is missing from this run`);
      continue;
    }
    if (axis === "repo-standards") gaps.push(ruleSourceLine((result as { rulesFrom?: unknown }).rulesFrom));
    const findings = (result as { findings?: unknown }).findings;
    if (!Array.isArray(findings)) continue;
    mappedCount += findings.length;
    for (const finding of findings as MappedFinding[]) {
      if (!isWellFormed(finding)) continue;
      const anchor = `${axis}|${finding.file.trim()}:${finding.line}`;
      const duplicates = finding.kind === DUPLICATES_EXISTING;
      const entry: CandidateFinding = {
        axis,
        file: finding.file.trim(),
        line: finding.line,
        claim: finding.claim.trim(),
        evidence: finding.evidence.trim(),
        severity: duplicates ? "minor" : finding.severity,
        ...(duplicates ? { kind: DUPLICATES_EXISTING } : {}),
      };
      const at = anchorIndex.get(anchor);
      if (at === undefined) {
        anchorIndex.set(anchor, deduped.length);
        deduped.push(entry);
      } else if (SEVERITY_RANK[entry.severity] < SEVERITY_RANK[deduped[at].severity]) {
        deduped[at] = entry;
      }
    }
  }

  const ordered = deduped
    .map((finding, index) => ({ finding, index }))
    .sort((a, b) => SEVERITY_RANK[a.finding.severity] - SEVERITY_RANK[b.finding.severity] || a.index - b.index)
    .map((entry) => entry.finding);

  const candidates = ordered.slice(0, limits.maxVerifiedFindings);
  const overflow = ordered.slice(limits.maxVerifiedFindings);

  return { candidates, overflow, mappedCount, gaps };
}

export interface AnchorCollision {
  file: string;
  line: number;
  findings: VerifiedFinding[];
}

export function findAxisConflicts(verified: VerifiedFinding[]): AnchorCollision[] {
  const byAnchor = new Map<string, AnchorCollision>();
  for (const finding of verified) {
    const anchor = `${finding.file}:${finding.line}`;
    const group = byAnchor.get(anchor);
    if (group === undefined) {
      byAnchor.set(anchor, { file: finding.file, line: finding.line, findings: [finding] });
    } else {
      group.findings.push(finding);
    }
  }
  return [...byAnchor.values()].filter((group) => new Set(group.findings.map((f) => f.axis)).size > 1);
}

export interface Judgment {
  prevails?: unknown;
  reason?: unknown;
}

export interface AxisConflict {
  file: string;
  line: number;
  axes: ReviewAxis[];
  prevails: ReviewAxis | "both";
  reason: string;
  overruled: VerifiedFinding[];
}

export interface ReviewStats {
  mapped: number;
  verified: number;
  rejected: number;
  unverifiedOverflow: number;
}

export interface JudgmentsReduceResult {
  findings: VerifiedFinding[];
  conflicts: AxisConflict[];
  stats: ReviewStats & { overruled: number };
  gaps: string[];
}

export function applyJudgments(
  verified: VerifiedFinding[],
  judgments: Array<Judgment | null>,
  stats: ReviewStats,
): JudgmentsReduceResult {
  const gaps: string[] = [];
  const conflicts: AxisConflict[] = [];
  const overruled = new Set<VerifiedFinding>();

  findAxisConflicts(verified).forEach((collision, index) => {
    const axes = collision.findings.map((f) => f.axis);
    const judgment = judgments[index];
    const prevails = judgment?.prevails;
    const reason = judgment?.reason;
    const validVerdict = prevails === "both" || axes.includes(prevails as ReviewAxis);
    if (!validVerdict || typeof reason !== "string" || reason.trim().length === 0) {
      gaps.push(
        `conflict at ${collision.file}:${collision.line} got no valid judge verdict — all ${collision.findings.length} findings kept, nothing resolved silently`,
      );
      return;
    }
    if (axes.includes("security") && prevails !== "security" && prevails !== "both") {
      gaps.push(
        `conflict at ${collision.file}:${collision.line}: verdict ${prevails} would overrule a security finding — all ${collision.findings.length} findings kept`,
      );
      return;
    }
    const losers = prevails === "both" ? [] : collision.findings.filter((f) => f.axis !== prevails);
    for (const loser of losers) overruled.add(loser);
    conflicts.push({
      file: collision.file,
      line: collision.line,
      axes,
      prevails: prevails as ReviewAxis | "both",
      reason: reason.trim(),
      overruled: losers,
    });
  });

  const findings = verified.filter((f) => !overruled.has(f));
  return {
    findings,
    conflicts,
    stats: { ...stats, verified: findings.length, overruled: overruled.size },
    gaps,
  };
}

export function reduceVerdicts(
  candidates: CandidateFinding[],
  votes: Array<Vote | null>,
  input: VerdictsReduceInput,
  limits: ReviewLimits,
): VerdictsReduceResult {
  const gaps: string[] = [];
  const verified: VerifiedFinding[] = [];
  let rejected = 0;
  let unverifiedOverflow = input.overflowCount;

  for (let findingIndex = 0; findingIndex < candidates.length; findingIndex++) {
    const cast = votes
      .slice(findingIndex * limits.votes, (findingIndex + 1) * limits.votes)
      .filter((vote) => vote !== null && typeof vote.refuted === "boolean");
    if (cast.length < limits.rejectAt) {
      unverifiedOverflow++;
      gaps.push(
        `finding ${candidates[findingIndex].file}:${candidates[findingIndex].line} got ${cast.length} of ${limits.votes} votes — dropped unverified, never passed by default`,
      );
      continue;
    }
    const refutations = cast.filter((vote) => (vote as { refuted: boolean }).refuted).length;
    const fullVote = cast.length === limits.votes;
    if (refutations >= limits.rejectAt) {
      rejected++;
      if (!fullVote) {
        gaps.push(
          `finding ${candidates[findingIndex].file}:${candidates[findingIndex].line} rejected on ${cast.length} of ${limits.votes} votes`,
        );
      }
      continue;
    }
    if (!fullVote) {
      gaps.push(
        `finding ${candidates[findingIndex].file}:${candidates[findingIndex].line} verified on ${cast.length} of ${limits.votes} votes — confidence capped at medium`,
      );
    }
    verified.push({ ...candidates[findingIndex], confidence: fullVote && refutations === 0 ? "high" : "medium" });
  }

  return {
    verified,
    stats: {
      mapped: input.mappedCount,
      verified: verified.length,
      rejected,
      unverifiedOverflow,
    },
    gaps,
  };
}
