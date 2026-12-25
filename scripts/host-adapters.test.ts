import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { sectionBody, tableRows } from "./types/workflow-graph.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(repoRoot, path), "utf8");

const HOSTS = ["grok-bot", "hermes", "claude-code", "cursor"] as const;
const OPERATIONS = ["host.detect", "post-plan.after-plan", "workstation.exec", "user.ask", "subagents.run", "executor.choose"];

function operationRows(host: string): string[][] {
  const path = `adapters/hosts/${host}.md`;
  assert.ok(existsSync(join(repoRoot, path)), `${path} exists`);
  const table = sectionBody(read(path), "Operations");
  assert.ok(table !== undefined, `${path} needs a ## Operations section`);
  return tableRows(table);
}

for (const host of HOSTS) {
  test(`adapters/hosts/${host}.md lists the host operations`, () => {
    assert.deepEqual(
      operationRows(host).map((row) => row[0]),
      OPERATIONS,
    );
  });

  test(`adapters/hosts/${host}.md has a Detection section`, () => {
    assert.ok(sectionBody(read(`adapters/hosts/${host}.md`), "Detection"));
  });
}

function recipeOf(host: string, operation: string): string {
  const row = operationRows(host).find((cells) => cells[0] === operation);
  assert.ok(row, `adapters/hosts/${host}.md has a ${operation} row`);
  return row[1];
}

test("each host names its ask tool, how it runs subagents and who chooses the executor", () => {
  const expected: Record<(typeof HOSTS)[number], [RegExp, RegExp, RegExp]> = {
    "claude-code": [/^AskUserQuestion$/, /^Workflow` for an island, else `Agent$/, /after-plan menu.*`decideDispatch`/],
    cursor: [/^AskQuestion$/, /^Task$/, /after-plan menu.*`decideDispatch`/],
    hermes: [/^clarify$/, /subagent API/, /^decideDispatch$/],
    "grok-bot": [/^SendToUser$/, /^—$/, /^decideDispatch$/],
  };
  for (const host of HOSTS) {
    const [ask, run, choose] = expected[host];
    assert.match(recipeOf(host, "user.ask"), ask);
    assert.match(recipeOf(host, "subagents.run"), run);
    assert.match(recipeOf(host, "executor.choose"), choose);
  }
});

function grillAskTools(): Record<string, string> {
  const list = /\*\*Rendering\.\*\*([\s\S]*?)Otherwise a numbered list/.exec(read("skills/grill/SKILL.md"));
  assert.ok(list, "skills/grill/SKILL.md lists its ask tools under **Rendering.**");
  return Object.fromEntries([...list[1].matchAll(/^\d\. ([A-Z][A-Za-z ]*?) `([^`]+)`/gm)].map((match) => [match[1], match[2]]));
}

test("grill and the user.ask rows name the same tool for every host both of them know", () => {
  const { Codex, ...grill } = grillAskTools();
  const { "Grok Bot": grokBot, ...adapters } = Object.fromEntries(
    HOSTS.map((host) => [/^# Host adapter: (.+)$/m.exec(read(`adapters/hosts/${host}.md`))?.[1], recipeOf(host, "user.ask")]),
  );
  assert.deepEqual(grill, adapters);
  assert.equal(Codex, "request_user_input");
  assert.equal(grokBot, "SendToUser");
});

const MENU = "skills/issue-workflow/after-plan.md";
const OPTIONS = ["Implement in a subagent", "Implement here", "New session", "Stop for now"];

function afterPlanRecipe(host: string): string {
  const recipe = read(`adapters/hosts/${host}.md`).split("### Recipe 2: `post-plan.after-plan`")[1]?.split("### Recipe 3")[0];
  assert.ok(recipe, `adapters/hosts/${host}.md has recipe 2`);
  return recipe.replace(/\s+/g, " ");
}

function offeredOptions(host: string): string[] {
  const line = /Options, in this order: ([^.]+)\./.exec(afterPlanRecipe(host));
  assert.ok(line, `adapters/hosts/${host}.md recipe 2 lists its options`);
  return [...line[1].matchAll(/\*\*([^*]+)\*\*/g)].map((match) => match[1]);
}

test("the after-plan menu defines the four options in order", () => {
  const options = sectionBody(read(MENU), "The options");
  assert.ok(options !== undefined, `${MENU} needs a ## The options section`);
  assert.deepEqual([...options.matchAll(/^\d\. \*\*([^*]+)\*\*/gm)].map((match) => match[1]), OPTIONS);
});

test("claude-code and cursor offer all four options and drop the first without a subagent tool", () => {
  for (const host of ["claude-code", "cursor"]) {
    assert.deepEqual(offeredOptions(host), OPTIONS);
    assert.match(afterPlanRecipe(host), /[Ww]ithout (that|the) tool, leave out \*\*Implement in a subagent\*\*/);
  }
});

test("hermes and grok-bot never offer the subagent", () => {
  for (const host of ["hermes", "grok-bot"]) assert.deepEqual(offeredOptions(host), OPTIONS.slice(1));
});

test("hermes and grok-bot say when implement here may run elsewhere", () => {
  for (const host of ["hermes", "grok-bot"]) {
    assert.match(afterPlanRecipe(host), /say in the label that it may end in a cloud agent or in a command to run locally/);
  }
});

test("every host asks with its own tool and points at the shared menu", () => {
  const tools = { "grok-bot": "SendToUser", hermes: "clarify", "claude-code": "AskUserQuestion", cursor: "AskQuestion" };
  for (const [host, tool] of Object.entries(tools)) {
    assert.ok(afterPlanRecipe(host).includes(`\`${tool}\``), `${host} asks with ${tool}`);
    assert.ok(afterPlanRecipe(host).includes(MENU), `${host} points at ${MENU}`);
  }
});

test("no host adapter hard-codes a menu label in one language", () => {
  for (const host of HOSTS) assert.doesNotMatch(read(`adapters/hosts/${host}.md`), /Implementuj teraz|Później/);
});

test("hermes queues wiki writes when the live wiki is unreachable", () => {
  const source = read("adapters/hosts/hermes.md");
  assert.match(source, /Pending guide/);
  assert.match(source, /Pending checkpoint/);
});
