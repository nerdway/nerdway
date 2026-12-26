import { spawnSync } from "node:child_process";

import type { SkillEvalsFile } from "../types/evals.ts";
import { caseName } from "./eval-cases.ts";
import type { RunShape } from "./eval-run.ts";
import { BASELINE_FILE, type CaseSummaries } from "./eval-usage.ts";

type ChangedSkills = { ok: true; value: string[] } | { ok: false; error: string };

export function changedSkills(root: string): ChangedSkills {
  const git = (...args: string[]) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  const mains = ["main", "origin/main"].filter((branch) => git("rev-parse", "--verify", "--quiet", `${branch}^{commit}`).status === 0);
  const base = git("merge-base", "HEAD", ...mains);
  if (mains.length === 0 || base.status !== 0) return { ok: false, error: "cannot tell which skills changed: no main branch to compare with; pass --skill, --case or --all" };
  const listings = [
    git("diff", "--name-only", "--no-renames", "-z", base.stdout.trim(), "--", "skills"),
    git("ls-files", "--others", "--exclude-standard", "-z", "--", "skills"),
  ];
  const failed = listings.find((result) => result.status !== 0);
  if (failed !== undefined) return { ok: false, error: `cannot tell which skills changed: ${failed.stderr.trim()}` };
  const paths = listings.flatMap((result) => result.stdout.split("\0")).map((path) => path.split("/"));
  return { ok: true, value: [...new Set(paths.filter((parts) => parts.length > 2).map((parts) => parts[1]))].sort() };
}

function patternToRegExp(pattern: string): RegExp {
  const source = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*").replaceAll("?", ".");
  return new RegExp(`^${source}$`);
}

export function caseNames(files: SkillEvalsFile[]): string[] {
  return files.flatMap((file) => file.evals.map((item) => caseName(file.skill_name, item.id)));
}

export function selectCases(files: SkillEvalsFile[], patterns: string[]): { files: SkillEvalsFile[]; unmatched: string[] } {
  if (patterns.length === 0) return { files, unmatched: [] };
  const names = caseNames(files);
  const matchers = patterns.map(patternToRegExp);
  return {
    files: files
      .map((file) => ({ ...file, evals: file.evals.filter((item) => matchers.some((matcher) => matcher.test(caseName(file.skill_name, item.id)))) }))
      .filter((file) => file.evals.length > 0),
    unmatched: patterns.filter((_, index) => !names.some((name) => matchers[index].test(name))),
  };
}

export interface RunEstimate {
  cases: number;
  runs: number;
  arms: number;
  sessions: number;
  costUsd: number | undefined;
  unrecorded: number;
}

export function estimateRun(names: string[], { runs, arms }: RunShape, recorded: CaseSummaries): RunEstimate {
  const averages = arms.map((arm) => {
    const costs = Object.values(recorded).flatMap((item) => (item[arm] === undefined ? [] : [item[arm].costUsd]));
    return costs.length === 0 ? undefined : costs.reduce((sum, cost) => sum + cost, 0) / costs.length;
  });
  const costs = names.flatMap((name) => arms.map((arm, index) => recorded[name]?.[arm]?.costUsd ?? averages[index]));
  return {
    cases: names.length,
    runs,
    arms: arms.length,
    sessions: names.length * runs * arms.length,
    costUsd: costs.includes(undefined) ? undefined : Number((costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0) * runs).toFixed(4)),
    unrecorded: names.filter((name) => arms.some((arm) => recorded[name]?.[arm] === undefined)).length,
  };
}

export function estimateText({ cases, runs, arms, sessions, costUsd, unrecorded }: RunEstimate): string {
  const size = `estimate: ${sessions} session(s) (${cases} case(s) x ${runs} run(s) x ${arms} arm(s))`;
  if (costUsd === undefined) return `${size}, cost unknown: ${BASELINE_FILE} has no record to go by`;
  const average = unrecorded === 0 ? "" : `; ${unrecorded} case(s) have no record there and count as the average of their arm`;
  return `${size}, about $${costUsd.toFixed(2)} by the costs in ${BASELINE_FILE}${average}`;
}
