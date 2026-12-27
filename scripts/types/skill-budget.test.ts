import { test } from "node:test";
import assert from "node:assert/strict";

import { frontmatterText } from "../lib/yaml.ts";
import { checkBudget, estimateTokens, initBudget, limitOf, lowerCeilings, validateBudgetShape, type BudgetFile } from "./skill-budget.ts";

const text = (tokens: number): string => "x".repeat(tokens * 4);
const skill = (front: string, bodyTokens: number): string => `---\n${front}\n---\n${text(bodyTokens)}`;

function tree(): Map<string, string> {
  return new Map([
    ["skills/a/SKILL.md", text(100)],
    ["adapters/trackers/t.md", text(40)],
    ["README.md", text(999)],
  ]);
}

function budget(overrides: Partial<BudgetFile> = {}): BudgetFile {
  return {
    slackPercent: 5,
    frontmatter: 0,
    ceilings: { "skills/a/SKILL.md": 100, "adapters/trackers/t.md": 40 },
    flows: [{ id: "f", files: ["skills/a/SKILL.md", "adapters/trackers/t.md"], ceiling: 140 }],
    ...overrides,
  };
}

test("estimateTokens is ceil(UTF-8 bytes / 4)", () => {
  assert.equal(estimateTokens(""), 0);
  assert.equal(estimateTokens("abcd"), 1);
  assert.equal(estimateTokens("abcde"), 2);
  assert.equal(estimateTokens("ąę"), 1); // 4 bytes
});

test("frontmatterText returns the text between the --- fences, or nothing", () => {
  assert.equal(frontmatterText("---\nname: a\n---\nbody"), "name: a");
  assert.equal(frontmatterText("no frontmatter"), "");
});

test("equal to the ceiling passes; files outside skills and adapters are not budgeted", () => {
  const report = checkBudget(budget(), tree());
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.lines.map((line) => line.id), ["adapters/trackers/t.md", "skills/a/SKILL.md", "frontmatter of all skills", "flow f"]);
});

test("under the ceiling passes and is reported", () => {
  const report = checkBudget(budget({ ceilings: { "skills/a/SKILL.md": 120, "adapters/trackers/t.md": 40 } }), tree());
  assert.deepEqual(report.errors, []);
  const line = report.lines.find((item) => item.id === "skills/a/SKILL.md");
  assert.equal(line?.measured, 100);
  assert.equal(line?.ceiling, 120);
});

test("exactly at the slack limit passes, one token over fails", () => {
  assert.equal(limitOf(100, 5), 105);
  const files = tree();
  files.set("skills/a/SKILL.md", text(105));
  assert.deepEqual(checkBudget(budget({ flows: [] }), files).errors, []);
  files.set("skills/a/SKILL.md", text(106));
  const errors = checkBudget(budget({ flows: [] }), files).errors;
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^skills\/a\/SKILL\.md: 106 tokens .* ceiling 100 \+ 5% = 105/);
});

test("slackPercent 0 fails one token over the ceiling", () => {
  const files = tree();
  files.set("skills/a/SKILL.md", text(101));
  assert.equal(checkBudget(budget({ slackPercent: 0, flows: [] }), files).errors.length, 1);
});

test("a missing slackPercent key means 5", () => {
  const files = tree();
  files.set("skills/a/SKILL.md", text(105));
  const noSlack = budget({ flows: [] });
  delete noSlack.slackPercent;
  assert.deepEqual(checkBudget(noSlack, files).errors, []);
  files.set("skills/a/SKILL.md", text(106));
  assert.equal(checkBudget(noSlack, files).errors.length, 1);
});

test("a custom slackPercent is honoured", () => {
  const files = tree();
  files.set("skills/a/SKILL.md", text(120));
  assert.deepEqual(checkBudget(budget({ slackPercent: 20, flows: [] }), files).errors, []);
  assert.equal(checkBudget(budget({ slackPercent: 19, flows: [] }), files).errors.length, 1);
});

test("a flow over its limit fails", () => {
  const errors = checkBudget(budget({ flows: [{ id: "f", files: ["skills/a/SKILL.md", "adapters/trackers/t.md"], ceiling: 100 }] }), tree()).errors;
  assert.deepEqual(errors.length, 1);
  assert.match(errors[0], /^flow f: 140 tokens/);
});

test("a flow of an example platform counts its printed text with its files, in every mode", () => {
  const flow = { id: "p", files: ["skills/a/SKILL.md"], platform: "github" };
  const printed = new Map([["p", text(30)]]);
  const over = checkBudget(budget({ flows: [{ ...flow, ceiling: 100 }] }), tree(), printed).errors;
  assert.equal(over.length, 1);
  assert.match(over[0], /^flow p: 130 tokens/);
  assert.equal(lowerCeilings(budget({ flows: [{ ...flow, ceiling: 200 }] }), tree(), printed).flows[0].ceiling, 130);
  assert.equal(initBudget(tree(), [flow], printed).flows[0].ceiling, 130);
});

test("a flow of an example platform without its printed text fails instead of counting less", () => {
  const flows = [{ id: "p", files: ["skills/a/SKILL.md"], platform: "github", ceiling: 200 }];
  assert.deepEqual(checkBudget(budget({ flows }), tree()).errors, ["flow p: its printed text is missing"]);
  assert.equal(lowerCeilings(budget({ flows }), tree()).flows[0].ceiling, 200);
});

test("validateBudgetShape checks the platform and the operations of a flow", () => {
  const flow = { id: "p", files: ["skills/a/SKILL.md"], ceiling: 1 };
  assert.deepEqual(validateBudgetShape(budget({ flows: [{ ...flow, platform: "github", operations: ["pr.merge"] }] })), []);
  assert.deepEqual(validateBudgetShape({ ...budget(), flows: [{ ...flow, platform: 1, operations: "pr.merge" }, { ...flow, id: "q", operations: ["pr.merge"] }] }), [
    "flows[0].platform must be a string",
    "flows[0].operations must be an array of strings",
    "flows[1].operations needs a platform",
  ]);
});

test("the summed frontmatter has its own ceiling", () => {
  const files = tree();
  files.set("skills/a/SKILL.md", skill("x".repeat(40), 10));
  const errors = checkBudget(budget({ ceilings: { "skills/a/SKILL.md": 100, "adapters/trackers/t.md": 40 }, flows: [], frontmatter: 5 }), files).errors;
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^frontmatter of all skills: 10 tokens/);
});

test("a budgeted file with no ceiling fails", () => {
  const files = tree();
  files.set("adapters/vcs/new.md", text(1));
  const errors = checkBudget(budget(), files).errors;
  assert.deepEqual(errors, ["adapters/vcs/new.md: no ceiling in skill-budget.json; add one (node scripts/validate-skill-budget.ts prints the measured value)"]);
});

test("a ceiling or a flow naming a missing file fails", () => {
  const files = tree();
  files.delete("adapters/trackers/t.md");
  const errors = checkBudget(budget(), files).errors;
  assert.deepEqual(errors, [
    "adapters/trackers/t.md: has a ceiling but the file does not exist; remove the entry",
    "flow f: listed file(s) do not exist: adapters/trackers/t.md",
  ]);
});

test("lowerCeilings lowers, never raises, and leaves slackPercent alone", () => {
  const files = tree();
  files.set("adapters/trackers/t.md", text(50));
  const lowered = lowerCeilings(budget({ slackPercent: 7, ceilings: { "skills/a/SKILL.md": 130, "adapters/trackers/t.md": 40 }, flows: [{ id: "f", files: ["skills/a/SKILL.md"], ceiling: 200 }] }), files);
  assert.deepEqual(lowered.ceilings, { "skills/a/SKILL.md": 100, "adapters/trackers/t.md": 40 });
  assert.equal(lowered.flows[0].ceiling, 100);
  assert.equal(lowered.slackPercent, 7);
});

test("initBudget sets every ceiling to the measured value and the slack to 5", () => {
  const init = initBudget(tree(), [{ id: "f", files: ["skills/a/SKILL.md", "adapters/trackers/t.md"] }]);
  assert.deepEqual(init, budget());
  assert.deepEqual(checkBudget(init, tree()).errors, []);
});

test("validateBudgetShape rejects a malformed file", () => {
  assert.deepEqual(validateBudgetShape(budget()), []);
  assert.deepEqual(validateBudgetShape([]), ["the budget file must be a JSON object"]);
  assert.deepEqual(validateBudgetShape({ slackPercent: -1, frontmatter: 1.5, ceilings: { a: "1" }, flows: [{ id: "f", files: [], ceiling: 1 }, { id: "f", files: ["a"], ceiling: 1 }] }), [
    "slackPercent must be a number >= 0",
    "frontmatter must be a non-negative integer",
    'ceilings["a"] must be a non-negative integer',
    "flows[0].files must be a non-empty array of paths",
    'flows[1].id "f" is used twice',
  ]);
});

test("a file outside SKILL.md and the adapters that has a ceiling, such as a phase file, is held to it", () => {
  const files = tree();
  files.set("skills/a/planning.md", text(50));
  const ceilings = { "skills/a/SKILL.md": 100, "adapters/trackers/t.md": 40, "skills/a/planning.md": 50 };
  const report = checkBudget(budget({ ceilings, flows: [] }), files);
  assert.deepEqual(report.errors, []);
  assert.ok(report.lines.some((line) => line.id === "skills/a/planning.md" && line.measured === 50));
  files.set("skills/a/planning.md", text(60));
  assert.match(checkBudget(budget({ ceilings, flows: [] }), files).errors.join("\n"), /skills\/a\/planning\.md: 60 tokens .* above its ceiling 50/);
});
