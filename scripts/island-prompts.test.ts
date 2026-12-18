import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The island prompts are the single prompt source of both hosts (Workflow on Claude Code,
// Task on Cursor), and the inline reducers of workflows/*.js cannot be imported. This file
// holds the repository-layout lists once and checks every text that carries them, and
// checks that each gap line the scripts emit is the same literal the shared reducer emits.

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const fold = (text: string) => text.replace(/\s+/g, " ");

const FANOUT = "workflows/plan-context-fanout.js";
const REVIEW = "workflows/review-verify.js";
const REDUCER = "scripts/lib/island-reducer.ts";
const GRILL_REFERENCE = "skills/grill/reference.md";

const GLOSSARY_CANDIDATES = "`CONTEXT.md`, `GLOSSARY.md`, `docs/glossary.md`";
const ADR_CANDIDATES = "`docs/adr/`, `doc/adr/`, `adr/`, `docs/decisions/`, `docs/architecture/decisions/`";
const ADR_DIR_FILE = "a `.adr-dir` file names";

function slice(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  assert.ok(start !== -1, `found ${from}`);
  const end = text.indexOf(to, start + from.length);
  assert.ok(end !== -1, `found ${to} after ${from}`);
  return fold(text.slice(start, end));
}

function conventionsPrompt(): string {
  return slice(read(FANOUT), "Collect the in-repo rules", "label: 'gather:conventions'");
}

function repoStandardsPrompt(): string {
  return slice(read(REVIEW), "'repo-standards':", "'correctness-regressions':");
}

function inOrder(text: string, parts: string[]): void {
  let last = -1;
  for (const part of parts) {
    const at = text.indexOf(part);
    assert.ok(at !== -1, `the prompt names ${part}`);
    assert.ok(at > last, `${part} comes after the parts before it`);
    last = at;
  }
}

test("the glossary and ADR candidate lists are the same in the grill recipe and both island prompts", () => {
  for (const text of [fold(read(GRILL_REFERENCE)), conventionsPrompt(), repoStandardsPrompt()]) {
    assert.ok(text.includes(GLOSSARY_CANDIDATES), `glossary candidates in: ${text.slice(0, 60)}`);
    assert.ok(text.includes(ADR_CANDIDATES), `ADR candidates in: ${text.slice(0, 60)}`);
    assert.ok(text.includes(ADR_DIR_FILE), `the .adr-dir rule in: ${text.slice(0, 60)}`);
  }
});

test("the conventions gatherer reads the rule files, then the glossary, then the ADRs, then the commit style", () => {
  const prompt = conventionsPrompt();
  inOrder(prompt, ["`CONTRIBUTING.md`", "`AGENTS.md`", "`CLAUDE.md`", GLOSSARY_CANDIDATES, ADR_CANDIDATES, "git log --oneline -15"]);
  assert.doesNotMatch(prompt, /Read CONTEXT\.md \(glossary terms\), every ADR under docs\/adr\//);
});

test("the conventions gatherer names where it looked in a sources item and creates no file", () => {
  const prompt = conventionsPrompt();
  assert.match(prompt, /One item starts with "sources:"/);
  assert.match(prompt, /what was looked for and not found/);
  assert.match(prompt, /Never create a file/);
});

test("the repo-standards axis reads the repository's rule sources before the baseline and returns rulesFrom", () => {
  const prompt = repoStandardsPrompt();
  inOrder(prompt, ['"## Standards"', "`CONTRIBUTING.md`", "`AGENTS.md`", "`CLAUDE.md`", ADR_CANDIDATES, "rulesFrom", "Only when none of these sources exists", "Mysterious Name"]);
  assert.match(prompt, /citing the rule and its file/);
  assert.match(prompt, /severity minor, never higher/);
  assert.match(fold(read(REVIEW)), /rulesFrom: \{ type: 'array'/);
});

const PLAN_GAPS = [
  "conventions gatherer failed: the repo's rule files, glossary and ADR constraints are missing",
  "conventions gatherer named no sources: which rule files, glossary and ADR folder it read is unknown",
];

const REVIEW_LINES = [
  "repo-standards rules read from: ",
  "repo-standards found no rule file (looked for: the glossary's ## Standards, CONTRIBUTING.md, AGENTS.md, CLAUDE.md, an ADR folder): built-in baseline used",
  "repo-standards mapper did not name its rule sources",
];

test("every gap line of the plan island is the same literal in the script and the shared reducer", () => {
  for (const line of PLAN_GAPS) {
    assert.ok(read(FANOUT).includes(line), `${FANOUT} emits: ${line}`);
    assert.ok(read(REDUCER).includes(line), `${REDUCER} emits: ${line}`);
  }
  assert.ok(!read(FANOUT).includes("CONTEXT.md/ADR constraints"));
  assert.ok(!read(REDUCER).includes("CONTEXT.md/ADR constraints"));
});

test("every rule-source line of the review island is the same literal in the script and the shared reducer", () => {
  for (const line of REVIEW_LINES) {
    assert.ok(read(REVIEW).includes(line), `${REVIEW} emits: ${line}`);
    assert.ok(read(REDUCER).includes(line), `${REDUCER} emits: ${line}`);
  }
});
