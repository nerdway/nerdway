import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { readFrontmatter } from "./lib/yaml.ts";
import { sectionBody } from "./types/workflow-graph.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { adapters } = JSON.parse(readFileSync(join(root, "workflow-graph.json"), "utf8"));
const OPERATIONS: string[] = [...adapters.trackers.operations, ...adapters.vcs.operations].map((operation) => operation.id);

const STANDALONE = ["tdd"];

const skills = readdirSync(join(root, "skills"))
  .filter((name) => existsSync(join(root, "skills", name, "SKILL.md")))
  .map((name) => ({ name, body: readFrontmatter(readFileSync(join(root, "skills", name, "SKILL.md"), "utf8")).body.replace(/\s+/g, " ") }));
const naming = skills.filter(({ body }) => OPERATIONS.some((operation) => body.includes(`\`${operation}\``)));

test("the skills that name a tracker or VCS operation are found", () => {
  assert.deepEqual(naming.map(({ name }) => name), [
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
    "nerd-orchestrate",
    "nerd-personal-docs",
    "nerdbrain-wiki",
    "new-project-workflow",
    "project-continue",
    "retro",
    "tdd",
  ]);
});

for (const { name, body } of naming.filter((skill) => !STANDALONE.includes(skill.name))) {
  test(`${name} resolves single operations and keeps the full read as the fallback`, () => {
    assert.match(body, /node "?\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/adapter-op\.ts"? <trackers\|vcs> <name> <operation-id>/);
    assert.match(body, /`--no-cli` once [^.]*`## CLI` was printed/);
    assert.match(body, /`--section "<heading>"`/);
    assert.match(body, /Without a shell, or when the resolver cannot run, read (?:the|both) (?:tracker )?adapter/);
  });
}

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
  assert.match(byHand, /`## Issue ID`/);
  assert.match(byHand, /goes into no command/);
  assert.match(byHand, /`grok-bot`, `hermes`, `claude-code`, `cursor`/);
  assert.match(byHand, /`## Tier` of `adapters\/vault\/mcp\.md`/);
});
