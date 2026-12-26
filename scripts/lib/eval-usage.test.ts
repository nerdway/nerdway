import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { checkBaselineShape, compareToBaseline, median, parseAggregate, recordRun, summarise, withoutVerdict, type Baseline } from "./eval-usage.ts";

const fixturePath = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "eval-aggregate", "aggregate-result.json");
const fixture = (): Record<string, any> => JSON.parse(readFileSync(fixturePath, "utf8"));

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
  assert.deepEqual(withoutVerdict(parsed(fixture())), ["issue-workflow--in-progress-gate-todo-no-repo-change [with]"]);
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

const complete = () => ({ ...fixture(), partial: false });
const origin = { pluginVersion: "0.109.1", claudeVersion: "2.1.296", model: "default", recordedAt: "2026-12-25" };
const recordMeta = { pluginVersion: "0.109.1", model: "default", recordedAt: "2026-12-25" };

test("a partial run is refused as a baseline", () => {
  const partial = recordRun(undefined, parsed(fixture()), recordMeta);
  assert.equal(partial.ok, false);
  assert.match(!partial.ok ? partial.errors[0] : "", /partial \(cost_ceiling\)/);
});

test("the first recording holds every scored case, each arm with its own origin", () => {
  const baseline = recordRun(undefined, parsed(complete()), recordMeta);
  assert.ok(baseline.ok);
  assert.equal(baseline.value.runsPerCase, 3);
  assert.equal(Object.keys(baseline.value.cases).length, 3);
  for (const arms of Object.values(baseline.value.cases)) {
    for (const { pluginVersion, claudeVersion, model, recordedAt } of Object.values(arms)) assert.deepEqual({ pluginVersion, claudeVersion, model, recordedAt }, origin);
  }
  assert.deepEqual(checkBaselineShape(JSON.parse(JSON.stringify(baseline.value))), []);
});

test("recording a selection replaces only the arms that ran and keeps everything else", () => {
  const old = { runs: 3, score: 0.5, costUsd: 0.2, turns: 6, durationSeconds: 40 };
  const existing: Baseline = {
    schemaVersion: 1, pluginVersion: "0.89.0", claudeVersion: "2.1.318", model: "default", recordedAt: "2026-12-06", runsPerCase: 3,
    cases: { "issue-close--merge-fails-stops": { with: old, without: old }, "tdd--claim-without-command": { with: old } },
  };
  const before = structuredClone(existing);
  const merged = recordRun(existing, parsed(complete()), recordMeta);
  assert.ok(merged.ok);
  assert.deepEqual(existing, before);
  assert.equal(merged.value.pluginVersion, "0.89.0");
  assert.equal(merged.value.recordedAt, "2026-12-06");
  assert.deepEqual(Object.keys(merged.value.cases), ["issue-close--children-gate-unknown-phase-blocks", "issue-close--gate-passes-with-guide", "issue-close--merge-fails-stops", "tdd--claim-without-command"]);
  assert.deepEqual(merged.value.cases["tdd--claim-without-command"], { with: old });
  assert.deepEqual(merged.value.cases["issue-close--merge-fails-stops"].without, old);
  assert.equal(merged.value.cases["issue-close--merge-fails-stops"].with.pluginVersion, "0.109.1");
  assert.equal(merged.value.cases["issue-close--merge-fails-stops"].with.runs, 1);
  assert.deepEqual(checkBaselineShape(merged.value), []);
});

test("the plugin version comes from the run itself when its results name it", () => {
  assert.equal(parsed(complete()).pluginVersion, "0.63.0");
  const raw: Record<string, any> = complete();
  delete raw.suite;
  assert.equal(parsed(raw).pluginVersion, undefined);
});

test("checkBaselineShape names every malformed field", () => {
  assert.deepEqual(checkBaselineShape([]), ["evals-baseline.json must be a JSON object"]);
  assert.deepEqual(
    checkBaselineShape({ schemaVersion: 2, pluginVersion: "", claudeVersion: "x", model: "m", recordedAt: "d", runsPerCase: 0, cases: { a: { with: { runs: 1, score: 2, costUsd: -1, turns: 1, durationSeconds: 1 } } } }),
    ["schemaVersion must be 1", "pluginVersion must be a non-empty string", "runsPerCase must be a positive integer", 'cases["a"].with.score must be a number from 0 to 1', 'cases["a"].with.costUsd must be a number >= 0'],
  );
  assert.deepEqual(checkBaselineShape({ schemaVersion: 1, pluginVersion: "1", claudeVersion: "x", model: "m", recordedAt: "d", runsPerCase: 1, cases: {} }), ["cases must be a non-empty object of case name to arms"]);
});

test("checkBaselineShape reads arms with and without their own origin, and rejects a malformed one", () => {
  const arm = { runs: 1, score: 1, costUsd: 0.1, turns: 1, durationSeconds: 1 };
  const file = (extra: object) => ({ schemaVersion: 1, pluginVersion: "1", claudeVersion: "x", model: "m", recordedAt: "d", runsPerCase: 1, cases: { a: { with: { ...arm, ...extra } } } });
  assert.deepEqual(checkBaselineShape(file({})), []);
  assert.deepEqual(checkBaselineShape(file(origin)), []);
  assert.deepEqual(checkBaselineShape(file({ ...origin, model: "", recordedAt: 5 })), ['cases["a"].with.model must be a non-empty string', 'cases["a"].with.recordedAt must be a non-empty string']);
});

test("compareToBaseline prints the cases of this run only, with the runs and the plugin version of each side", () => {
  const baseline: Baseline = {
    schemaVersion: 1, pluginVersion: "1", claudeVersion: "x", model: "m", recordedAt: "d", runsPerCase: 3,
    cases: { a: { with: { runs: 3, score: 0.5, costUsd: 0.2, turns: 6, durationSeconds: 40 }, without: { runs: 3, score: 0, costUsd: 0.1, turns: 2, durationSeconds: 5 } }, c: { with: { ...origin, runs: 1, score: 1, costUsd: 0.1, turns: 2, durationSeconds: 5 } }, gone: { with: { runs: 3, score: 1, costUsd: 0.1, turns: 2, durationSeconds: 5 } } },
  };
  const lines = compareToBaseline(baseline, {
    a: { with: { runs: 1, score: 0.75, costUsd: 0.15, turns: 5, durationSeconds: 30 } },
    c: { with: { runs: 1, score: 1, costUsd: 0.1, turns: 2, durationSeconds: 5 } },
    b: { without: { runs: 3, score: 0.25, costUsd: 0.3, turns: 9, durationSeconds: 60 } },
  }, "0.110.0");
  assert.deepEqual(lines, [
    "a [with]: score +0.25 (0.5 → 0.75), cost -0.0500 USD, turns -1; 3 run(s) on plugin 1 → 1 run(s) on plugin 0.110.0",
    "b [without]: new, score 0.25, cost $0.3, turns 9; 3 run(s) on plugin 0.110.0",
    "c [with]: score 0.00 (1 → 1), cost 0.0000 USD, turns 0; 1 run(s) on plugin 0.109.1 → 1 run(s) on plugin 0.110.0",
  ]);
});
