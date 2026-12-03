import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { checkBudget, formatLine, initBudget, lowerCeilings, slackOf, validateBudgetShape, type BudgetFile, type FlowDef } from "./types/skill-budget.ts";

const USAGE = `usage: node scripts/validate-skill-budget.ts [--init | --lower] [--root <dir>]

Prints the estimated tokens (UTF-8 bytes / 4, rounded up) of every skills/*/SKILL.md, the
frontmatter of all skills, every adapters/**/*.md and every flow in skill-budget.json, and
exits 1 when a value is above its ceiling plus slackPercent, a file has no ceiling, or a
listed file is missing.
  --init   write skill-budget.json from the current tree (refuses to overwrite one)
  --lower  lower every ceiling that is above its measured value; never raises one`;

const ISSUE_WORKFLOW_CORE = [
  "skills/issue-workflow/SKILL.md",
  "adapters/statuses.md",
  "adapters/platform.md",
  "skills/issue-workflow/readiness-description-template.md",
  "adapters/vault/file.md",
  "adapters/hosts/claude-code.md",
];

// The core of issue-workflow per tracker and VCS (what every session loads),
// then one flow per phase on github+github: the core plus the phase files that
// phase reads (issue #39). Every phase ends in the session summary.
const CORE_FLOWS: Omit<FlowDef, "ceiling">[] = [
  ["github", "github"],
  ["linear", "github"],
  ["gitlab", "gitlab"],
  ["jira", "github"],
  ["ado", "ado"],
].map(([tracker, vcs]) => ({
  id: `issue-workflow/${tracker}+${vcs}`,
  files: [...ISSUE_WORKFLOW_CORE, `adapters/trackers/${tracker}.md`, `adapters/vcs/${vcs}.md`],
}));

const ISSUE_WORKFLOW_PHASES: [string, string[]][] = [
  ["planning", ["planning.md"]],
  ["implementation", ["implementation.md"]],
  ["review", ["review.md", "review-threads.md"]],
  ["close-out", ["close-out.md"]],
];

const DEFAULT_FLOWS: Omit<FlowDef, "ceiling">[] = [
  ...CORE_FLOWS,
  ...ISSUE_WORKFLOW_PHASES.map(([phase, phaseFiles]) => ({
    id: `issue-workflow/github+github/${phase}`,
    files: [...CORE_FLOWS[0].files, ...[...phaseFiles, "session-summary.md"].map((name) => `skills/issue-workflow/${name}`)],
  })),
];

const argv = process.argv.slice(2);
let root = join(dirname(fileURLToPath(import.meta.url)), "..");
let mode: "check" | "init" | "lower" = "check";
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === "--init") mode = "init";
  else if (argv[i] === "--lower") mode = "lower";
  else if (argv[i] === "--root" && argv[i + 1] !== undefined) root = argv[++i];
  else if (argv[i] === "--help" || argv[i] === "-h") {
    console.log(USAGE);
    process.exit(0);
  } else {
    console.error(`error: unknown argument ${argv[i]}\n\n${USAGE}`);
    process.exit(2);
  }
}

const budgetPath = join(root, "skill-budget.json");

function walk(dir: string, keep: (path: string) => boolean, into: Map<string, string>): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, keep, into);
    else {
      const path = relative(root, full).split(sep).join("/");
      if (keep(path)) into.set(path, readFileSync(full, "utf8"));
    }
  }
}

function readTree(extra: string[]): Map<string, string> {
  const files = new Map<string, string>();
  walk(join(root, "skills"), (path) => /^skills\/[^/]+\/SKILL\.md$/.test(path), files);
  walk(join(root, "adapters"), (path) => path.endsWith(".md"), files);
  for (const path of extra) {
    const full = join(root, path);
    if (!files.has(path) && existsSync(full)) files.set(path, readFileSync(full, "utf8"));
  }
  return files;
}

const write = (data: BudgetFile): void => writeFileSync(budgetPath, `${JSON.stringify(data, null, 2)}\n`);

if (mode === "init") {
  if (existsSync(budgetPath)) {
    console.error("error: skill-budget.json exists; edit it by hand, or use --lower");
    process.exit(1);
  }
  const tree = readTree(DEFAULT_FLOWS.flatMap((flow) => flow.files));
  write(initBudget(tree, DEFAULT_FLOWS.filter((flow) => flow.files.every((path) => tree.has(path)))));
  console.log("wrote skill-budget.json from the current tree");
}

if (!existsSync(budgetPath)) {
  console.error("error: no skill-budget.json; run with --init");
  process.exit(1);
}
const raw: unknown = JSON.parse(readFileSync(budgetPath, "utf8"));
const shape = validateBudgetShape(raw);
if (shape.length > 0) {
  console.error("skill-budget.json validation failed:");
  for (const error of shape) console.error(`  - ${error}`);
  process.exit(1);
}
let budget = raw as BudgetFile;
const files = readTree([...Object.keys(budget.ceilings), ...budget.flows.flatMap((flow) => flow.files)]);

if (mode === "lower") {
  budget = lowerCeilings(budget, files);
  write(budget);
  console.log("lowered every ceiling above its measured value in skill-budget.json");
}

const report = checkBudget(budget, files);
console.log(`tokens (est.) / ceiling (limit = ceiling + ${slackOf(budget)}%)`);
for (const line of report.lines) console.log(formatLine(line));
if (report.errors.length > 0) {
  console.error("skill budget failed:");
  for (const error of report.errors) console.error(`  - ${error}`);
  process.exit(1);
}
console.log(`OK: ${report.lines.length} budgeted values within their ceilings`);
