import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const compact = (path: string) => read(path).replace(/\s+/g, " ");

const SKILL = "skills/nerd-orchestrate/SKILL.md";
const REFERENCE = "skills/nerd-orchestrate/reference.md";

test("nerd-orchestrate is model-invokable and catches PL/EN triggers", () => {
  const source = read(SKILL);
  const frontmatter = source.slice(0, source.indexOf("\n---", 4) + 4);
  assert.doesNotMatch(frontmatter, /disable-model-invocation/);
  assert.match(frontmatter, /orkiestruj/);
  assert.match(frontmatter, /orchestrate/);
  assert.match(frontmatter, /zaplanuj projekt/);
  assert.match(frontmatter, /worktrees/);
  assert.match(frontmatter, /argument-hint:/);
});

test("nerd-orchestrate invokes project-continue read-only then filters unplanned issues", () => {
  const skill = compact(SKILL);
  assert.match(skill, /nerdway:project-continue/);
  assert.match(skill, /do not record a checkpoint unless/);
  assert.match(skill, /unplanned issue/);
  assert.match(skill, /first line is exactly/);
  assert.match(skill, /## Implementation plan/);
  assert.match(skill, /`in-review` is open and never unplanned/);
  assert.match(skill, /scripts\/lib\/implementation-plan\.ts/);
});

test("nerd-orchestrate always asks batch versus just-in-time, then asks before AIM", () => {
  const skill = compact(SKILL);
  assert.match(skill, /Planning-mode menu/);
  assert.match(skill, /Always ask/);
  assert.match(skill, /Batch/);
  assert.match(skill, /Just-in-time/);
  assert.match(skill, /Ask before AIM/);
  assert.match(skill, /After every posted plan/);
  assert.match(skill, /Run auto-issue-mode/);
  assert.match(skill, /Skip AIM/);
  assert.match(skill, /planning-mode answer as AIM consent/);
});

test("nerd-orchestrate planning is issue-workflow Planning only", () => {
  const skill = compact(SKILL);
  assert.match(skill, /Planning phase only/);
  assert.match(skill, /nerdway:issue-workflow/);
  assert.match(skill, /write phase `todo`/);
  assert.match(skill, /Do not Start/);
  assert.match(skill, /Stop \*\*before\*\* `post-plan\.after-plan`/);
});

test("nerd-orchestrate AIM dispatch caps worktrees on Claude Code and Cursor and not on Grok Bot", () => {
  const skill = compact(SKILL);
  const reference = compact(REFERENCE);
  assert.match(skill, /host\.detect/);
  assert.match(skill, /scripts\/lib\/host-detect\.ts/);
  assert.match(skill, /scripts\/lib\/orchestrate-dispatch\.ts/);
  assert.match(skill, /at most \*\*two\*\* worktrees/);
  assert.match(skill, /grok-bot/);
  assert.match(skill, /Do \*\*not\*\* add local worktrees as the parallel path/);
  assert.match(skill, /CloudAgent/);
  assert.match(skill, /entry B/);
  assert.match(skill, /disable-model-invocation/);
  assert.match(reference, /git worktree add/);
  assert.match(reference, /ORCHESTRATE_PARALLEL_CAP/);
  assert.match(reference, /Do not `git worktree add` here/);
});
