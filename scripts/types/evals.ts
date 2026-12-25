import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { BASELINE_FILE, checkBaselineShape } from "../lib/eval-usage.ts";

export interface SkillEval {
  id: string;
  /** One sentence: the decision this case judges, and why a free test cannot check it. */
  reason: string;
  prompt: string;
  expected_output: string;
  files: string[];
  assertions: string[];
}

export interface SkillEvalsFile {
  skill_name: string;
  /** Ceiling on the number of cases; always equal to it, so adding a case is a visible hand edit. */
  max_cases: number;
  evals: SkillEval[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function validateEvalCase(raw: unknown, position: number, errors: string[]): string | undefined {
  if (!isRecord(raw)) {
    errors.push(`eval #${position} must be an object`);
    return undefined;
  }
  const id = typeof raw.id === "string" ? raw.id : undefined;
  const label = id !== undefined && id.trim() ? `eval '${id}'` : `eval #${position}`;

  if (id === undefined) {
    errors.push(`${label}: id must be a string`);
  } else if (!id.trim()) {
    errors.push("each eval must have an id");
  }
  if (typeof raw.prompt !== "string") {
    errors.push(`${label}: prompt must be a string`);
  } else if (!raw.prompt.trim()) {
    errors.push(`${label} must have a prompt`);
  }
  if (typeof raw.expected_output !== "string") {
    errors.push(`${label}: expected_output must be a string`);
  }
  if (!isStringArray(raw.files)) {
    errors.push(`${label}: files must be an array of strings`);
  }
  if (!isStringArray(raw.assertions)) {
    errors.push(`${label}: assertions must be an array of strings`);
  } else if (raw.assertions.length === 0) {
    errors.push(`${label} must have assertions`);
  }
  if (typeof raw.reason !== "string" || !raw.reason.trim()) {
    errors.push(`${label}: reason must be one sentence naming the decision the case judges and why a free test cannot check it`);
  }
  return id !== undefined && id.trim() ? id : undefined;
}

function checkCeiling(maxCases: unknown, count: number): string[] {
  if (!Number.isInteger(maxCases) || (maxCases as number) < 1) return ["max_cases must be a positive integer, the ceiling on the number of cases"];
  if (count > (maxCases as number)) {
    return [`${count} cases are above max_cases ${maxCases}: remove a case that lost its purpose, or raise max_cases by hand and explain it in the pull request`];
  }
  if (count > 0 && count < (maxCases as number)) return [`${count} ${count === 1 ? "case is" : "cases are"} below max_cases ${maxCases}: lower max_cases to ${count}`];
  return [];
}

export function validateEvalsFile(data: unknown, skillDir?: string): string[] {
  const errors: string[] = [];
  if (!isRecord(data)) return ["the evals file must be a JSON object"];

  if (typeof data.skill_name !== "string") {
    errors.push("skill_name must be a string");
  } else if (!data.skill_name.trim()) {
    errors.push("skill_name must be non-empty");
  } else if (skillDir !== undefined && data.skill_name !== skillDir) {
    errors.push(`skill_name '${data.skill_name}' does not match the skill directory '${skillDir}'`);
  }

  if (!Array.isArray(data.evals)) {
    errors.push("evals must be an array of eval cases");
    return errors;
  }
  if (data.evals.length === 0) {
    errors.push("evals must contain at least one case");
  }
  errors.push(...checkCeiling(data.max_cases, data.evals.length));

  const seen = new Set<string>();
  const repeated = new Set<string>();
  data.evals.forEach((raw, index) => {
    const id = validateEvalCase(raw, index + 1, errors);
    if (id === undefined) return;
    if (seen.has(id)) repeated.add(id);
    seen.add(id);
  });
  for (const id of repeated) errors.push(`eval id '${id}' is used more than once`);

  return errors;
}

export interface ReadEvalsResult {
  file: SkillEvalsFile | undefined;
  errors: string[];
}

export function readEvalsFile(path: string): ReadEvalsResult {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { file: undefined, errors: [`the evals file is not valid JSON: ${(error as Error).message}`] };
  }
  const errors = validateEvalsFile(raw, basename(dirname(dirname(path))));
  return { file: errors.length === 0 ? (raw as SkillEvalsFile) : undefined, errors };
}

export function findEvalsFiles(repoRoot: string): string[] {
  const skillsDir = join(repoRoot, "skills");
  return readdirSync(skillsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(skillsDir, entry.name, "evals", "evals.json"))
    .filter((path) => existsSync(path))
    .sort();
}

/** Errors of the committed eval baseline, or undefined when the repo has none yet. */
export function checkBaselineFile(repoRoot: string): string[] | undefined {
  const path = join(repoRoot, BASELINE_FILE);
  if (!existsSync(path)) return undefined;
  try {
    return checkBaselineShape(JSON.parse(readFileSync(path, "utf8")));
  } catch (error) {
    return [`${BASELINE_FILE} is not valid JSON: ${(error as Error).message}`];
  }
}

