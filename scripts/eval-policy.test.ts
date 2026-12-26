import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const AGENT_TEXT = ["skills", "agents", ".cursor/agents", "adapters", "workflows", "workflow-graph.json"];
const STARTS_A_RUN = /run-evals|plugin eval\b/i;
const NAMES_EVALS = /(?<![\w-]|Agent )evals?\b/i;
const LEAVES_THE_RUN_TO_A_PERSON = /\ba person runs\b/;

const files = execFileSync("git", ["ls-files", "--", ...AGENT_TEXT], { cwd: repoRoot, encoding: "utf8" })
  .split("\n")
  .filter((path) => path !== "" && !/^skills\/[^/]+\/evals\//.test(path));

function sentences(path: string): string[] {
  return readFileSync(join(repoRoot, path), "utf8").replace(/\s+/g, " ").split(/(?<=[.!?]) /);
}

function sentencesThat(matches: (sentence: string) => boolean): string[] {
  return files.flatMap((path) => sentences(path).filter(matches).map((sentence) => `${path}: ${sentence}`));
}

test("the policy reads every skill and agent file", () => {
  assert.ok(files.includes("skills/tdd/SKILL.md"));
  assert.ok(files.includes("skills/issue-workflow/plan-template.md"));
  assert.ok(files.some((path) => path.startsWith("agents/")));
});

test("no text an agent follows names a command that runs the evals", () => {
  assert.deepEqual(sentencesThat((sentence) => STARTS_A_RUN.test(sentence)), []);
});

test("text an agent follows names the evals only to say that a person runs them", () => {
  assert.deepEqual(sentencesThat((sentence) => NAMES_EVALS.test(sentence) && !LEAVES_THE_RUN_TO_A_PERSON.test(sentence)), []);
});
