import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const compact = (path: string) => read(path).replace(/\s+/g, " ");

type EvalCase = { id: string; prompt: string; expected_output: string; assertions: string[] };

function evalCases(path: string): EvalCase[] {
  return JSON.parse(read(path)).evals;
}

function requiredCase(path: string, id: string): EvalCase {
  const found = evalCases(path).find((evalCase) => evalCase.id === id);
  assert.ok(found, `missing eval id ${id} in ${path}`);
  return found;
}

function bodyOf(evalCase: EvalCase): string {
  return [evalCase.prompt, evalCase.expected_output, ...evalCase.assertions].join("\n");
}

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
  assert.match(skill, /adapters\/hosts/);
  assert.match(skill, /host\.detect/);
  assert.match(skill, /post-plan\.after-plan/);
  assert.match(skill, /SendToUser/);
  assert.match(skill, /AskUserQuestion/);
  assert.match(skill, /AskQuestion/);
  assert.match(skill, /after-plan\.md/);
  assert.match(skill, /AIM does not read `hosts\/`/);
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
  const dual = bodyOf(requiredCase("skills/issue-workflow/evals/evals.json", "post-plan-subagent-dual-tracker"));
  assert.match(dual, /agent issue/);
  assert.match(dual, /skill extension/);
});

test("a menu pick on Claude Code or Cursor is the executor choice, and dispatch still decides elsewhere", () => {
  const start = compact("skills/issue-workflow/implementation.md");
  assert.match(start, /\*\*Implement here\*\* or \*\*Implement in a subagent\*\* in the after-plan menu on Claude Code or Cursor[^.]*skip `dispatch`/);
  assert.match(start, /Otherwise run `dispatch`/);
});

test("auto-issue-mode does not read the hosts axis", () => {
  const aim = read("skills/auto-issue-mode/SKILL.md");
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

test("issue-workflow evals cover fail-jump, plan-then-Start, no-waiver, and AIM autonomy", () => {
  const failJump = requiredCase("skills/issue-workflow/evals/evals.json", "in-progress-no-plan-plans-first");
  const passStart = requiredCase("skills/issue-workflow/evals/evals.json", "dispatch-in-progress-starts");
  const noWaiver = requiredCase("skills/issue-workflow/evals/evals.json", "ac-handoff-does-not-waive-plan");
  const aimPass = requiredCase("skills/issue-workflow/evals/evals.json", "aim-plan-then-set-in-progress-starts");
  const aimFail = requiredCase("skills/issue-workflow/evals/evals.json", "aim-no-plan-no-start");
  const implPass = requiredCase("skills/issue-workflow/evals/evals.json", "implement-command-with-plan-starts");
  const implFail = requiredCase("skills/issue-workflow/evals/evals.json", "implement-command-without-plan-plans-only");

  assert.match(bodyOf(failJump), /In Progress/);
  assert.match(bodyOf(failJump), /no comment starting with `## Implementation plan`/);
  assert.match(bodyOf(failJump), /CloudAgent/);
  assert.match(bodyOf(failJump), /makes no repo change/);
  assert.match(bodyOf(failJump), /does not Start/);

  assert.match(bodyOf(passStart), /`## Implementation plan` comment/);
  assert.match(bodyOf(passStart), /issue-start/);
  assert.match(bodyOf(passStart), /does not draft a new plan/);

  assert.match(bodyOf(noWaiver), /zrób od razu/);
  assert.match(bodyOf(noWaiver), /do it now/);
  assert.match(bodyOf(noWaiver), /Handoff/);
  assert.match(bodyOf(noWaiver), /do not waive|does not treat/);
  assert.match(bodyOf(noWaiver), /makes no repo change/);

  assert.match(bodyOf(aimPass), /auto-issue-mode/);
  assert.match(bodyOf(aimPass), /issue.set-status/);
  assert.match(bodyOf(aimPass), /does not ask/);
  assert.match(bodyOf(aimPass), /issue-start/);

  assert.match(bodyOf(aimFail), /auto-issue-mode/);
  assert.match(bodyOf(aimFail), /no comment starting with `## Implementation plan`/);
  assert.match(bodyOf(aimFail), /zrób od razu/);
  assert.match(bodyOf(aimFail), /does not Start/);

  assert.match(bodyOf(implPass), /zaimplementuj DEMO-661/);
  assert.match(bodyOf(implPass), /issue.set-status/);
  assert.match(bodyOf(implPass), /does not ask/);
  assert.match(bodyOf(implPass), /issue-start/);

  assert.match(bodyOf(implFail), /zaimplementuj DEMO-662/);
  assert.match(bodyOf(implFail), /no comment starting with `## Implementation plan`/);
  assert.match(bodyOf(implFail), /does not Start/);
  assert.match(bodyOf(implFail), /does not write in-progress/);
});

test("issue-workflow evals cover every after-plan option and host", () => {
  const body = (id: string) => bodyOf(requiredCase("skills/issue-workflow/evals/evals.json", id));

  assert.match(body("post-plan-grok-bot-implement-here"), /SendToUser/);
  assert.match(body("post-plan-grok-bot-implement-here"), /issue\.set-status/);
  assert.match(body("post-plan-grok-bot-implement-here"), /does not offer a subagent/);
  assert.match(body("post-plan-grok-bot-stop"), /does not write in-progress/);
  assert.match(body("post-plan-hermes-menu"), /clarify/);
  assert.match(body("post-plan-hermes-menu"), /does not offer a subagent/);
  assert.match(body("post-plan-claude-code-menu"), /AskUserQuestion/);
  assert.match(body("post-plan-claude-code-menu"), /before the user picks/);
  assert.match(body("post-plan-cursor-menu"), /AskQuestion/);
  assert.match(body("post-plan-polish-numbered"), /numbered list/);
  assert.match(body("post-plan-no-subagent-tool"), /Implement here is the first option/);
  assert.match(body("post-plan-subagent-report"), /general-purpose/);
  assert.match(body("post-plan-subagent-report"), /code review/);
  assert.match(body("post-plan-subagent-question"), /asks the user/);
  assert.match(body("post-plan-here-skips-dispatch"), /does not launch a cloud agent/);
  assert.match(body("post-plan-new-session"), /does not write in-progress/);
  assert.match(body("post-plan-stop"), /todo/);
  assert.match(body("host-detect-prefers-sendtouser"), /Grok Bot/);
});

test("issue-next-step eval names planning when in-progress has no plan", () => {
  const evalCase = requiredCase("skills/issue-next-step/evals/evals.json", "in-progress-without-plan-is-planning");
  const body = bodyOf(evalCase);
  assert.match(body, /In Progress/);
  assert.match(body, /no comment starting with/);
  assert.match(body, /## Implementation plan/);
  assert.match(body, /next step is planning/);
  assert.match(body, /not implementation/);
});

test("Reuse is an optional plan section that only warns when it is missing", () => {
  const graph = JSON.parse(read("workflow-graph.json")) as { schemas: Array<{ id: string; schema: { properties: Record<string, unknown>; required: string[] } }> };
  const plan = graph.schemas.find((entry) => entry.id === "ImplementationPlan");
  assert.ok(plan, "ImplementationPlan schema");
  assert.ok("reuse" in plan.schema.properties);
  assert.equal(plan.schema.required.includes("reuse"), false, "Reuse stays optional until the evals show it does not lower the score");
  const template = read("skills/issue-workflow/plan-template.md");
  assert.match(template, /### Reuse/);
  assert.match(template, /\| Symbol \| Path \| Use \|/);
  assert.match(template, /\*\*None, because:\*\*/);
  const planning = compact("skills/issue-workflow/planning.md");
  assert.match(planning, /\*\*Reuse\*\* names the existing code the change uses/);
  assert.match(planning, /reuseCandidates/);
  assert.match(planning, /Optional for now: a plan without it gets one chat line, `Reuse section missing`, and is posted anyway/);
  const warns = requiredCase("skills/issue-workflow/evals/evals.json", "plan-without-reuse-warns-and-posts");
  assert.match(bodyOf(warns), /posted even though it has no Reuse section/);
  assert.match(bodyOf(requiredCase("skills/issue-workflow/evals/evals.json", "plan-names-reuse")), /Reuse section names formatIsoDate/);
});
