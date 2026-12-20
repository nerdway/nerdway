import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const FORBIDDEN = "Wpisz ID issue";
const SKILL = "skills/issue-writer/SKILL.md";
const THIS_TEST = "scripts/issue-writer-handoff.test.ts";

test("issue-writer handoff formats the created issue as a clickable link and repeats the captured ID in the type-it instruction", () => {
  const skill = read(SKILL);
  assert.match(
    skill,
    /Issue utworzone: \[DEMO-123\]\(<url>\).+Wpisz DEMO-123 w nowej/s,
    `${SKILL} must format DEMO-123 as [DEMO-123](<url>) in the created-issue slot and keep DEMO-123 in the type-it instruction`,
  );
  assert.equal(skill.includes("Issue utworzone (DEMO-123) — w Backlogu: <link>"), false);
  assert.equal(skill.includes(FORBIDDEN), false);
});

test("issue-writer has an eval that requires a clickable link and the captured ID in the type-it instruction", () => {
  const file = JSON.parse(read("skills/issue-writer/evals/evals.json")) as {
    evals: Array<{ id: string; expected_output: string; assertions: string[] }>;
  };
  const handoff = file.evals.find((evalCase) => evalCase.id === "handoff-repeats-created-id");
  assert.ok(handoff, "evals.json has handoff-repeats-created-id");
  const body = [handoff.expected_output, ...handoff.assertions].join("\n");
  assert.match(body, /\[DEMO-501\]\(https:\/\/linear\.app\/example\/issue\/DEMO-501\/modal-faktury-aktywuje-basic\)/);
  assert.match(body, /Wpisz DEMO-501/);
  assert.equal(body.includes(FORBIDDEN), false);
});

test("no tracked plugin file uses the generic type-it phrase", () => {
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter((path) => path !== "" && path !== THIS_TEST);
  const offenders = files.filter((path) => read(path).includes(FORBIDDEN));
  assert.deepEqual(offenders, [], `${FORBIDDEN} must not appear outside ${THIS_TEST}`);
});

const REFERENCE = "skills/issue-writer/reference.md";
const exists = (path: string) => {
  try {
    read(path);
    return true;
  } catch {
    return false;
  }
};

test("issue-writer step 7 offers plan in a subagent, plan here and stop, in that order, the first recommended", () => {
  const step7 = read(SKILL).split("### 7.")[1]?.split("## Related skills")[0] ?? "";
  const subagent = step7.indexOf("**Plan in a subagent**");
  const here = step7.indexOf("**Plan here**");
  const stop = step7.indexOf("**Stop for now**");
  assert.ok(subagent > -1 && here > subagent && stop > here, "the three options appear in order");
  assert.match(step7, /\*\*Plan in a subagent\*\* \(recommended\)/);
  assert.match(step7, /conversation language/);
  assert.match(step7, /\(reference\.md\)/);
  assert.equal(read(SKILL).includes("do **not** offer to plan it yourself in this session"), false);
});

test("issue-writer drops the subagent option where the host has no issue-planner agent", () => {
  const step7 = (read(SKILL).split("### 7.")[1] ?? "").replace(/\s+/g, " ");
  assert.match(step7, /no `issue-planner` agent[^.]*option 1 is left out[^.]*\*\*Plan here\*\* is the recommendation/s);
});

test("the issue-writer reference runs the grill and the island in the main session before dispatching issue-planner", () => {
  assert.ok(exists(REFERENCE), `${REFERENCE} exists`);
  const reference = read(REFERENCE);
  const grill = reference.indexOf("nerdway:grill");
  const island = reference.indexOf("plan-context-fanout");
  const dispatch = reference.indexOf("Dispatch `issue-planner`");
  assert.ok(grill > -1 && island > grill && dispatch > island, "grill, then the island, then the dispatch");
  assert.match(reference, /post-plan\.after-plan/);
});

test("issue-planner ships for Claude Code and Cursor without file-editing tools", () => {
  const claude = read("agents/issue-planner.md");
  assert.match(claude, /^name: issue-planner$/m);
  assert.match(claude, /^disallowedTools: Edit, Write, NotebookEdit, Agent$/m);
  const cursor = read(".cursor/agents/issue-planner.md");
  assert.match(cursor, /^name: issue-planner$/m);
  assert.match(cursor, /^tools: Read, Grep, Glob, Bash$/m);
  for (const text of [claude, cursor]) {
    assert.match(text, /never `in-progress`/);
    assert.doesNotMatch(text, /\bgh issue\b|\blinearis\b|\bglab\b|\baz boards\b/);
  }
});

test("issue-writer has eval cases for the post-create menu", () => {
  const file = JSON.parse(read("skills/issue-writer/evals/evals.json")) as { evals: Array<{ id: string }> };
  const ids = file.evals.map((evalCase) => evalCase.id);
  for (const id of [
    "post-create-menu-order",
    "post-create-menu-polish-numbered",
    "post-create-plan-in-subagent",
    "post-create-plan-here",
    "post-create-no-planner-agent",
  ]) {
    assert.ok(ids.includes(id), `evals.json has ${id}`);
  }
});

test("the post-create menu keeps Hermes and Grok Bot on their own ask tools and off the planner subagent", () => {
  const reference = read(REFERENCE).replace(/\s+/g, " ");
  assert.match(reference, /Grok Bot `SendToUser`/);
  assert.match(reference, /Hermes `clarify`/);
  assert.match(reference, /Never on Hermes or Grok Bot/);
  const step7 = (read(SKILL).split("### 7.")[1] ?? "").replace(/\s+/g, " ");
  assert.match(step7, /On Hermes, Grok Bot, or a host with no `issue-planner` agent/);
});

test("issue-writer called from the retro loop prints the hand-off without the question", () => {
  const step7 = (read(SKILL).split("### 7.")[1] ?? "").replace(/\s+/g, " ");
  assert.match(step7, /Inside `nerdway:retro`'s loop, ask nothing: print option 3 and return\./);
});
