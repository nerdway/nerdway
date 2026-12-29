import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { readFrontmatter } from "./lib/yaml.ts";
import { sectionBody } from "./types/workflow-graph.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { adapters } = JSON.parse(readFileSync(join(root, "workflow-graph.json"), "utf8"));
const operationsOf = (...axes: string[]): string[] => axes.flatMap((axis) => adapters[axis].operations.map((operation: { id: string }) => operation.id));

const STANDALONE = ["debug", "nerd-documentation-write", "tdd"];
const SET_UP = ["bind-statuses", "board-setup", "determine-platform", "new-project-workflow"];

const skills = readdirSync(join(root, "skills"))
  .filter((name) => existsSync(join(root, "skills", name, "SKILL.md")))
  .map((name) => ({ name, body: readFrontmatter(readFileSync(join(root, "skills", name, "SKILL.md"), "utf8")).body.replace(/\s+/g, " ") }));

const FALLBACK = "Without a shell, or when the script cannot run, follow *By hand* in `${CLAUDE_PLUGIN_ROOT}/adapters/platform.md`.";
const BY_ID =
  "**Operations.** Run what `node ${CLAUDE_PLUGIN_ROOT}/scripts/adapter-op.ts <operation-id>` prints: the command of the configured platform, its values filled in. " +
  "Put `trackers` or `vcs` before `auth.check`; add `--no-cli` once that adapter's `## CLI` was printed; `<axis> --section \"<heading>\"` prints one section. " +
  `On an error do what it says, never another platform's command. ${FALLBACK}`;
const EXPLICIT =
  "**Operations.** Fill in and run what `node ${CLAUDE_PLUGIN_ROOT}/scripts/adapter-op.ts <axis> <adapter> <operation-id>` prints: the command of the adapter you name, whatever the config says. " +
  "Add `--no-cli` once that adapter's `## CLI` was printed; `<axis> <adapter> --section \"<heading>\"` prints one section. " +
  FALLBACK;

const naming = (...axes: string[]) =>
  skills.filter(({ body }) => operationsOf(...axes).some((operation) => body.replace(BY_ID, "").includes(`\`${operation}\``))).map(({ name }) => name);

const WRITES_ENTITY_PAGE_COPY = ["determine-platform", "new-project-workflow"];

const CHOOSING_RULES: [string, RegExp][] = [
  ["builds the path of a tracker or VCS adapter", /adapters\/(?:trackers|vcs)\/<(?:tracker|vcs)>\.md/],
  ["builds the path of a host adapter", /adapters\/hosts\/<host>\.md/],
  ["points at another skill's way of resolving the platform", /resolve the platform exactly as|read it exactly as `determine-platform`/i],
  ["lists host signals", /`GROK_BOT`|`HERMES_AGENT`|`CURSOR_TRACE_ID`/],
  ["checks that an adapter file exists", /not available yet in this plugin version/],
];

test("the skills that name a tracker or VCS operation are found", () => {
  assert.deepEqual(naming("trackers", "vcs"), [
    "auto-issue-mode",
    "bind-statuses",
    "board-setup",
    "determine-platform",
    "grill",
    "issue-close",
    "issue-next-step",
    "issue-start",
    "issue-workflow",
    "issue-writer",
    "nerd-autopilot",
    "nerd-orchestrate",
    "nerd-personal-docs",
    "nerdbrain-wiki",
    "new-project-workflow",
    "project-continue",
    "retro",
    "tdd",
  ]);
});

for (const name of naming(...Object.keys(adapters)).filter((skill) => !STANDALONE.includes(skill))) {
  const { body } = skills.find((skill) => skill.name === name) as { body: string };
  const setsUp = SET_UP.includes(name);
  test(`${name} asks for an operation ${setsUp ? "of the adapter it is setting up" : "by its ID alone"}, with By hand as the only fallback`, () => {
    assert.equal(body.split(setsUp ? EXPLICIT : BY_ID).length - 1, 1, "the operations paragraph, once");
    assert.equal(body.split("adapter-op.ts <").length - 1, 1, "no second call form");
  });
}

test("no skill carries a rule for choosing an adapter", () => {
  const wrong = skills.flatMap(({ name, body }) => CHOOSING_RULES.filter(([, pattern]) => pattern.test(body)).map(([rule]) => `${name} ${rule}`));
  assert.deepEqual(wrong, []);
});

test("only the skills that keep the entity-page copy of the platform name it as a source", () => {
  const naming = skills.filter(({ body }) => /legacy `linear:`|entity page (?:frontmatter )?`platform:`|else `platform:` on the entity page/.test(body)).map(({ name }) => name);
  assert.deepEqual(naming, WRITES_ENTITY_PAGE_COPY);
});

test("a standalone skill does not depend on the plugin root", () => {
  for (const name of STANDALONE) {
    const skill = skills.find((candidate) => candidate.name === name);
    assert.ok(skill);
    assert.doesNotMatch(skill.body, /adapter-op\.ts|CLAUDE_PLUGIN_ROOT/);
  }
});

test("a host without a shell has one recipe for choosing an adapter, By hand in platform.md", () => {
  const byHand = (sectionBody(readFileSync(join(root, "adapters", "platform.md"), "utf8"), "By hand") ?? "").replace(/\s+/g, " ");
  assert.match(byHand, /`adapters\/trackers\/<tracker>\.md`/);
  assert.match(byHand, /`adapters\/vcs\/<vcs>\.md`/);
  assert.match(byHand, /`agent_tracker`/);
  assert.match(byHand, /never fall back to another platform/);
  assert.match(byHand, /`statuses`[^.]*`## Statuses`/);
  assert.match(byHand, /skip text under the heading of another strategy \(`### native`, `### label`, `### comment`\)/);
  assert.match(byHand, /`## Issue ID`/);
  assert.match(byHand, /goes into no command/);
  assert.match(byHand, /`grok-bot`, `hermes`, `claude-code`, `cursor`/);
  assert.match(byHand, /`## Tier` of `adapters\/vault\/mcp\.md`/);
});
