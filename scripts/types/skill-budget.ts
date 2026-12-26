// Token budget of what the plugin makes an agent read: every skills/*/SKILL.md,
// the summed frontmatter of all skills, every adapters/**/*.md, and declared flows
// (the files one session loads together, plus what the scripts print to it). The estimate is ceil(UTF-8 bytes / 4):
// a stable trend guard, never a claim about billed tokens.

import { frontmatterText } from "../lib/yaml.ts";

export const DEFAULT_SLACK_PERCENT = 5;

export interface FlowDef {
  id: string;
  files: string[];
  platform?: string;
  operations?: string[];
  ceiling: number;
}

export interface BudgetFile {
  slackPercent?: number;
  frontmatter: number;
  ceilings: Record<string, number>;
  flows: FlowDef[];
}

/** Tracked text files by repo-relative path (forward slashes). */
export type FileMap = ReadonlyMap<string, string>;

export type PrintedFlows = ReadonlyMap<string, string>;

export interface BudgetLine {
  kind: "file" | "frontmatter" | "flow";
  id: string;
  measured: number;
  ceiling: number | undefined;
  limit: number | undefined;
}

export interface BudgetReport {
  lines: BudgetLine[];
  errors: string[];
}

export function estimateTokens(content: string): number {
  return Math.ceil(Buffer.byteLength(content, "utf8") / 4);
}

/** The files that must carry a ceiling: each skill's SKILL.md and each adapter. */
export function budgetedPaths(files: FileMap): string[] {
  return [...files.keys()]
    .filter((path) => /^skills\/[^/]+\/SKILL\.md$/.test(path) || /^adapters\/.+\.md$/.test(path))
    .sort();
}

export function frontmatterTotal(files: FileMap): number {
  return budgetedPaths(files)
    .filter((path) => path.startsWith("skills/"))
    .reduce((sum, path) => sum + estimateTokens(frontmatterText(files.get(path) as string)), 0);
}

function flowTotal(flow: Omit<FlowDef, "ceiling">, files: FileMap, printed: PrintedFlows): number {
  const texts = [...flow.files.map((path) => files.get(path) ?? ""), printed.get(flow.id) ?? ""];
  return texts.reduce((sum, text) => sum + estimateTokens(text), 0);
}

const lacksPrint = (flow: Omit<FlowDef, "ceiling">, printed: PrintedFlows): boolean => flow.platform !== undefined && !printed.has(flow.id);

export function slackOf(budget: Pick<BudgetFile, "slackPercent">): number {
  return budget.slackPercent ?? DEFAULT_SLACK_PERCENT;
}

export function limitOf(ceiling: number, slackPercent: number): number {
  // Integer arithmetic first, so 100 * 1.05 is exactly 105 and not 105.00000000000001.
  return Math.ceil((ceiling * (100 + slackPercent)) / 100);
}

export function validateBudgetShape(raw: unknown): string[] {
  const errors: string[] = [];
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return ["the budget file must be a JSON object"];
  const data = raw as Record<string, unknown>;
  const isCount = (value: unknown): boolean => typeof value === "number" && Number.isInteger(value) && value >= 0;
  if (data.slackPercent !== undefined && !(typeof data.slackPercent === "number" && data.slackPercent >= 0)) {
    errors.push("slackPercent must be a number >= 0");
  }
  if (!isCount(data.frontmatter)) errors.push("frontmatter must be a non-negative integer");
  if (typeof data.ceilings !== "object" || data.ceilings === null || Array.isArray(data.ceilings)) {
    errors.push("ceilings must be an object of path to non-negative integer");
  } else {
    for (const [path, value] of Object.entries(data.ceilings)) {
      if (!isCount(value)) errors.push(`ceilings["${path}"] must be a non-negative integer`);
    }
  }
  if (!Array.isArray(data.flows)) {
    errors.push("flows must be an array");
  } else {
    const seen = new Set<string>();
    data.flows.forEach((flow: unknown, index) => {
      const item = flow as Partial<FlowDef> | null;
      if (typeof item !== "object" || item === null) return errors.push(`flows[${index}] must be an object`);
      if (typeof item.id !== "string" || item.id.length === 0) errors.push(`flows[${index}].id must be a non-empty string`);
      else if (seen.has(item.id)) errors.push(`flows[${index}].id "${item.id}" is used twice`);
      else seen.add(item.id);
      if (!Array.isArray(item.files) || item.files.length === 0 || item.files.some((file) => typeof file !== "string")) {
        errors.push(`flows[${index}].files must be a non-empty array of paths`);
      }
      if (item.platform !== undefined && typeof item.platform !== "string") errors.push(`flows[${index}].platform must be a string`);
      if (item.operations !== undefined) {
        if (!Array.isArray(item.operations) || item.operations.some((op) => typeof op !== "string")) errors.push(`flows[${index}].operations must be an array of strings`);
        if (item.platform === undefined) errors.push(`flows[${index}].operations needs a platform`);
      }
      if (!isCount(item.ceiling)) errors.push(`flows[${index}].ceiling must be a non-negative integer`);
    });
  }
  return errors;
}

export function checkBudget(budget: BudgetFile, files: FileMap, printed: PrintedFlows = new Map()): BudgetReport {
  const slack = slackOf(budget);
  const lines: BudgetLine[] = [];
  const errors: string[] = [];
  const over = (line: BudgetLine): void => {
    if (line.limit !== undefined && line.measured > line.limit) {
      errors.push(`${line.id}: ${line.measured} tokens (est.) is above its ceiling ${line.ceiling} + ${slack}% = ${line.limit}; shrink it, or raise the ceiling in skill-budget.json in this PR`);
    }
  };

  // Every skill and adapter must have a ceiling; any other file that has one
  // (a phase file next to a SKILL.md) is held to it as well.
  const checked = [...new Set([...budgetedPaths(files), ...Object.keys(budget.ceilings).filter((path) => files.has(path))])].sort();
  for (const path of checked) {
    const ceiling = budget.ceilings[path];
    const line: BudgetLine = { kind: "file", id: path, measured: estimateTokens(files.get(path) as string), ceiling, limit: ceiling === undefined ? undefined : limitOf(ceiling, slack) };
    lines.push(line);
    if (ceiling === undefined) errors.push(`${path}: no ceiling in skill-budget.json; add one (node scripts/validate-skill-budget.ts prints the measured value)`);
    else over(line);
  }
  for (const path of Object.keys(budget.ceilings)) {
    if (!files.has(path)) errors.push(`${path}: has a ceiling but the file does not exist; remove the entry`);
  }

  const frontmatter: BudgetLine = { kind: "frontmatter", id: "frontmatter of all skills", measured: frontmatterTotal(files), ceiling: budget.frontmatter, limit: limitOf(budget.frontmatter, slack) };
  lines.push(frontmatter);
  over(frontmatter);

  for (const flow of budget.flows) {
    const missing = flow.files.filter((path) => !files.has(path));
    if (missing.length > 0) {
      errors.push(`flow ${flow.id}: listed file(s) do not exist: ${missing.join(", ")}`);
      continue;
    }
    if (lacksPrint(flow, printed)) {
      errors.push(`flow ${flow.id}: its printed text is missing`);
      continue;
    }
    const line: BudgetLine = { kind: "flow", id: `flow ${flow.id}`, measured: flowTotal(flow, files, printed), ceiling: flow.ceiling, limit: limitOf(flow.ceiling, slack) };
    lines.push(line);
    over(line);
  }
  return { lines, errors };
}

/** Lowers every ceiling that is above its measured value. Never raises one, never touches slackPercent. */
export function lowerCeilings(budget: BudgetFile, files: FileMap, printed: PrintedFlows = new Map()): BudgetFile {
  const ceilings: Record<string, number> = {};
  for (const [path, ceiling] of Object.entries(budget.ceilings)) {
    const content = files.get(path);
    ceilings[path] = content === undefined ? ceiling : Math.min(ceiling, estimateTokens(content));
  }
  const flows = budget.flows.map((flow) => {
    if (flow.files.some((path) => !files.has(path)) || lacksPrint(flow, printed)) return flow;
    return { ...flow, ceiling: Math.min(flow.ceiling, flowTotal(flow, files, printed)) };
  });
  return { ...budget, frontmatter: Math.min(budget.frontmatter, frontmatterTotal(files)), ceilings, flows };
}

/** A budget whose ceilings equal what is measured now, with the default slack. */
export function initBudget(files: FileMap, flows: Omit<FlowDef, "ceiling">[], printed: PrintedFlows = new Map()): BudgetFile {
  const ceilings: Record<string, number> = {};
  for (const path of budgetedPaths(files)) ceilings[path] = estimateTokens(files.get(path) as string);
  return {
    slackPercent: DEFAULT_SLACK_PERCENT,
    frontmatter: frontmatterTotal(files),
    ceilings,
    flows: flows.map((flow) => ({ ...flow, ceiling: flowTotal(flow, files, printed) })),
  };
}

export function formatLine(line: BudgetLine): string {
  if (line.ceiling === undefined) return `${String(line.measured).padStart(6)}  (no ceiling)  ${line.id}`;
  const note = line.measured > (line.limit as number) ? "  OVER" : line.measured < line.ceiling ? `  under by ${line.ceiling - line.measured}, --lower locks it in` : "";
  return `${String(line.measured).padStart(6)} / ${String(line.ceiling).padStart(6)} (limit ${line.limit})  ${line.id}${note}`;
}
