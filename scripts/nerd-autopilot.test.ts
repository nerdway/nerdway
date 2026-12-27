import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const compact = (path: string) => read(path).replace(/\s+/g, " ");

const REVIEW = "skills/issue-workflow/review.md";
const AIM = "skills/auto-issue-mode/SKILL.md";

test("the manual review path runs with Agent on Claude Code as well as with Task on Cursor", () => {
  const review = compact(REVIEW);
  assert.match(review, /When `Workflow` is absent but `Agent` \(a Claude Code subagent\) or `Task` \(Cursor\) is available/);
  for (const agent of ["review-mapper", "review-sceptic", "review-judge", "review-synthesizer"]) {
    assert.ok(review.includes(`\`${agent}\``), agent);
  }
  assert.match(review, /Claude Code registers them with the plugin prefix \(`nerdway:review-mapper`\)/);
  assert.doesNotMatch(review, /`review-(?:sceptic|judge|synthesizer)` Tasks?\b/);
  assert.match(review, /Agent without the `Workflow`, `Agent` and `Task` tools/);
});

test("the manual review path finds the reducer from any repository", () => {
  for (const path of [REVIEW, AIM]) {
    const text = compact(path);
    const calls = text.match(/node \S*scripts\/island-reduce\.ts/g) ?? [];
    assert.ok(calls.length > 0, path);
    for (const call of calls) assert.equal(call, "node ${CLAUDE_PLUGIN_ROOT}/scripts/island-reduce.ts", path);
  }
});

test("the manual review path tells a reviewer what the Workflow tool would have told it", () => {
  const review = compact(REVIEW);
  assert.match(review, /Add to each prompt the repository's absolute path and the JSON shape of the script's `schema`/);
});

test("the manual review path says where overflowCount comes from and keeps every step's gaps", () => {
  const review = compact(REVIEW);
  assert.match(review, /`overflowCount` is the length of its `overflow` array/);
  assert.match(review, /Each step returns only its own `gaps`: join those of all steps/);
});

test("auto-issue-mode runs the review island with Agent, Workflow or Task", () => {
  const aim = compact(AIM);
  assert.doesNotMatch(aim, /`Workflow` or `Task`/);
  assert.match(aim, /needs your `Workflow`, `Agent` or `Task` tool/);
  assert.match(aim, /without it, run the manual path stage by stage/);
});
