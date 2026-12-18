import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const RUNNER = join(import.meta.dirname, "island-reduce.ts");

function run(args: string[], input: unknown) {
  const result = spawnSync(process.execPath, [RUNNER, ...args], { input: JSON.stringify(input), encoding: "utf8" });
  return { status: result.status, output: result.stdout.length > 0 ? JSON.parse(result.stdout) : null };
}

const spec = { axis: "spec-compliance", file: "h.ts", line: 3, claim: "add", evidence: "e", severity: "major", confidence: "high" };
const security = { ...spec, axis: "security", claim: "drop" };
const other = { ...spec, file: "i.ts", line: 9 };
const stats = { mapped: 3, verified: 3, rejected: 0, unverifiedOverflow: 0 };

test("review conflicts reads the verdicts output and lists the anchor collisions", () => {
  const { status, output } = run(["review", "conflicts"], { verified: [spec, other, security], stats, gaps: [] });

  assert.equal(status, 0);
  assert.deepEqual(output, { conflicts: [{ file: "h.ts", line: 3, findings: [spec, security] }] });
});

test("review judgments applies the verdicts and returns the final findings, conflicts and stats", () => {
  const { status, output } = run(["review", "judgments"], {
    verified: [spec, other, security],
    stats,
    judgments: [{ prevails: "security", reason: "the change leaks a token" }],
  });

  assert.equal(status, 0);
  assert.deepEqual(output.findings, [other, security]);
  assert.deepEqual(output.conflicts, [
    { file: "h.ts", line: 3, axes: ["spec-compliance", "security"], prevails: "security", reason: "the change leaks a token", overruled: [spec] },
  ]);
  assert.deepEqual(output.stats, { ...stats, verified: 2, overruled: 1 });
  assert.deepEqual(output.gaps, []);
});

test("review judgments keeps a security finding the verdict would overrule and reports it in gaps", () => {
  const { status, output } = run(["review", "judgments"], {
    verified: [spec, other, security],
    stats,
    judgments: [{ prevails: "spec-compliance", reason: "the flag was asked for" }],
  });

  assert.equal(status, 0);
  assert.deepEqual(output.findings, [spec, other, security]);
  assert.deepEqual(output.conflicts, []);
  assert.deepEqual(output.stats, { ...stats, verified: 3, overruled: 0 });
  assert.deepEqual(output.gaps, [
    "conflict at h.ts:3: verdict spec-compliance would overrule a security finding — all 2 findings kept",
  ]);
});

test("review judgments with no conflicts still stamps overruled zero", () => {
  const { status, output } = run(["review", "judgments"], { verified: [other], stats: { ...stats, verified: 1 }, judgments: [] });

  assert.equal(status, 0);
  assert.deepEqual(output.stats, { ...stats, verified: 1, overruled: 0 });
  assert.deepEqual(output.conflicts, []);
});

test("review judgments rejects input without a judgments array", () => {
  const { status, output } = run(["review", "judgments"], { verified: [], stats });

  assert.equal(status, 1);
  assert.match(output.error, /judgments/);
});

test("plan carries the gatherer's reuse candidates, capped by --max-reuse-chars", () => {
  const gatherers = {
    repoFacts: { repoLayout: "scripts/", commands: ["node --test"], reuseCandidates: ["scripts/lib/a.ts: one, two", "scripts/lib/b.ts: three, four, five, six, seven, eight"] },
    conventions: { items: ["ADR-0003: contract first"] },
    priorPlans: { items: [] },
    trackerRelations: { items: [] },
    vault: null,
  };
  const full = run(["plan"], gatherers);
  assert.equal(full.status, 0);
  assert.deepEqual(full.output.planContext.reuseCandidates, gatherers.repoFacts.reuseCandidates);
  const capped = run(["plan", "--max-reuse-chars", "75"], gatherers);
  assert.deepEqual(capped.output.planContext.reuseCandidates, ["scripts/lib/a.ts: one, two", "+1 more file(s) not listed (cap 75 characters)"]);
});

test("plan reports a conventions return that names no sources in gaps", () => {
  const gatherers = (items: string[]) => ({
    repoFacts: { repoLayout: "scripts/", commands: ["node --test"] },
    conventions: { items },
    priorPlans: { items: [] },
    trackerRelations: { items: [] },
    vault: { slug: "slug", decisions: ["d"], activeContext: "", relatedPages: [] },
  });
  const named = run(["plan"], gatherers(["sources: read AGENTS.md; not found: CONTRIBUTING.md", "AGENTS.md: run make check"]));
  assert.equal(named.status, 0);
  assert.deepEqual(named.output.gaps, []);
  const unnamed = run(["plan"], gatherers(["AGENTS.md: run make check"]));
  assert.deepEqual(unnamed.output.gaps, [
    "conventions gatherer named no sources: which rule files, glossary and ADR folder it read is unknown",
  ]);
});

test("review candidates names the rule files the repo-standards mapper read", () => {
  const { status, output } = run(["review", "candidates"], [
    { findings: [] },
    { findings: [], rulesFrom: ["AGENTS.md"] },
    { findings: [] },
    { findings: [] },
  ]);

  assert.equal(status, 0);
  assert.deepEqual(output.gaps, ["repo-standards rules read from: AGENTS.md"]);
});
