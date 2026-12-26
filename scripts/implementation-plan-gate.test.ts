import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const compact = (path: string) => read(path).replace(/\s+/g, " ");

test("issue-workflow hard-gates a posted Implementation plan before any repo change", () => {
  const skill = compact("skills/issue-workflow/SKILL.md");
  assert.match(skill, /Hard gates/);
  assert.match(skill, /first heading line is `## Implementation plan`/);
  assert.match(skill, /Never Start, never edit, never CloudAgent/);
  assert.match(skill, /zrób od razu/);
  assert.match(skill, /do not waive/);
  assert.match(skill, /in-progress.*no comment starting with `## Implementation plan`/);
});

test("auto-issue-mode runs stage 2 before any Start or CloudAgent when the plan is missing", () => {
  const skill = compact("skills/auto-issue-mode/SKILL.md");
  assert.match(skill, /first heading line is `## Implementation plan`/);
  assert.match(skill, /never stage 1/);
  assert.match(skill, /never a CloudAgent/);
  assert.match(skill, /zrób od razu/);
  assert.match(skill, /do not waive/);
});

test("auto-issue-mode writes in-progress after the plan comment and continues without asking", () => {
  const skill = compact("skills/auto-issue-mode/SKILL.md");
  assert.match(skill, /write phase `in-progress` with `issue.set-status` \(AIM autonomy after the plan\)/);
  assert.match(skill, /without asking/);
  assert.match(skill, /do not wait for a manual/);
  assert.match(skill, /first heading line is `## Implementation plan`/);
  assert.match(skill, /never stage 1/);
});

test("issue-workflow writes in-progress after an implement command when the plan exists", () => {
  const skill = compact("skills/issue-workflow/SKILL.md");
  assert.match(skill, /zaimplementuj/);
  assert.match(skill, /explicit implement command/);
  assert.match(skill, /write `in-progress` and continue Start/);
  assert.match(skill, /do not wait for a manual status click/);
  assert.match(skill, /auto-issue-mode/);
  assert.match(skill, /first heading line is `## Implementation plan`/);
  assert.match(skill, /even when the user said `zaimplementuj`/);
});

test("issue-workflow post-plan branches on the detected host", () => {
  const skill = `${compact("skills/issue-workflow/SKILL.md")} ${compact("skills/issue-workflow/planning.md")}`;
  assert.match(skill, /run `post-plan\.after-plan` for the host/);
  assert.match(skill, /SendToUser/);
  assert.match(skill, /AskUserQuestion/);
  assert.match(skill, /AskQuestion/);
  assert.match(skill, /after-plan\.md/);
  assert.match(skill, /On \*\*`nerdway:auto-issue-mode`\*\*, run no host operation/);
});

test("the after-plan menu writes in-progress only for an implement pick with a plan comment", () => {
  const menu = compact("skills/issue-workflow/after-plan.md");
  assert.match(menu, /Check with `issue\.read` that the plan comment exists, then write `in-progress` with `issue\.set-status`[^.]*never before the pick/);
  assert.match(menu, /\*\*New session\*\* → print the message of \*Asking the human to move a phase\*[^→]*Do not write `in-progress`/);
  assert.match(menu, /\*\*Stop for now\*\* → stop\. Write no phase, do not Start, do not edit the repo/);
});

test("the implementing subagent never asks, reviews, merges or writes a phase", () => {
  const menu = compact("skills/issue-workflow/after-plan.md");
  assert.match(menu, /implementation\.md` steps 4 to 6b/);
  assert.match(menu, /never ask the user/);
  assert.match(menu, /never write a phase, start a review, merge, close the issue/);
  assert.match(menu, /this session asks about the code review and runs it/);
});

test("the implementing subagent gets the tracker roles and the applied skill extensions", () => {
  const menu = compact("skills/issue-workflow/after-plan.md");
  assert.match(menu, /in dual tracker mode, the agent issue's ID and URL/);
  assert.match(menu, /every tracker write as `\$\{CLAUDE_PLUGIN_ROOT\}\/adapters\/tracker-roles\.md` says, its guard included/);
  assert.match(menu, /`issue-workflow` skill extensions this session applied, verbatim/);
});

test("a menu pick on Claude Code or Cursor is the executor choice, and dispatch still decides elsewhere", () => {
  const start = compact("skills/issue-workflow/implementation.md");
  assert.match(start, /\*\*Implement here\*\* or \*\*Implement in a subagent\*\* in the after-plan menu on Claude Code or Cursor[^.]*skip `dispatch`/);
  assert.match(start, /Otherwise run `dispatch`/);
});

test("auto-issue-mode does not read the hosts axis", () => {
  const aim = read("skills/auto-issue-mode/SKILL.md").split("\n\n").filter((paragraph) => !paragraph.startsWith("**Start-up.**")).join("\n\n");
  assert.doesNotMatch(aim, /adapters\/hosts/);
  assert.doesNotMatch(aim, /host\.detect/);
  assert.doesNotMatch(aim, /post-plan\.after-plan/);
  assert.doesNotMatch(aim, /SendToUser/);
  assert.doesNotMatch(aim, /after-plan\.md/);
});

test("issue-next-step names planning as next when in-progress has no plan", () => {
  const skill = compact("skills/issue-next-step/SKILL.md");
  assert.match(skill, /`in-progress` \| no plan \| planning/);
});

test("Reuse is an optional plan section that only warns when it is missing", () => {
  const graph = JSON.parse(read("workflow-graph.json")) as { schemas: Array<{ id: string; schema: { properties: Record<string, unknown>; required: string[] } }> };
  const plan = graph.schemas.find((entry) => entry.id === "ImplementationPlan");
  assert.ok(plan, "ImplementationPlan schema");
  assert.ok("reuse" in plan.schema.properties);
  assert.equal(plan.schema.required.includes("reuse"), false, "Reuse is optional: a plan without it gets a warning, never a block");
  const template = read("skills/issue-workflow/plan-template.md");
  assert.match(template, /### Reuse/);
  assert.match(template, /\| Symbol \| Path \| Use \|/);
  assert.match(template, /\*\*None, because:\*\*/);
  const planning = compact("skills/issue-workflow/planning.md");
  assert.match(planning, /\*\*Reuse\*\* names the existing code the change uses/);
  assert.match(planning, /reuseCandidates/);
  assert.match(planning, /Optional for now: a plan without it gets one chat line, `Reuse section missing`, and is posted anyway/);
});
