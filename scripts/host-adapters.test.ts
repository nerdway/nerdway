import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { sectionBody, tableRows } from "./types/workflow-graph.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(repoRoot, path), "utf8");

const HOSTS = ["grok-bot", "hermes", "claude-code", "cursor"] as const;
const OPERATIONS = ["host.detect", "post-plan.after-plan", "workstation.exec"];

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
