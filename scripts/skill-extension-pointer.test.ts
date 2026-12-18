import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Every skill reads its `before` extensions at its start and its `after`
// extensions at its end through one shared recipe, adapters/skill-extensions.md.

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const skills = readdirSync(join(repoRoot, "skills"))
  .filter((name) => statSync(join(repoRoot, "skills", name)).isDirectory())
  .sort();

function skillExtensionPointer(skill: string): string {
  return (
    "**Skill extensions.** Before the first step run " +
    `\`node <base>/../../scripts/skill-extensions.ts load ${skill} before\`, with ` +
    "`<base>` this skill's base directory, and after the last step the same with " +
    "`after`. Follow what it prints; a failed command or a missing script means no extensions."
  );
}

function folded(text: string): string {
  return text.replace(/\s+/g, " ");
}

function body(text: string): string {
  const normalized = text.replace(/\r\n/g, "\n");
  const end = normalized.indexOf("\n---", 4);
  return normalized.slice(end + 4);
}

test("every skill carries the pointer once, with its own name, as the paragraph right below its title", () => {
  assert.ok(skills.length >= 20, "the skills are found");
  const wrong: string[] = [];
  for (const skill of skills) {
    const text = body(readFileSync(join(repoRoot, "skills", skill, "SKILL.md"), "utf8"));
    const pointer = skillExtensionPointer(skill);
    const count = folded(text).split(pointer).length - 1;
    const paragraphs = text.trim().split(/\n\s*\n/);
    const titleAt = paragraphs.findIndex((paragraph) => paragraph.startsWith("# "));
    const below = folded(paragraphs[titleAt + 1] ?? "");
    if (count !== 1 || below !== pointer) wrong.push(`${skill}: ${count} pointer(s), below the title: ${below.slice(0, 60)}`);
    const others = [...folded(text).matchAll(/skill-extensions\.ts load ([a-z0-9-]+)/g)].map((match) => match[1]).filter((name) => name !== skill);
    if (others.length > 0) wrong.push(`${skill}: loads the extensions of ${others.join(", ")}`);
  }
  assert.deepEqual(wrong, []);
});

test("the pointer names a script that exists, two directories up from a skill's base directory", () => {
  assert.ok(existsSync(join(repoRoot, "skills", "tdd", "..", "..", "scripts", "skill-extensions.ts")));
});

test("the pointer does not make a standalone skill depend on the plugin root", () => {
  assert.doesNotMatch(skillExtensionPointer("tdd"), /CLAUDE_PLUGIN_ROOT|plugin root/);
});

test("the recipe states the judging of when, precedence, the applied line, the skipped and invalid cases and the merge exception", () => {
  const recipe = folded(readFileSync(join(repoRoot, "adapters", "skill-extensions.md"), "utf8"));
  assert.match(recipe, /Judge each file's `when` against the current situation the way a skill's `description` is judged/);
  assert.match(recipe, /An applied extension takes precedence over the skill's own text where they conflict/);
  assert.match(recipe, /`Applied skill extension: <extension-name> \(<skill-name>\/<slot>\/<file>\)`/);
  assert.match(recipe, /Print nothing when none applies/);
  assert.match(recipe, /`Skipped:`/);
  assert.match(recipe, /`Skill extensions not applied`: the config is invalid\. Apply none/);
  assert.match(recipe, /merged entry by entry, unlike the keys `platform\.md` replaces whole/);
  assert.match(recipe, /hooks still run/);
});

test("platform.md names the entry-by-entry exception and the extensions reserved name", () => {
  const platform = folded(readFileSync(join(repoRoot, "adapters", "platform.md"), "utf8"));
  assert.match(platform, /`issue_gate` and `skill_extensions` merge entry by entry/);
  assert.match(platform, /`extensions` are reserved names/);
});
