import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { lengthErrors, readSkillDescriptions, triggerErrors, type SkillSource } from "./skill-descriptions.ts";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

const skill = (name: string, frontmatter: string): SkillSource => ({ name, source: `---\nname: ${name}\n${frontmatter}\n---\n\n# Body\n` });
const demo = (description: string) => skill("demo", `description: >-\n  ${description}`);

test("300 characters pass and 301 fail with the measured length", () => {
  assert.deepEqual(lengthErrors([demo("x".repeat(300))]), []);
  assert.deepEqual(lengthErrors([demo("x".repeat(301))]), ["demo: description is 301 characters, the limit is 300"]);
});

test("when_to_use counts towards the limit", () => {
  const both = skill("demo", `description: ${"x".repeat(200)}\nwhen_to_use: ${"y".repeat(100)}`);
  assert.equal(lengthErrors([both]).length, 1);
});

test("a skill only the user can start has no limit and needs no entry", () => {
  const manual = skill("manual", `disable-model-invocation: true\ndescription: ${"x".repeat(400)}`);
  assert.deepEqual(lengthErrors([manual]), []);
  assert.deepEqual(triggerErrors([manual], {}), []);
});

test("a phrase counts across a line break, in any letter case and in when_to_use", () => {
  const source = skill("demo", "description: >-\n  Use for \"Powiąż\n  statusy\".\nwhen_to_use: also for status labels");
  assert.deepEqual(triggerErrors([source], { demo: ["powiąż statusy", "Status Labels"] }), []);
});

test("a phrase that is missing, or stands only inside a longer word, is an error", () => {
  for (const [text, phrase] of [["Close the issue", "merge"], ["zamknijcie to", "zamknij"], ["owner/repo#123", "#123"], ["łgh", "gh"], ["#1234", "#123"]]) {
    assert.deepEqual(triggerErrors([demo(text)], { demo: [phrase] }), [`demo: the description lacks the trigger phrase "${phrase}"`], text);
  }
});

test("punctuation around a phrase and inside it is taken literally", () => {
  assert.deepEqual(triggerErrors([demo("Reconcile with `--all`, what's next? (a.b)")], { demo: ["--all", "what's next", "a.b"] }), []);
  assert.equal(triggerErrors([demo("axb")], { demo: ["a.b"] }).length, 1);
});

test("a skill without phrases and an entry without a model-invocable skill are errors", () => {
  const manual = skill("manual", "disable-model-invocation: true\ndescription: by hand");
  assert.deepEqual(triggerErrors([demo("text")], {}), ["demo: no trigger phrases in skill-triggers.json"]);
  assert.deepEqual(triggerErrors([demo("text")], { demo: [] }), ["demo: no trigger phrases in skill-triggers.json"]);
  assert.deepEqual(triggerErrors([manual], { manual: ["by hand"], gone: ["x"] }), [
    "manual: listed in skill-triggers.json, but only the user can start it",
    "gone: listed in skill-triggers.json, but there is no such skill",
  ]);
});

test("a triggers file that is not a map of phrase lists is an error", () => {
  for (const broken of [[], null, { demo: "text" }, { demo: [""] }, { demo: [1] }]) {
    assert.deepEqual(triggerErrors([demo("text")], broken), ["skill-triggers.json must map each skill name to a list of non-empty phrases"]);
  }
});

test("unreadable frontmatter and a missing description are errors, not a pass", () => {
  assert.match(lengthErrors([{ name: "demo", source: "# no frontmatter" }])[0], /^demo: /);
  assert.deepEqual(lengthErrors([skill("demo", "argument-hint: x")]), ["demo: no description"]);
});

test("every trigger phrase stands in the description of its skill", () => {
  const { skills, triggers } = readSkillDescriptions(repoRoot);
  assert.ok(skills.length >= 20);
  assert.deepEqual(triggerErrors(skills, triggers), []);
});

test("every model-invocable description fits the limit", () => {
  assert.deepEqual(lengthErrors(readSkillDescriptions(repoRoot).skills), []);
});

function validate(description: string, triggers: Record<string, string[]>): ReturnType<typeof spawnSync> {
  const root = mkdtempSync(join(tmpdir(), "skill-descriptions-"));
  try {
    mkdirSync(join(root, "skills", "demo"), { recursive: true });
    writeFileSync(join(root, "skills", "demo", "SKILL.md"), demo(description).source);
    writeFileSync(join(root, "skill-triggers.json"), JSON.stringify(triggers));
    return spawnSync(process.execPath, [join(repoRoot, "scripts", "validate-skill-descriptions.ts"), root], { encoding: "utf8" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("the validator exits 0 on a good tree and 1 with every error on a bad one", () => {
  const good = validate("Use for close out", { demo: ["close out"] });
  assert.equal(good.status, 0, String(good.stderr));
  assert.match(String(good.stdout), /^OK: 1 /);
  const bad = validate("x".repeat(301), { demo: ["close out"] });
  assert.equal(bad.status, 1);
  assert.match(String(bad.stderr), /the limit is 300[\s\S]*lacks the trigger phrase "close out"/);
});
