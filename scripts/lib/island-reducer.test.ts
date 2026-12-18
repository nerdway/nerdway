import { test } from "node:test";
import assert from "node:assert/strict";

import { reducePlanContext } from "./island-reducer.ts";

test("plan happy path reduces five gatherers into typed context with zero gaps", () => {
  const result = reducePlanContext(
    {
      repoFacts: {
        repoLayout: "scripts/ holds the tooling, workflows/ the islands",
        commands: ["node --test 'scripts/**/*.test.ts'"],
      },
      conventions: { items: ["sources: read CONTEXT.md, docs/adr/ (29 ADRs); not found: AGENTS.md", "ADR-0003: contract first", "CONTEXT.md: no code comments", "commits: Polish noun form"] },
      priorPlans: { items: ["docs/plans/demo-311.md — dual manifests"] },
      trackerRelations: { items: ["DEMO-311 (Done): Cursor packaging — the base this builds on"] },
      vault: {
        slug: "nerdway",
        decisions: ["2026-09-14 — Cursor reducer lives in scripts/lib/island-reducer.ts"],
        activeContext: "DEMO-331 in flight",
        relatedPages: ["example-person", "nerdbrain"],
      },
    },
    { maxRelatedPages: 3, maxPriorArt: 10 },
  );

  assert.deepEqual(result.gaps, []);
  assert.equal(result.planContext.repoLayout, "scripts/ holds the tooling, workflows/ the islands");
  assert.deepEqual(result.planContext.commands, ["node --test 'scripts/**/*.test.ts'"]);
  assert.deepEqual(result.planContext.conventions, [
    "sources: read CONTEXT.md, docs/adr/ (29 ADRs); not found: AGENTS.md",
    "ADR-0003: contract first",
    "CONTEXT.md: no code comments",
    "commits: Polish noun form",
  ]);
  assert.deepEqual(result.planContext.priorArt, [
    "docs/plans/demo-311.md — dual manifests",
    "DEMO-311 (Done): Cursor packaging — the base this builds on",
  ]);
  assert.deepEqual(result.planContext.stats, {
    gatherers: [
      { source: "repo-layout", returned: 1, unique: 1 },
      { source: "conventions", returned: 4, unique: 4 },
      { source: "prior-plans", returned: 1, unique: 1 },
      { source: "tracker-relations", returned: 1, unique: 1 },
      { source: "vault", returned: 3, unique: 3 },
    ],
    duplicatesDropped: 0,
    gapsCount: 0,
  });
  assert.deepEqual(result.projectContext, {
    slug: "nerdway",
    decisions: ["2026-09-14 — Cursor reducer lives in scripts/lib/island-reducer.ts"],
    activeContext: "DEMO-331 in flight",
    relatedPages: ["example-person", "nerdbrain"],
  });
});

test("duplicates are dropped and attributed to the first contributing gatherer", () => {
  const result = reducePlanContext(
    {
      repoFacts: { repoLayout: "layout", commands: [] },
      conventions: { items: ["shared rule", "ADR rule", "sources: read docs/adr/"] },
      priorPlans: { items: ["plans entry", "shared prior"] },
      trackerRelations: { items: ["shared prior", "tracker entry"] },
      vault: {
        slug: "slug",
        decisions: ["decision"],
        activeContext: "active",
        relatedPages: [],
      },
    },
    { maxRelatedPages: 3, maxPriorArt: 10 },
  );

  assert.deepEqual(result.planContext.priorArt, ["plans entry", "shared prior", "tracker entry"]);
  assert.deepEqual(
    result.planContext.stats.gatherers.map((row) => ({ source: row.source, returned: row.returned, unique: row.unique })),
    [
      { source: "repo-layout", returned: 0, unique: 0 },
      { source: "conventions", returned: 3, unique: 3 },
      { source: "prior-plans", returned: 2, unique: 2 },
      { source: "tracker-relations", returned: 2, unique: 1 },
      { source: "vault", returned: 1, unique: 1 },
    ],
  );
  assert.equal(result.planContext.stats.duplicatesDropped, 1);
  assert.deepEqual(result.gaps, []);
});

test("blank and non-string items are dropped before the returned count", () => {
  const result = reducePlanContext(
    {
      repoFacts: { repoLayout: "layout", commands: [] },
      conventions: { items: ["", "   ", "real", 42 as unknown as string] },
      priorPlans: { items: [] },
      trackerRelations: { items: [] },
      vault: null,
    },
    { maxRelatedPages: 3, maxPriorArt: 10 },
  );

  assert.deepEqual(result.planContext.conventions, ["real"]);
  const conventions = result.planContext.stats.gatherers.find((row) => row.source === "conventions");
  assert.equal(conventions?.returned, 1);
  assert.equal(conventions?.unique, 1);
});

test("prior art is capped at maxPriorArt across both sources", () => {
  const result = reducePlanContext(
    {
      repoFacts: { repoLayout: "layout", commands: [] },
      conventions: { items: [] },
      priorPlans: { items: ["p1", "p2", "p3"] },
      trackerRelations: { items: ["t1", "t2"] },
      vault: null,
    },
    { maxRelatedPages: 3, maxPriorArt: 4 },
  );

  assert.deepEqual(result.planContext.priorArt, ["p1", "p2", "p3", "t1"]);
  const tracker = result.planContext.stats.gatherers.find((row) => row.source === "tracker-relations");
  assert.equal(tracker?.returned, 2);
  assert.equal(tracker?.unique, 1);
  assert.equal(result.planContext.stats.duplicatesDropped, 1);
});

test("related pages are capped at maxRelatedPages", () => {
  const result = reducePlanContext(
    {
      repoFacts: { repoLayout: "layout", commands: [] },
      conventions: { items: [] },
      priorPlans: { items: [] },
      trackerRelations: { items: [] },
      vault: {
        slug: "slug",
        decisions: ["one decision"],
        activeContext: "active",
        relatedPages: ["r1", "r2", "r3", "r4", "r5"],
      },
    },
    { maxRelatedPages: 3, maxPriorArt: 10 },
  );

  assert.deepEqual(result.projectContext?.relatedPages, ["r1", "r2", "r3"]);
  const vault = result.planContext.stats.gatherers.find((row) => row.source === "vault");
  assert.equal(vault?.returned, 6);
  assert.equal(vault?.unique, 4);
  assert.equal(result.planContext.stats.duplicatesDropped, 2);
});

test("a failed repo gatherer keeps its zero row and flags every gap", () => {
  const result = reducePlanContext(
    {
      repoFacts: null,
      conventions: { items: ["c", "sources: read CONTRIBUTING.md"] },
      priorPlans: { items: [] },
      trackerRelations: { items: [] },
      vault: null,
    },
    { maxRelatedPages: 3, maxPriorArt: 10 },
  );

  assert.equal(result.planContext.repoLayout, "");
  assert.deepEqual(result.planContext.conventions, ["c", "sources: read CONTRIBUTING.md"]);
  assert.deepEqual(result.projectContext, null);
  assert.deepEqual(result.gaps, [
    "repo-layout gatherer failed: repoLayout and commands are missing",
    "PlanContext.repoLayout is empty — degrade to the sequential context read for that part",
    "vault gatherer failed (vault unreachable or no entity page): ProjectContext is absent",
  ]);
  assert.equal(result.planContext.stats.gapsCount, 3);
  const repoRow = result.planContext.stats.gatherers.find((row) => row.source === "repo-layout");
  assert.deepEqual(repoRow, { source: "repo-layout", returned: 0, unique: 0 });
});

test("incomplete project context becomes null with a partial-context gap", () => {
  const result = reducePlanContext(
    {
      repoFacts: { repoLayout: "layout", commands: ["cmd"] },
      conventions: { items: ["c", "sources: read CONTRIBUTING.md"] },
      priorPlans: { items: [] },
      trackerRelations: { items: [] },
      vault: { slug: "slug", decisions: [], activeContext: "", relatedPages: [] },
    },
    { maxRelatedPages: 3, maxPriorArt: 10 },
  );

  assert.equal(result.projectContext, null);
  assert.deepEqual(result.gaps, ["ProjectContext incomplete (decisions empty) — treat vault context as partial"]);
});

test("a failed tracker-relations gatherer contributes only its own gap", () => {
  const result = reducePlanContext(
    {
      repoFacts: { repoLayout: "layout", commands: ["cmd"] },
      conventions: { items: ["c", "sources: read CONTRIBUTING.md"] },
      priorPlans: { items: ["p"] },
      trackerRelations: null,
      vault: { slug: "slug", decisions: ["d"], activeContext: "active", relatedPages: [] },
    },
    { maxRelatedPages: 3, maxPriorArt: 10 },
  );

  assert.deepEqual(result.gaps, ["tracker-relations gatherer failed: related issues are missing"]);
  assert.ok(result.projectContext !== null);
});

const planOutput = (reuseCandidates?: unknown) => ({
  repoFacts: { repoLayout: "scripts/", commands: ["node --test"], ...(reuseCandidates === undefined ? {} : { reuseCandidates }) },
  conventions: { items: ["ADR-0003: contract first"] },
  priorPlans: { items: [] },
  trackerRelations: { items: [] },
  vault: null,
});

test("reuse candidates from the repo-layout gatherer are trimmed, deduped and kept outside the stats", () => {
  const result = reducePlanContext(planOutput([" scripts/lib/a.ts: one ", "scripts/lib/a.ts: one", "", 7, "scripts/lib/b.ts: two"]), { maxRelatedPages: 3, maxPriorArt: 10 });
  assert.deepEqual(result.planContext.reuseCandidates, ["scripts/lib/a.ts: one", "scripts/lib/b.ts: two"]);
  assert.deepEqual(result.planContext.stats.gatherers[0], { source: "repo-layout", returned: 1, unique: 1 });
});

test("reuse candidates are capped at maxReuseChars with a note inside the cap", () => {
  const lines = Array.from({ length: 40 }, (_, i) => `src/file${i}.ts: alpha, beta, gamma`);
  const result = reducePlanContext(planOutput(lines), { maxRelatedPages: 3, maxPriorArt: 10, maxReuseChars: 200 });
  const kept = result.planContext.reuseCandidates ?? [];
  assert.ok(kept.join("\n").length <= 200);
  assert.match(kept[kept.length - 1], /more file\(s\) not listed \(cap 200 characters\)/);
  const defaults = reducePlanContext(planOutput(lines), { maxRelatedPages: 3, maxPriorArt: 10 });
  assert.ok((defaults.planContext.reuseCandidates ?? []).join("\n").length <= 2000);
});

test("a plan context without listed reuse candidates carries no reuseCandidates field", () => {
  assert.equal("reuseCandidates" in reducePlanContext(planOutput(), { maxRelatedPages: 3, maxPriorArt: 10 }).planContext, false);
  assert.equal("reuseCandidates" in reducePlanContext(planOutput([]), { maxRelatedPages: 3, maxPriorArt: 10 }).planContext, false);
});

const conventionsOutput = (conventions: { items: unknown } | null) => ({
  repoFacts: { repoLayout: "layout", commands: ["cmd"] },
  conventions,
  priorPlans: { items: [] },
  trackerRelations: { items: [] },
  vault: { slug: "slug", decisions: ["d"], activeContext: "active", relatedPages: [] },
});

test("a conventions return with a sources item keeps it and reports no gap", () => {
  const result = reducePlanContext(
    conventionsOutput({
      items: [
        "sources: read CONTRIBUTING.md, doc/adr/ (2 ADRs); not found: AGENTS.md, CLAUDE.md, a glossary file",
        "CONTRIBUTING.md: every change has a test",
        "doc/adr/0002-use-postgres.md: Postgres is the only store",
      ],
    }),
    { maxRelatedPages: 3, maxPriorArt: 10 },
  );

  assert.deepEqual(result.gaps, []);
  assert.equal(result.planContext.conventions[0], "sources: read CONTRIBUTING.md, doc/adr/ (2 ADRs); not found: AGENTS.md, CLAUDE.md, a glossary file");
  assert.equal(result.planContext.conventions.length, 3);
});

test("a conventions return without a sources item gets a gap saying where it looked is unknown", () => {
  const result = reducePlanContext(conventionsOutput({ items: ["CONTRIBUTING.md: every change has a test"] }), {
    maxRelatedPages: 3,
    maxPriorArt: 10,
  });

  assert.deepEqual(result.gaps, [
    "conventions gatherer named no sources: which rule files, glossary and ADR folder it read is unknown",
  ]);
  assert.equal(result.planContext.stats.gapsCount, 1);
});

test("a failed conventions gatherer reports one gap that names no fixed file", () => {
  const result = reducePlanContext(conventionsOutput(null), { maxRelatedPages: 3, maxPriorArt: 10 });

  assert.deepEqual(result.gaps, [
    "conventions gatherer failed: the repo's rule files, glossary and ADR constraints are missing",
    "PlanContext.conventions is empty — degrade to the sequential context read for that part",
  ]);
});
