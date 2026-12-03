import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { exitCode, formatFindings, parseGitDiff, readPlan, runGate } from "./lib/diff-gate.ts";

const USAGE = `usage: node scripts/diff-gate.ts <base> [--plan <file>|-]... [--record <file>] [--approve <path>]... [--enforce]

Compares the diff <base>...HEAD with the approved implementation plan and reports:
  out-of-plan          a changed file not listed in the plan's Affected Files
  risky-without-test   added branch, loop, parser or money/security-looking code
                       in a diff with no test file
  check-not-run        a "— check:" command of the Acceptance Criteria that the
                       session record (--record, e.g. the Criteria verification table) lacks
  check-manual         a criterion whose check names no command
  --plan <file>     the plan comment (repeatable, for comments that extend the plan);
                    "-" or no --plan reads it from stdin
  --approve <path>  an out-of-plan file the user approved (repeatable)
  --enforce         exit 1 for an out-of-plan file that is not approved
Warn mode (the default) always exits 0; 2 means bad arguments or no plan.`;

const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) {
  console.log(USAGE);
  process.exit(0);
}
let base: string | undefined;
const plans: string[] = [];
const approved: string[] = [];
let recordPath: string | undefined;
let enforce = false;
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  const value = (): string => {
    const next = argv[++i];
    if (next === undefined) {
      console.error(`error: ${arg} needs a value\n\n${USAGE}`);
      process.exit(2);
    }
    return next;
  };
  if (arg === "--plan") plans.push(value());
  else if (arg === "--record") recordPath = value();
  else if (arg === "--approve") approved.push(value());
  else if (arg === "--enforce") enforce = true;
  else if (!arg.startsWith("-") && base === undefined) base = arg;
  else {
    console.error(`error: unknown argument ${arg}\n\n${USAGE}`);
    process.exit(2);
  }
}
if (base === undefined) {
  console.error(`error: <base> is required\n\n${USAGE}`);
  process.exit(2);
}

const planText = (plans.length === 0 ? ["-"] : plans).map((path) => readFileSync(path === "-" ? 0 : path, "utf8")).join("\n\n");
const plan = readPlan(planText);
if (plan.affected.length === 0) {
  console.error("error: the plan has no Affected Files table; pass the ## Implementation plan comment");
  process.exit(2);
}
const git = (...args: string[]): string => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const range = `${base}...HEAD`;
const files = parseGitDiff(git("diff", "--name-status", range), git("diff", "-U0", "--no-color", range));
const findings = runGate({ plan, files, record: recordPath === undefined ? undefined : readFileSync(recordPath, "utf8"), approved });
console.log(formatFindings(findings, enforce));
process.exit(exitCode(findings, enforce));
