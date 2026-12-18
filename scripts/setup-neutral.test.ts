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

for (const literal of LITERALS) {
  test(`no scanned file holds ${literal.name}`, () => {
    assert.deepEqual(offenders(literal), []);
  });
}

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
