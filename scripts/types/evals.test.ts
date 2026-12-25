import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { SkillEval, SkillEvalsFile } from "./evals.ts";
import { checkBaselineFile, findEvalsFiles, readEvalsFile, validateEvalsFile } from "./evals.ts";

function evalCase(overrides: Partial<SkillEval> = {}): SkillEval {
  return {
    id: "bootstrap-empty-dir",
    prompt: "start a new project",
    expected_output: "a scaffolded repo",
    files: [],
    assertions: ["README.md exists"],
    reason: "Judges whether the scaffold waits for one approval; the plan is free text no script produces.",
    ...overrides,
  };
}

function evalsFile(overrides: Partial<SkillEvalsFile> = {}): SkillEvalsFile {
  const evals = overrides.evals ?? [evalCase()];
  return { skill_name: "new-project-workflow", max_cases: Math.max(1, evals.length), evals, ...overrides };
}

test("a well-formed evals file has no errors", () => {
  assert.deepEqual(validateEvalsFile(evalsFile()), []);
});

test("an empty skill_name is rejected", () => {
  assert.deepEqual(validateEvalsFile(evalsFile({ skill_name: "  " })), [
    "skill_name must be non-empty",
  ]);
});

test("an empty evals list is rejected", () => {
  assert.deepEqual(validateEvalsFile(evalsFile({ evals: [] })), [
    "evals must contain at least one case",
  ]);
});

test("an eval without an id is rejected", () => {
  assert.deepEqual(validateEvalsFile(evalsFile({ evals: [evalCase({ id: "" })] })), [
    "each eval must have an id",
  ]);
});

test("an eval without a prompt is rejected", () => {
  assert.deepEqual(validateEvalsFile(evalsFile({ evals: [evalCase({ prompt: "" })] })), [
    "eval 'bootstrap-empty-dir' must have a prompt",
  ]);
});

test("an eval without assertions is rejected", () => {
  assert.deepEqual(validateEvalsFile(evalsFile({ evals: [evalCase({ assertions: [] })] })), [
    "eval 'bootstrap-empty-dir' must have assertions",
  ]);
});

test("an eval without a reason is rejected, whether it is missing, blank or not a string", () => {
  const { reason: _, ...without } = evalCase();
  const missing = "eval 'bootstrap-empty-dir': reason must be one sentence naming the decision the case judges and why a free test cannot check it";
  assert.deepEqual(validateEvalsFile(evalsFile({ evals: [without as SkillEval] })), [missing]);
  assert.deepEqual(validateEvalsFile(evalsFile({ evals: [evalCase({ reason: "  " })] })), [missing]);
  assert.deepEqual(validateEvalsFile(evalsFile({ evals: [evalCase({ reason: 1 as unknown as string })] })), [missing]);
});

test("more cases than max_cases is rejected, naming the hand edit that raises the ceiling", () => {
  const evals = [evalCase(), evalCase({ id: "second" })];
  assert.deepEqual(validateEvalsFile(evalsFile({ evals, max_cases: 1 })), [
    "2 cases are above max_cases 1: remove a case that lost its purpose, or raise max_cases by hand and explain it in the pull request",
  ]);
});

test("fewer cases than max_cases is rejected, so a removed case lowers the ceiling", () => {
  assert.deepEqual(validateEvalsFile(evalsFile({ max_cases: 3 })), ["1 case is below max_cases 3: lower max_cases to 1"]);
});

test("a missing or malformed max_cases is rejected", () => {
  const { max_cases: _, ...without } = evalsFile();
  for (const file of [without, evalsFile({ max_cases: 0 }), evalsFile({ max_cases: 1.5 }), evalsFile({ max_cases: "1" as unknown as number })]) {
    assert.deepEqual(validateEvalsFile(file), ["max_cases must be a positive integer, the ceiling on the number of cases"]);
  }
});

test("a missing skill_name is an error, not an exception", () => {
  const { skill_name: _, ...rest } = evalsFile();
  assert.deepEqual(validateEvalsFile(rest), ["skill_name must be a string"]);
});

test("a missing evals list is an error, not an exception", () => {
  assert.deepEqual(validateEvalsFile({ skill_name: "new-project-workflow", max_cases: 1 }), ["evals must be an array of eval cases"]);
});

test("a file that is not an object is an error, not an exception", () => {
  assert.deepEqual(validateEvalsFile(null), ["the evals file must be a JSON object"]);
  assert.deepEqual(validateEvalsFile([]), ["the evals file must be a JSON object"]);
});

test("every missing field of an eval is reported, none throws", () => {
  assert.deepEqual(validateEvalsFile(evalsFile({ evals: [{} as SkillEval] })), [
    "eval #1: id must be a string",
    "eval #1: prompt must be a string",
    "eval #1: expected_output must be a string",
    "eval #1: files must be an array of strings",
    "eval #1: assertions must be an array of strings",
    "eval #1: reason must be one sentence naming the decision the case judges and why a free test cannot check it",
  ]);
});

test("a field of the wrong type is reported under the eval's id", () => {
  const broken = { ...evalCase(), files: "README.md", assertions: [1] } as unknown as SkillEval;
  assert.deepEqual(validateEvalsFile(evalsFile({ evals: [broken] })), [
    "eval 'bootstrap-empty-dir': files must be an array of strings",
    "eval 'bootstrap-empty-dir': assertions must be an array of strings",
  ]);
});

test("an eval that is not an object is reported by its position", () => {
  assert.deepEqual(validateEvalsFile(evalsFile({ evals: [evalCase(), "case" as unknown as SkillEval] })), [
    "eval #2 must be an object",
  ]);
});

test("skill_name must equal the skill directory", () => {
  assert.deepEqual(validateEvalsFile(evalsFile(), "new-project-workflow"), []);
  assert.deepEqual(validateEvalsFile(evalsFile(), "issue-start"), [
    "skill_name 'new-project-workflow' does not match the skill directory 'issue-start'",
  ]);
});

test("ids must be unique within the file", () => {
  const evals = [evalCase(), evalCase({ prompt: "another" }), evalCase({ id: "other" })];
  assert.deepEqual(validateEvalsFile(evalsFile({ evals })), ["eval id 'bootstrap-empty-dir' is used more than once"]);
});

test("readEvalsFile turns unreadable JSON into an error and checks the directory name", () => {
  const root = mkdtempSync(join(tmpdir(), "evals-read-"));
  const dir = join(root, "skills", "issue-start", "evals");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "evals.json");

  writeFileSync(path, "{ not json");
  assert.match(readEvalsFile(path).errors[0], /^the evals file is not valid JSON: /);

  writeFileSync(path, JSON.stringify(evalsFile()));
  assert.deepEqual(readEvalsFile(path).errors, [
    "skill_name 'new-project-workflow' does not match the skill directory 'issue-start'",
  ]);

  writeFileSync(path, JSON.stringify(evalsFile({ skill_name: "issue-start" })));
  const ok = readEvalsFile(path);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.file?.skill_name, "issue-start");
});

test("findEvalsFiles returns every skills/*/evals/evals.json, sorted, and skips skills without evals", () => {
  const root = mkdtempSync(join(tmpdir(), "evals-find-"));
  for (const skill of ["zeta", "alpha"]) {
    mkdirSync(join(root, "skills", skill, "evals"), { recursive: true });
    writeFileSync(join(root, "skills", skill, "evals", "evals.json"), "{}");
  }
  mkdirSync(join(root, "skills", "no-evals"), { recursive: true });
  writeFileSync(join(root, "skills", "no-evals", "SKILL.md"), "");

  assert.deepEqual(findEvalsFiles(root), [
    join(root, "skills", "alpha", "evals", "evals.json"),
    join(root, "skills", "zeta", "evals", "evals.json"),
  ]);
});

test("checkBaselineFile: absent is fine, a malformed evals-baseline.json is rejected, a good one passes", () => {
  const root = mkdtempSync(join(tmpdir(), "evals-baseline-"));
  assert.equal(checkBaselineFile(root), undefined);
  writeFileSync(join(root, "evals-baseline.json"), "{");
  assert.match((checkBaselineFile(root) ?? [])[0], /not valid JSON/);
  writeFileSync(join(root, "evals-baseline.json"), JSON.stringify({ schemaVersion: 1, pluginVersion: "0.89.0", claudeVersion: "2.1.296", model: "default", recordedAt: "2026-11-30", runsPerCase: 3, cases: {} }));
  assert.deepEqual(checkBaselineFile(root), ["cases must be a non-empty object of case name to arms"]);
  writeFileSync(join(root, "evals-baseline.json"), JSON.stringify({ schemaVersion: 1, pluginVersion: "0.89.0", claudeVersion: "2.1.296", model: "default", recordedAt: "2026-11-30", runsPerCase: 3, cases: { "issue-close--x": { with: { runs: 3, score: 1, costUsd: 0.2, turns: 5, durationSeconds: 40 } } } }));
  assert.deepEqual(checkBaselineFile(root), []);
});
