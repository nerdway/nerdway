import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { parseFrontmatter } from "./lib/eval-cases.ts";

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const compact = (text: string) => text.replace(/\s+/g, " ");

const SKILL = "skills/nerd-documentation-write/SKILL.md";
const EVALS = "skills/nerd-documentation-write/evals/evals.json";
const INVOCATION = "/nerdway:nerd-documentation-write";

type EvalCase = { id: string; prompt: string; expected_output: string; assertions: string[] };

function skill(): { fields: Record<string, unknown>; body: string } {
  return parseFrontmatter(read(SKILL));
}

function description(): string {
  const value = skill().fields.description;
  assert.equal(typeof value, "string", "the skill has a description");
  return compact(value as string);
}

function section(body: string, heading: string): string {
  const start = body.indexOf(`\n${heading}\n`);
  assert.notEqual(start, -1, `missing section ${heading}`);
  const rest = body.slice(start + heading.length + 2);
  const next = rest.search(/\n## /);
  return compact(next === -1 ? rest : rest.slice(0, next));
}

function requiredCase(id: string): EvalCase {
  assert.ok(existsSync(join(root, EVALS)), `${EVALS} exists`);
  const cases: EvalCase[] = JSON.parse(read(EVALS)).evals;
  const found = cases.find((evalCase) => evalCase.id === id);
  assert.ok(found, `missing eval id ${id} in ${EVALS}`);
  return found;
}

function lineStartingWith(path: string, start: string, after = ""): string {
  const source = read(path);
  const from = after === "" ? 0 : source.indexOf(after);
  assert.notEqual(from, -1, `${path} holds ${after}`);
  const found = source
    .slice(from)
    .split("\n")
    .find((line) => line.startsWith(start));
  assert.ok(found, `${path} holds a line starting with ${start}`);
  return found;
}

test("the description offers an optional style on request, not on every README edit", () => {
  const text = description();
  assert.match(text, /^Optional style rules/);
  assert.match(text, /asks for (it|this skill) by name/);
  assert.match(text, /a nerdway skill or the repository's own standards name it/);
  assert.match(text, /Not for every README/);
  assert.doesNotMatch(text, /Use when writing or revising/);
  assert.doesNotMatch(text, /[<>]/);
  assert.equal("disable-model-invocation" in skill().fields, false, "a skill that names it can still load it");
});

test("the repository's documentation style comes before the rules", () => {
  const { body } = skill();
  const precedence = section(body, "## Repository style first");
  assert.ok(body.indexOf("\n## Repository style first\n") < body.indexOf("\n## Rules\n"), "precedence is read before the rules");
  assert.match(precedence, /style guide/);
  assert.match(precedence, /markdownlint, Vale, Prettier/);
  assert.match(precedence, /existing documents/);
  assert.match(precedence, /keep it/);
  assert.match(precedence, /only what it leaves open/);
  assert.match(precedence, /does not touch is not restyled/);
  assert.doesNotMatch(compact(body), /without exception/);
});

test("both eval cases call the skill by name", () => {
  for (const id of ["repository-style-wins", "invoked-by-name-applies-rules"]) {
    assert.ok(requiredCase(id).prompt.startsWith(INVOCATION), `${id} invokes the skill by name`);
  }
});

test("repository-style-wins keeps the repository's convention and fills the gaps", () => {
  const evalCase = requiredCase("repository-style-wins");
  const text = [evalCase.expected_output, ...evalCase.assertions].join("\n");
  assert.match(evalCase.prompt, /docs\/STYLE\.md/);
  assert.match(text, /takes precedence|wins/);
  assert.match(text, /DEMO-123/);
});

test("the README row says when the skill applies and that the repository's style wins", () => {
  const row = lineStartingWith("README.md", "| [`nerd-documentation-write`]");
  assert.match(row, /Optional style rules/);
  assert.match(row, /when you ask for (it|the skill)/);
  assert.match(row, /repository already has wins/);
  assert.doesNotMatch(row, /Conventions for writing or revising/);
});

test("the USER-GUIDE section names the command and the precedence of the repository's style", () => {
  const heading = "### `nerd-documentation-write`";
  const say = lineStartingWith("docs/USER-GUIDE.md", "- **Say:**", heading);
  const happens = lineStartingWith("docs/USER-GUIDE.md", "- **What happens:**", heading);
  assert.ok(say.includes(INVOCATION), "the Say line names the command");
  assert.match(say, /not .* on (its|their) own/);
  assert.doesNotMatch(say, /nothing special/);
  assert.match(happens, /style the repository already has/);
  assert.match(happens, /markdownlint, Vale or Prettier/);
});
