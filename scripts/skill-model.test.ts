import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { readFrontmatter } from "./lib/yaml.ts";
import { sectionBody } from "./types/workflow-graph.ts";

const skillsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "skills");
const skills = readdirSync(skillsDir)
  .map((name) => ({ name, path: join(skillsDir, name, "SKILL.md") }))
  .filter(({ path }) => existsSync(path))
  .map(({ name, path }) => ({ name, source: readFileSync(path, "utf8") }));

test("no skill sets a model unless it runs in a forked context", () => {
  const pinned = skills.filter(({ source }) => {
    const { fields } = readFrontmatter(source);
    return fields.model !== undefined && fields.context !== "fork";
  });
  assert.deepEqual(pinned.map(({ name }) => name), []);
});

test("no skill file promises a smaller model for issue-start or issue-close", () => {
  const files = [...skills.map(({ name }) => join(skillsDir, name, "SKILL.md")), join(skillsDir, "issue-workflow", "close-out.md"), join(skillsDir, "issue-workflow", "implementation.md")];
  assert.deepEqual(files.filter((path) => /haiku/i.test(readFileSync(path, "utf8"))), []);
});

const autoIssueMode = skills.find(({ name }) => name === "auto-issue-mode")!.source;
const stages = sectionBody(autoIssueMode, "Stages") ?? "";
const compact = (text: string) => text.replace(/\s+/g, " ");
const stageDispatch = compact(stages.split(/^1\. /m)[0]);

test("auto-issue-mode dispatches the start and wiki stages on Sonnet", () => {
  assert.match(stageDispatch, /Dispatch stages 1 and 6 with `model: sonnet`\./);
  assert.equal(autoIssueMode.match(/model: sonnet/g)?.length, 1);
});

test("auto-issue-mode leaves stages 2 to 5 on the session model", () => {
  assert.match(stageDispatch, /Stages 2, 3, 4 and 5 set no model and inherit the session model\./);
  const numbered = stages.split(/^(?=\d\. \*\*)/m).filter((text) => /^[2-5]\. /.test(text));
  assert.equal(numbered.length, 4);
  assert.deepEqual(numbered.filter((text) => /model:\s*["'`]?(sonnet|haiku|opus|fable|claude)/i.test(text)), []);
});

test("auto-issue-mode goes on where the subagent tool takes no model", () => {
  assert.match(stageDispatch, /A host whose subagent tool takes no model runs stages 1 and 6 on its default model and the run goes on\./);
});
