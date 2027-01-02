import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { checkPhaseFiles, isPhaseFileName, phaseFilesFromSkill } from "./lib/phase-files.ts";
import { sectionBody } from "./types/workflow-graph.ts";

const root = join(import.meta.dirname, "..");
const SKILL_DIR = "skills/issue-workflow";

const table = (...files: string[]) =>
  ["# Skill", "", "### Phase files", "", "| Phase | File | Read it when |", "|---|---|---|", ...files.map((file) => `| x | \`${file}\` | y |`), "", "## Next"].join("\n");

const input = (skillText: string, dirFiles: string[], ceilings: Record<string, number> = {}) => ({
  skillText,
  dirFiles,
  skillDir: "skills/s",
  ceilings: { ...Object.fromEntries(dirFiles.map((name) => [`skills/s/${name}`, 1])), ...ceilings },
});

test("templates and SKILL.md are not phase files", () => {
  assert.equal(isPhaseFileName("planning.md"), true);
  assert.equal(isPhaseFileName("SKILL.md"), false);
  assert.equal(isPhaseFileName("plan-template.md"), false);
  assert.equal(isPhaseFileName("evals"), false);
});

test("the table yields its file names in order and stops at the next heading", () => {
  assert.deepEqual(phaseFilesFromSkill(table("a.md", "b.md") + "\n| x | `c.md` | y |"), ["a.md", "b.md"]);
  assert.deepEqual(phaseFilesFromSkill("# no table"), []);
});

test("a consistent table and directory pass", () => {
  assert.deepEqual(checkPhaseFiles(input(table("a.md", "b.md"), ["SKILL.md", "a.md", "b.md", "x-template.md"])), []);
});

test("a named phase file that does not exist fails", () => {
  const errors = checkPhaseFiles(input(table("a.md", "gone.md"), ["SKILL.md", "a.md"]));
  assert.deepEqual(errors, ["skills/s/SKILL.md: names phase file gone.md, which does not exist"]);
});

test("a phase file the table does not name fails", () => {
  const errors = checkPhaseFiles(input(table("a.md"), ["SKILL.md", "a.md", "stray.md"]));
  assert.deepEqual(errors, ["skills/s/stray.md: phase file not named in the `### Phase files` table"]);
});

test("a missing table, a duplicate row and a phase file without a budget ceiling fail", () => {
  assert.match(checkPhaseFiles(input("# none", ["SKILL.md"])).join("\n"), /no `### Phase files` table/);
  assert.match(checkPhaseFiles(input(table("a.md", "a.md"), ["SKILL.md", "a.md"])).join("\n"), /named twice/);
  const noCeiling = checkPhaseFiles({ skillText: table("a.md"), dirFiles: ["SKILL.md", "a.md"], skillDir: "skills/s", ceilings: {} });
  assert.deepEqual(noCeiling, ["skills/s/a.md: no ceiling in skill-budget.json"]);
});

test("issue-workflow names every phase file next to SKILL.md, and each exists and has a ceiling", () => {
  const skillText = readFileSync(join(root, SKILL_DIR, "SKILL.md"), "utf8");
  const dirFiles = readdirSync(join(root, SKILL_DIR));
  const { ceilings } = JSON.parse(readFileSync(join(root, "skill-budget.json"), "utf8")) as { ceilings: Record<string, number> };
  assert.deepEqual(checkPhaseFiles({ skillText, dirFiles, skillDir: SKILL_DIR, ceilings }), []);
});

test("issue-workflow keeps a summary per phase file and stops when a phase file cannot be read", () => {
  const skillText = readFileSync(join(root, SKILL_DIR, "SKILL.md"), "utf8");
  const summaries = /### Phase summaries\n([\s\S]*?)\n## /.exec(skillText);
  assert.ok(summaries, "SKILL.md has ### Phase summaries");
  for (const file of phaseFilesFromSkill(skillText)) assert.match(summaries[1], new RegExp(`\\(\`${file.replace(".", "\\.")}\`\\)`), file);
  assert.match(summaries[1].replace(/\s+/g, " "), /if the phase file cannot be read, stop and report/);
  assert.match(summaries[1].replace(/\s+/g, " "), /never run a phase from its summary alone/);
});

test("the hard gates of issue-workflow forbid bringing up a merge in every phase, and ask for the phase file before describing a phase", () => {
  const skillText = readFileSync(join(root, SKILL_DIR, "SKILL.md"), "utf8");
  const gates = (sectionBody(skillText, "Hard gates (do not skip)") ?? "").replace(/\s+/g, " ");
  assert.match(gates, /In every phase, until the user asks to close or merge, [^.]*propose no merge, no close and no merge method/);
  assert.match(gates, /`merge:` line of the start-up output/);
  assert.match(gates, /Before you describe a phase to the user, read its phase file/);
  const phaseFiles = (/### Phase files\n([\s\S]*?)\n### /.exec(skillText)?.[1] ?? "").replace(/\s+/g, " ");
  assert.match(phaseFiles, /before you describe that phase to the user \(hard gate 5\)/);
});
