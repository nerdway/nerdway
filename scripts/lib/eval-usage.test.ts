import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { buildBaseline, checkBaselineShape, compareToBaseline, median, parseAggregate, summarise, type Baseline } from "./eval-usage.ts";

const fixturePath = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "eval-aggregate", "aggregate-result.json");
const fixture = (): Record<string, any> => JSON.parse(readFileSync(fixturePath, "utf8"));
const meta = { pluginVersion: "0.89.0", model: "default", recordedAt: "2026-11-30" };

function parsed(raw: unknown) {
  const result = parseAggregate(raw);
  assert.ok(result.ok, JSON.stringify(!result.ok && result.errors));
  return result.value;
}

test("the recorded fixture parses: one entry per case, judge cost added to the run cost", () => {
  const run = parsed(fixture());
  assert.equal(run.claudeVersion, "2.1.296");
  assert.equal(run.partial, true);
  assert.equal(run.cases.length, 4);
  const merge = run.cases.find((item) => item.name === "issue-close--merge-fails-stops");
  assert.equal(merge?.arms.with.length, 1);
  assert.ok(Math.abs((merge?.arms.with[0].costUsd ?? 0) - (0.2318 + 0.0026371)) < 0.001);
});

test("an unknown schemaVersion is an error", () => {
  const raw = fixture();
  raw.schemaVersion = 2;
  const result = parseAggregate(raw);
  assert.equal(result.ok, false);
  assert.match(!result.ok ? result.errors[0] : "", /unsupported schemaVersion 2/);
});

test("a run without numeric figures is an error", () => {
  const raw = fixture();
  delete raw.cases[0].arms.with[0].turns;
  assert.equal(parseAggregate(raw).ok, false);
});

test("a run that skipped its paid graders has no verdict and is left out of the medians", () => {
  const summary = summarise(parsed(fixture()));
  assert.equal(summary["issue-workflow--in-progress-gate-todo-no-repo-change"], undefined);
  assert.equal(summary["issue-close--merge-fails-stops"].with.runs, 1);
});

test("medians per case and arm, with and without the plugin", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  const raw = fixture();
  const base = raw.cases[0].arms.with[0];
  raw.cases[0].arms.with = [{ ...base, score: 1, turns: 4 }, { ...base, score: 0.5, turns: 8 }, { ...base, score: 0.75, turns: 6 }];
  raw.cases[0].arms.without = [{ ...base, score: 0.25, turns: 12 }];
  const summary = summarise(parsed(raw))[raw.cases[0].name];
  assert.equal(summary.with.score, 0.75);
  assert.equal(summary.with.turns, 6);
  assert.equal(summary.with.runs, 3);
  assert.equal(summary.without.score, 0.25);
});

test("a partial run is refused as a baseline; a complete one is recorded with its metadata", () => {
  const partial = buildBaseline(parsed(fixture()), meta);
  assert.equal(partial.ok, false);
  assert.match(!partial.ok ? partial.errors[0] : "", /partial \(cost_ceiling\)/);
  const raw = fixture();
  raw.partial = false;
  const baseline = buildBaseline(parsed(raw), meta);
  assert.ok(baseline.ok);
  assert.equal(baseline.value.pluginVersion, "0.89.0");
  assert.equal(baseline.value.claudeVersion, "2.1.296");
  assert.equal(baseline.value.runsPerCase, 3);
  assert.equal(Object.keys(baseline.value.cases).length, 3);
  assert.deepEqual(checkBaselineShape(JSON.parse(JSON.stringify(baseline.value))), []);
});

test("checkBaselineShape names every malformed field", () => {
  assert.deepEqual(checkBaselineShape([]), ["evals-baseline.json must be a JSON object"]);
  assert.deepEqual(
    checkBaselineShape({ schemaVersion: 2, pluginVersion: "", claudeVersion: "x", model: "m", recordedAt: "d", runsPerCase: 0, cases: { a: { with: { runs: 1, score: 2, costUsd: -1, turns: 1, durationSeconds: 1 } } } }),
    ["schemaVersion must be 1", "pluginVersion must be a non-empty string", "runsPerCase must be a positive integer", 'cases["a"].with.score must be a number from 0 to 1', 'cases["a"].with.costUsd must be a number >= 0'],
  );
  assert.deepEqual(checkBaselineShape({ schemaVersion: 1, pluginVersion: "1", claudeVersion: "x", model: "m", recordedAt: "d", runsPerCase: 1, cases: {} }), ["cases must be a non-empty object of case name to arms"]);
});

test("compareToBaseline prints the change per case and arm, new and missing ones too", () => {
  const baseline: Baseline = {
    schemaVersion: 1, pluginVersion: "1", claudeVersion: "x", model: "m", recordedAt: "d", runsPerCase: 3,
    cases: { a: { with: { runs: 3, score: 0.5, costUsd: 0.2, turns: 6, durationSeconds: 40 } }, gone: { with: { runs: 3, score: 1, costUsd: 0.1, turns: 2, durationSeconds: 5 } } },
  };
  const lines = compareToBaseline(baseline, {
    a: { with: { runs: 3, score: 0.75, costUsd: 0.15, turns: 5, durationSeconds: 30 } },
    b: { without: { runs: 3, score: 0.25, costUsd: 0.3, turns: 9, durationSeconds: 60 } },
  });
  assert.deepEqual(lines, [
    "a [with]: score +0.25 (0.5 → 0.75), cost -0.0500 USD, turns -1",
    "b [without]: new, score 0.25, cost $0.3, turns 9",
    "gone [with]: not in this run",
  ]);
});
