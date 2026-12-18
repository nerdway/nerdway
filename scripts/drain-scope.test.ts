import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

// Issue #55: the drain of nerd-personal-docs also reads issues already in
// phase `done`, so a checkpoint queued after the close-out is written once.

const root = dirname(import.meta.dirname);
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const compact = (rel: string) => read(rel).replace(/\s+/g, " ");

const DRAIN = "skills/nerd-personal-docs/drain.md";
const SKILL = "skills/nerd-personal-docs/SKILL.md";

test("the drain lives in its own file that SKILL.md points to", () => {
  assert.ok(existsSync(join(root, DRAIN)), `${DRAIN} exists`);
  const skill = compact(SKILL);
  const section = skill.slice(skill.indexOf("## Drain"), skill.indexOf("## Checklist"));
  assert.match(section, /`drain\.md`/);
  assert.doesNotMatch(section, /pending-vault\.ts/, "the drain steps are in drain.md, not in SKILL.md");
  assert.match(section, /active issues and the Done issues/);
});

test("drain.md names both lists, the window and how to reach further back", () => {
  const drain = compact(DRAIN);
  assert.match(drain, /`issue\.list-active`/);
  assert.match(drain, /`issue\.list-done`/);
  assert.match(drain, /30 days/);
  assert.match(drain, /drain since <YYYY-MM-DD>/);
  assert.match(drain, /agent tracker/);
});

test("drain.md writes oldest first, answers each entry by name and writes no phase on a Done issue", () => {
  const drain = compact(DRAIN);
  assert.match(drain, /oldest first/);
  assert.match(drain, /format-checkpoint-outcome --page <page> --verification <verify line> --entry <entry>/);
  assert.match(drain, /already `done`[^.]*no phase write/);
  assert.match(drain, /how many issues each list returned/);
});

test("the user guide and the upgrade notes say which issues the drain reads", () => {
  const guide = compact("docs/USER-GUIDE.md");
  assert.match(guide, /Done in the last 30 days/);
  assert.match(guide, /drain since <YYYY-MM-DD>/);
  assert.match(compact("docs/UPGRADING.md"), /drain since <YYYY-MM-DD>/);
});
