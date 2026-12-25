import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const BANNED_OUT_OF_SCOPE = [
  "Out of scope: implementacja w osobnym issue",
  "implementation in a separate issue",
];

test("issue-writer forbids a research-then-implement split and a follow-up implementation issue", () => {
  const skill = read("skills/issue-writer/SKILL.md").replace(/\s+/g, " ");
  assert.match(skill, /research \/ decision now, implement later/);
  assert.match(skill, /never "implement what stage 1 decided"/);
  assert.match(skill, /załóż follow-up na implementację/);
  assert.match(skill, /create an implementation issue/);
  for (const phrase of BANNED_OUT_OF_SCOPE) assert.match(skill, new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("issue-workflow returns to spec and plan on the same grilled issue", () => {
  const skill = read("skills/issue-workflow/planning.md").replace(/\s+/g, " ");
  assert.match(skill, /on the same `<ID>`/);
  assert.match(skill, /załóż follow-up na implementację/);
  assert.match(skill, /create an implementation issue/);
  for (const phrase of BANNED_OUT_OF_SCOPE) assert.match(skill, new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("generated Out of scope comments ban deferring this issue's implementation", () => {
  for (const path of ["skills/issue-writer/issue-template.md", "skills/issue-workflow/plan-template.md"]) {
    const text = read(path);
    assert.match(text, /never\s+this issue's own implementation/);
    assert.match(text, /implementacja w osobnym issue/);
    assert.match(text, /implementation in a separate issue/);
  }
});
