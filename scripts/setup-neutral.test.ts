import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const AGENT_FACING = /^(skills|adapters|agents|workflows|\.cursor\/agents)\//;
const SINGLE_FILES = new Set(["workflow-graph.json", "CONTEXT.md", "README.md"]);

function inScope(path: string): boolean {
  if (SINGLE_FILES.has(path) || AGENT_FACING.test(path)) return true;
  if (/^hooks\//.test(path)) return !path.endsWith(".test.ts");
  return /^docs\/[^/]+\.md$/.test(path);
}

const files = execFileSync("git", ["ls-files"], { cwd: repoRoot, encoding: "utf8" })
  .split("\n")
  .filter((path) => path !== "" && inScope(path));

interface Literal {
  name: string;
  pattern: RegExp;
  allowed?: string[];
}

const LITERALS: Literal[] = [
  { name: "a concrete MCP server or tool name", pattern: /mcp__[A-Za-z0-9]/ },
  { name: "a tool search for one connector's name", pattern: /\+nerdbrain\b/ },
  { name: "a subfolder of one vault", pattern: /5-wiki/, allowed: ["docs/UPGRADING.md"] },
  { name: "a fixed index heading", pattern: /## Projekty|Wiki Index::/ },
  { name: "a fixed language for guides", pattern: /natural Polish|Kroki ręczne|Historia i powiązania/ },
  {
    name: "the older guides heading outside its backward-compatibility note",
    pattern: /## Dokumentacja/,
    allowed: ["skills/nerd-personal-docs/SKILL.md", "docs/UPGRADING.md"],
  },
  { name: "the older start-commit subject outside the trace check", pattern: /Rozpoczęcie prac nad/, allowed: ["adapters/statuses.md"] },
  { name: "a personal hook script", pattern: /nerdbrain-load\.sh/ },
  { name: "a pointer to the user's own rule files for the wiki rules", pattern: /user rules \/ `?AGENTS\.md|write triggers[^.]*CLAUDE\.md/ },
];

function offenders(literal: Literal): string[] {
  const found: string[] = [];
  for (const path of files) {
    if (literal.allowed?.includes(path)) continue;
    readFileSync(join(repoRoot, path), "utf8")
      .split("\n")
      .forEach((line, index) => {
        if (literal.pattern.test(line)) found.push(`${path}:${index + 1}`);
      });
  }
  return found;
}

test("the scan covers skills, adapters, agents, hooks, workflows, the contract and the documents for humans", () => {
  for (const path of [
    "adapters/vault/mcp.md",
    "agents/plan-gatherer.md",
    ".cursor/agents/plan-gatherer.md",
    "hooks/session-start.ts",
    "skills/nerdbrain-wiki/SKILL.md",
    "skills/nerd-personal-docs/evals/evals.json",
    "workflows/plan-context-fanout.js",
    "workflow-graph.json",
    "docs/ARCHITECTURE.md",
  ]) {
    assert.ok(files.includes(path), `${path} is scanned`);
  }
  assert.equal(files.some((path) => path.startsWith("docs/adr/") || path.endsWith(".test.ts")), false);
});

test("the write triggers of the entity page ship with the plugin, in the file nerdbrain-wiki names", () => {
  const skill = readFileSync(join(repoRoot, "skills/nerdbrain-wiki/SKILL.md"), "utf8");
  assert.match(skill, /\(triggers\.md\)/);
  const triggers = readFileSync(join(repoRoot, "skills/nerdbrain-wiki/triggers.md"), "utf8");
  for (const section of ["Purpose", "Stack", "Commands", "Conventions", "Gotchas", "Decisions", "Checkpoints", "Active context", "References"]) {
    assert.match(triggers, new RegExp(`\\| ${section} \\|`), section);
  }
  assert.match(triggers, /never run git against the wiki/i);
});

for (const literal of LITERALS) {
  test(`no scanned file holds ${literal.name}`, () => {
    assert.deepEqual(offenders(literal), []);
  });
}

// A check written into a user's issue must run in the user's repository. A script of
// this plugin (`node scripts/<name>.ts`) exists only here, so no agent-facing text may
// hand it out as a check. The text is folded first: the offending phrase wraps lines.
const PLUGIN_SCRIPT_CHECK = /check: `?node (?:"?\$\{CLAUDE_PLUGIN_ROOT\}"?\/)?scripts\/[\w.-]+\.ts/g;

test("no agent-facing file hands out a script of this plugin as the check of a user's criterion", () => {
  const found: string[] = [];
  for (const path of files.filter((candidate) => AGENT_FACING.test(candidate))) {
    const text = readFileSync(join(repoRoot, path), "utf8").replace(/\s+/g, " ");
    for (const match of text.matchAll(PLUGIN_SCRIPT_CHECK)) found.push(`${path}: ${match[0]}`);
  }
  assert.deepEqual(found, []);
});

const DOCUMENTATION_STYLE_SKILL = "skills/nerd-documentation-write/";
const POLISH_LETTER = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;
const POLISH_WORD = /\b(?:nie|jest|oraz|przez|dla|tego|jak|czy|lub|bez|albo|tylko|jako|przy)\b/i;

test("no file of nerd-documentation-write holds Polish text", () => {
  const scanned = files.filter((path) => path.startsWith(DOCUMENTATION_STYLE_SKILL));
  assert.ok(scanned.includes(`${DOCUMENTATION_STYLE_SKILL}SKILL.md`), "the skill itself is scanned");

  const found: string[] = [];
  for (const path of scanned) {
    readFileSync(join(repoRoot, path), "utf8")
      .split("\n")
      .forEach((line, index) => {
        if (POLISH_LETTER.test(line) || POLISH_WORD.test(line)) found.push(`${path}:${index + 1}`);
      });
  }
  assert.deepEqual(found, []);
});

const PLUGIN_ROOT_STOP =
  "If `${CLAUDE_PLUGIN_ROOT}` was not substituted, the plugin root is two directories up from this skill's base directory; " +
  "when no `adapters/` directory is there, stop with " +
  "`nerdway plugin root not found: this skill needs the nerdway plugin install (README, Install)` " +
  "and improvise no tracker or VCS command.";

const NAMES_PLUGIN_ROOT = /CLAUDE_PLUGIN_ROOT|plugin root/;

function folded(text: string): string {
  return text.replace(/\s+/g, " ");
}

function occurrences(text: string, part: string): number {
  return text.split(part).length - 1;
}

const skillNames = [...new Set(files.filter((path) => path.startsWith("skills/")).map((path) => path.split("/")[1]))].sort();

function namesPluginRoot(skill: string): boolean {
  return files
    .filter((path) => path.startsWith(`skills/${skill}/`) && !path.includes("/evals/"))
    .some((path) => NAMES_PLUGIN_ROOT.test(readFileSync(join(repoRoot, path), "utf8")));
}

const pluginRootSkills = skillNames.filter(namesPluginRoot);
const standaloneSkills = skillNames.filter((skill) => !namesPluginRoot(skill));

test("the skills that need the plugin root and the standalone skills are both found", () => {
  assert.ok(pluginRootSkills.includes("issue-workflow"), "issue-workflow needs the plugin root");
  assert.ok(pluginRootSkills.includes("bootstrap-clis"), "bootstrap-clis needs the plugin root");
  assert.ok(standaloneSkills.includes("tdd"), "tdd is standalone");
});

test("every skill that resolves the plugin root carries the stop sentence exactly once and no second fallback", () => {
  const wrong: string[] = [];
  for (const skill of pluginRootSkills) {
    const text = folded(readFileSync(join(repoRoot, "skills", skill, "SKILL.md"), "utf8"));
    const stops = occurrences(text, PLUGIN_ROOT_STOP);
    const fallbacks = occurrences(text, "two directories up");
    if (stops !== 1 || fallbacks !== 1) wrong.push(`${skill}: ${stops} stop sentence(s), ${fallbacks} fallback(s)`);
  }
  assert.deepEqual(wrong, []);
});

function readmeSection(heading: string): string {
  const readme = readFileSync(join(repoRoot, "README.md"), "utf8");
  const start = readme.indexOf(`\n${heading}\n`);
  assert.ok(start >= 0, `README has ${heading}`);
  const rest = readme.slice(start + heading.length + 2);
  const end = rest.search(/\n#{1,3} /);
  return end < 0 ? rest : rest.slice(0, end);
}

test("the README section for other agents names exactly the standalone skills and sends the rest to the plugin install", () => {
  const section = readmeSection("### Other agents");
  const named = skillNames.filter((skill) => section.includes(`\`${skill}\``));
  assert.deepEqual(named, standaloneSkills);
  const command = section.match(/npx skills add nerdway\/nerdway[^\n]*/g) ?? [];
  assert.equal(command.length, 1, "one install command");
  assert.deepEqual(command[0].split(/\s+/).filter((word) => skillNames.includes(word)).sort(), standaloneSkills);
  assert.match(section, /plugin/);
  assert.match(section, /\(#claude-code\)/);
  assert.match(section, /\(#cursor\)/);
});
