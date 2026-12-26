import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { flowPrints } from "./lib/flow-prints.ts";
import { checkBudget, formatLine, initBudget, lowerCeilings, slackOf, validateBudgetShape, type BudgetFile, type FlowDef } from "./types/skill-budget.ts";

const USAGE = `usage: node scripts/validate-skill-budget.ts [--init | --lower] [--root <dir>]

Prints the estimated tokens (UTF-8 bytes / 4, rounded up) of every skills/*/SKILL.md, the
frontmatter of all skills, every adapters/**/*.md and every flow in skill-budget.json (its
files plus what skill-start.ts and adapter-op.ts print to it on an example platform), and
exits 1 when a value is above its ceiling plus slackPercent, a file has no ceiling, or a
listed file is missing.
  --init   write skill-budget.json from the current tree (refuses to overwrite one)
  --lower  lower every ceiling that is above its measured value; never raises one`;

const ISSUE_WORKFLOW_CORE = ["skills/issue-workflow/SKILL.md", "adapters/statuses.md", "adapters/tracker-roles.md", "skills/issue-workflow/readiness-description-template.md"];

const CORE_FLOWS: Omit<FlowDef, "ceiling">[] = [
  ["github", "github"],
  ["linear", "github"],
  ["gitlab", "gitlab"],
  ["jira", "github"],
  ["ado", "ado"],
].map(([tracker, vcs]) => ({ id: `issue-workflow/${tracker}+${vcs}`, platform: tracker, files: ISSUE_WORKFLOW_CORE }));

const CHECKPOINT_WRITES = ["page.prepend-capped", "page.bump-updated", "log.append"];
const ISSUE_CLOSE = ["issue.resolve-from-branch", "issue.read-relations", "pr.view", "pr.view-base", "pr.edit-body", "pr.mark-ready", "pr.merge", 'trackers --section "Children on close"', 'vcs --section "Magic words"', 'vcs --section "Merge methods"'];

const ISSUE_WORKFLOW_PHASES: { phase: string; files: string[]; operations?: string[] }[] = [
  { phase: "planning", files: ["skills/issue-workflow/planning.md", "skills/issue-workflow/after-plan.md"] },
  { phase: "implementation", files: ["skills/issue-workflow/implementation.md", "adapters/platform.md"] },
  { phase: "review", files: ["skills/issue-workflow/review.md", "skills/issue-workflow/review-threads.md"] },
  { phase: "close-out", files: ["skills/issue-workflow/close-out.md"], operations: ISSUE_CLOSE },
];

const DEFAULT_FLOWS: Omit<FlowDef, "ceiling">[] = [
  ...CORE_FLOWS,
  ...ISSUE_WORKFLOW_PHASES.map(({ phase, files, operations = [] }) => ({
    id: `issue-workflow/github+github/${phase}`,
    platform: "github",
    files: [...ISSUE_WORKFLOW_CORE, ...files, "skills/issue-workflow/session-summary.md"],
    operations: [...operations, ...CHECKPOINT_WRITES],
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

function printedFlows(flows: Omit<FlowDef, "ceiling">[], tree: ReadonlyMap<string, string>): Map<string, string> {
  return new Map(flows.filter(({ platform }) => platform !== undefined).map((flow) => [flow.id, flowPrints(root, flow, flow.files.map((path) => tree.get(path) ?? ""))]));
}

const write = (data: BudgetFile): void => writeFileSync(budgetPath, `${JSON.stringify(data, null, 2)}\n`);

if (mode === "init") {
  if (existsSync(budgetPath)) {
    console.error("error: skill-budget.json exists; edit it by hand, or use --lower");
    process.exit(1);
  }
  const tree = readTree(DEFAULT_FLOWS.flatMap((flow) => flow.files));
  const flows = DEFAULT_FLOWS.filter((flow) => flow.files.every((path) => tree.has(path)));
  write(initBudget(tree, flows, printedFlows(flows, tree)));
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
const printed = printedFlows(budget.flows, files);

if (mode === "lower") {
  budget = lowerCeilings(budget, files, printed);
  write(budget);
  console.log("lowered every ceiling above its measured value in skill-budget.json");
}

const report = checkBudget(budget, files, printed);
console.log(`tokens (est.) / ceiling (limit = ceiling + ${slackOf(budget)}%)`);
for (const line of report.lines) console.log(formatLine(line));
if (report.errors.length > 0) {
  console.error("skill budget failed:");
  for (const error of report.errors) console.error(`  - ${error}`);
  process.exit(1);
}
console.log(`OK: ${report.lines.length} budgeted values within their ceilings`);
