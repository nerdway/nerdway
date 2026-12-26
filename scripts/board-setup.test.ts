import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const SKILL = "skills/board-setup/SKILL.md";

test("board-setup skill reports the cascade, asks before creating, and hands the map to bind-statuses", () => {
  const skill = read(SKILL);
  assert.match(skill, /board\.rights/);
  assert.match(skill, /decideLevel/);
  assert.match(skill, /dropLevel/);
  assert.match(skill, /Detected level/);
  assert.match(skill, /explicit yes/);
  assert.match(skill, /HTTP 403/);
  assert.match(skill, /nerdway:bind-statuses/);
  assert.match(skill, /workflowStateCreate/);
  assert.match(skill, /No creation path/);
  assert.match(skill, /GitLab/);
  assert.match(skill, /strategy stays `label`/);
});
