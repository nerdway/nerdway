import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { readFrontmatter } from "./lib/yaml.ts";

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
