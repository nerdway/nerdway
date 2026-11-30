// Reads the aggregate-result.json that `claude plugin eval` writes (schemaVersion 1 only),
// reduces it to medians per case and arm, and records or compares a committed baseline.
// Token counts are not read: a schemaVersion 1 run carries none at run level.

export const AGGREGATE_FILE = "aggregate-result.json";
export const BASELINE_FILE = "evals-baseline.json";

export interface RunFigures {
  score: number;
  costUsd: number;
  turns: number;
  durationSeconds: number;
  /** A run that errored or skipped its paid graders has no verdict and is left out of the medians. */
  scored: boolean;
}

export interface ParsedRun {
  claudeVersion: string;
  partial: boolean;
  partialReason: string | undefined;
  cases: { name: string; runsPerCase: number; arms: Record<string, RunFigures[]> }[];
}

export interface ArmSummary {
  runs: number;
  score: number;
  costUsd: number;
  turns: number;
  durationSeconds: number;
}

export type CaseSummaries = Record<string, Record<string, ArmSummary>>;

export interface Baseline {
  schemaVersion: 1;
  pluginVersion: string;
  claudeVersion: string;
  model: string;
  runsPerCase: number;
  recordedAt: string;
  cases: CaseSummaries;
}

type Result<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

export function parseAggregate(raw: unknown): Result<ParsedRun> {
  if (!isObject(raw)) return { ok: false, errors: [`${AGGREGATE_FILE} must be a JSON object`] };
  if (raw.schemaVersion !== 1) {
    return { ok: false, errors: [`unsupported schemaVersion ${JSON.stringify(raw.schemaVersion)}; only 1 is read, so a changed runner cannot skew a baseline`] };
  }
  const errors: string[] = [];
  if (typeof raw.claudeVersion !== "string") errors.push("claudeVersion must be a string");
  if (!Array.isArray(raw.cases)) errors.push("cases must be an array");
  const cases: ParsedRun["cases"] = [];
  for (const [index, item] of (Array.isArray(raw.cases) ? raw.cases : []).entries()) {
    if (!isObject(item) || typeof item.name !== "string" || !isObject(item.arms)) {
      errors.push(`cases[${index}] needs a name and arms`);
      continue;
    }
    const arms: Record<string, RunFigures[]> = {};
    for (const [arm, runs] of Object.entries(item.arms)) {
      if (!Array.isArray(runs)) {
        errors.push(`cases[${index}].arms.${arm} must be an array`);
        continue;
      }
      arms[arm] = [];
      for (const [at, run] of runs.entries()) {
        if (!isObject(run) || !isNumber(run.score) || !isNumber(run.turns) || !isNumber(run.costUsd) || !isNumber(run.durationSeconds)) {
          errors.push(`cases[${index}].arms.${arm}[${at}] needs numeric score, turns, costUsd and durationSeconds`);
          continue;
        }
        arms[arm].push({
          score: run.score,
          costUsd: run.costUsd + (isNumber(run.judgeCostUsd) ? run.judgeCostUsd : 0),
          turns: run.turns,
          durationSeconds: run.durationSeconds,
          scored: (run.error === null || run.error === undefined) && run.skippedPaidGraders !== true,
        });
      }
    }
    cases.push({ name: item.name, runsPerCase: isNumber(item.runsPerCase) ? item.runsPerCase : 0, arms });
  }
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: { claudeVersion: raw.claudeVersion as string, partial: raw.partial === true, partialReason: typeof raw.partialReason === "string" ? raw.partialReason : undefined, cases },
  };
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const round = (value: number, digits: number): number => Number(value.toFixed(digits));

/** Medians per case and arm over the scored runs; an arm with no scored run is left out. */
export function summarise(run: ParsedRun): CaseSummaries {
  const result: CaseSummaries = {};
  for (const item of run.cases) {
    for (const [arm, runs] of Object.entries(item.arms)) {
      const scored = runs.filter((figures) => figures.scored);
      if (scored.length === 0) continue;
      result[item.name] ??= {};
      result[item.name][arm] = {
        runs: scored.length,
        score: round(median(scored.map((figures) => figures.score)), 4),
        costUsd: round(median(scored.map((figures) => figures.costUsd)), 4),
        turns: median(scored.map((figures) => figures.turns)),
        durationSeconds: median(scored.map((figures) => figures.durationSeconds)),
      };
    }
  }
  return result;
}

export interface BaselineMeta {
  pluginVersion: string;
  model: string;
  recordedAt: string;
}

export function buildBaseline(run: ParsedRun, meta: BaselineMeta): Result<Baseline> {
  if (run.partial) {
    return { ok: false, errors: [`the run is partial (${run.partialReason ?? "no reason given"}); a partial run is never recorded as a baseline`] };
  }
  const cases = summarise(run);
  if (Object.keys(cases).length === 0) return { ok: false, errors: ["the run has no scored case; nothing to record"] };
  return {
    ok: true,
    value: { schemaVersion: 1, pluginVersion: meta.pluginVersion, claudeVersion: run.claudeVersion, model: meta.model, runsPerCase: Math.max(0, ...run.cases.map((item) => item.runsPerCase)), recordedAt: meta.recordedAt, cases },
  };
}

export function checkBaselineShape(raw: unknown): string[] {
  if (!isObject(raw)) return [`${BASELINE_FILE} must be a JSON object`];
  const errors: string[] = [];
  if (raw.schemaVersion !== 1) errors.push("schemaVersion must be 1");
  for (const key of ["pluginVersion", "claudeVersion", "model", "recordedAt"]) {
    if (typeof raw[key] !== "string" || (raw[key] as string).length === 0) errors.push(`${key} must be a non-empty string`);
  }
  if (!(Number.isInteger(raw.runsPerCase) && (raw.runsPerCase as number) > 0)) errors.push("runsPerCase must be a positive integer");
  if (!isObject(raw.cases) || Object.keys(raw.cases).length === 0) {
    errors.push("cases must be a non-empty object of case name to arms");
    return errors;
  }
  for (const [name, arms] of Object.entries(raw.cases)) {
    if (!isObject(arms) || Object.keys(arms).length === 0) {
      errors.push(`cases["${name}"] must be a non-empty object of arm to figures`);
      continue;
    }
    for (const [arm, figures] of Object.entries(arms)) {
      if (!isObject(figures)) {
        errors.push(`cases["${name}"].${arm} must be an object`);
        continue;
      }
      if (!(Number.isInteger(figures.runs) && (figures.runs as number) > 0)) errors.push(`cases["${name}"].${arm}.runs must be a positive integer`);
      if (!(isNumber(figures.score) && figures.score >= 0 && figures.score <= 1)) errors.push(`cases["${name}"].${arm}.score must be a number from 0 to 1`);
      for (const key of ["costUsd", "turns", "durationSeconds"]) {
        if (!(isNumber(figures[key]) && (figures[key] as number) >= 0)) errors.push(`cases["${name}"].${arm}.${key} must be a number >= 0`);
      }
    }
  }
  return errors;
}

const signed = (value: number, digits: number): string => `${value > 0 ? "+" : ""}${value.toFixed(digits)}`;

/** One printable line per case and arm present in either side. Never decides pass or fail. */
export function compareToBaseline(baseline: Baseline, current: CaseSummaries): string[] {
  const lines: string[] = [];
  const names = [...new Set([...Object.keys(baseline.cases), ...Object.keys(current)])].sort();
  for (const name of names) {
    const arms = [...new Set([...Object.keys(baseline.cases[name] ?? {}), ...Object.keys(current[name] ?? {})])].sort();
    for (const arm of arms) {
      const before = baseline.cases[name]?.[arm];
      const now = current[name]?.[arm];
      if (before === undefined) lines.push(`${name} [${arm}]: new, score ${now?.score}, cost $${now?.costUsd}, turns ${now?.turns}`);
      else if (now === undefined) lines.push(`${name} [${arm}]: not in this run`);
      else lines.push(`${name} [${arm}]: score ${signed(now.score - before.score, 2)} (${before.score} → ${now.score}), cost ${signed(now.costUsd - before.costUsd, 4)} USD, turns ${signed(now.turns - before.turns, 0)}`);
    }
  }
  return lines;
}
