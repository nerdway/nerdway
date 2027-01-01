// Compares a branch's diff with its approved implementation plan. Deterministic:
// no network, no model. Findings are advice (warn mode) until the false-positive
// rate is known; only --enforce turns an unapproved out-of-plan file into exit 1.

export interface ChangedFile {
  path: string;
  /** git name-status letter: A, M, D, R, ... */
  status: string;
  /** Lines the diff adds to this file (without the leading "+"). */
  added: string[];
}

export type Rule = "out-of-plan" | "risky-without-test" | "check-not-run" | "check-manual";

export interface Finding {
  rule: Rule;
  /** The file or the check command the finding is about. */
  subject: string;
  detail: string;
  clear: string;
  approved?: boolean;
}

export interface PlanFacts {
  affected: string[];
  checks: { criterion: string; commands: string[] }[];
}

const CODE_FILE = /\.(?:[cm]?[jt]sx?|py|go|rb|rs|java|kt|cs|php|swift|sh)$/;
const TEST_FILE = /(?:\.(?:test|spec)\.[^/]+$|(?:^|\/)(?:tests?|__tests__)\/|_test\.(?:go|py)$|(?:^|\/)test_[^/]+\.py$)/;

/** Each kind of risky logic and the pattern that flags an added line. */
export const RISKY: { kind: string; pattern: RegExp }[] = [
  { kind: "branch", pattern: /\b(?:if|switch|case|elif|else if)\b\s*[(\w]|\?\s*[^:?]+\s:/ },
  { kind: "loop", pattern: /\b(?:for|while)\b\s*[(\w]|\.(?:forEach|map|filter|reduce|flatMap)\(/ },
  { kind: "parser", pattern: /\bJSON\.parse\(|\bnew RegExp\(|\.(?:match|matchAll|split|replace)\(\/|\bparse[A-Z]\w*\(/ },
  { kind: "money or security", pattern: /\b(?:price|amount|currency|invoice|payment|password|secret|token|credential|crypto|hmac|signature|permission|sudo|chmod)\w*/i },
];

const BACKTICKED = /`([^`]+)`/g;

/** Bodies of every "##" or "###" section whose heading matches, across all given documents. */
function sections(markdown: string, heading: RegExp): string[] {
  const found: string[] = [];
  let current: string[] | undefined;
  let inFence = false;
  for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
    if (line.trimStart().startsWith("```")) inFence = !inFence;
    const match = inFence ? null : line.match(/^#{2,3} (.+?)\s*$/);
    if (match !== null) {
      if (current !== undefined) found.push(current.join("\n"));
      current = heading.test(match[1]) ? [] : undefined;
      continue;
    }
    current?.push(line);
  }
  if (current !== undefined) found.push(current.join("\n"));
  return found;
}

const PATH = /^\.?[\w*-][\w.*-]*(?:\/[\w.*-]*)*$/;

export function readPlan(markdown: string): PlanFacts {
  const affected: string[] = [];
  for (const table of sections(markdown, /^affected files$/i)) {
    // Split the raw rows: a cell may hold several backticked paths.
    const rows = table.split("\n").filter((line) => line.startsWith("|") && !/^\|[\s:|-]+\|?$/.test(line.trim())).slice(1);
    for (const row of rows) {
      const cell = row.split(/(?<!\\)\|/)[1] ?? "";
      const spans = [...cell.matchAll(BACKTICKED)].map((match) => match[1]);
      let dir = "";
      for (const candidate of spans.length > 0 ? spans : [cell.replace(/^\s*\[|\]\(.*$/g, "")]) {
        const path = candidate.trim().replace(/^\.\//, "");
        if (!PATH.test(path) || !(path.includes("/") || path.includes("."))) continue;
        // A bare file name next to a path ("`skills/x/SKILL.md`, `reference.md`") lives in that path's directory.
        if (!path.includes("/") && dir !== "") affected.push(`${dir}/${path}`);
        affected.push(path);
        if (path.includes("/")) dir = path.slice(0, path.lastIndexOf("/"));
      }
    }
  }
  const checks: PlanFacts["checks"] = [];
  for (const criteria of sections(markdown, /^acceptance criteria$/i)) {
    for (const line of criteria.split("\n")) {
      const match = line.match(/^\s*- \[[ xX]\]\s*(.*?)\s+[—–-]\s*check:\s*(.+)$/);
      if (match === null) continue;
      // "a && b" is two checks: each has to show up in the record.
      const commands = [...match[2].matchAll(BACKTICKED)].flatMap((found) => found[1].split(/\s+&&\s+/)).map((command) => command.trim());
      checks.push({ criterion: match[1], commands: commands.filter((command) => command.length > 0) });
    }
  }
  return { affected, checks };
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*");
  return new RegExp(`^${escaped}$`);
}

export function inPlan(path: string, affected: string[]): boolean {
  return affected.some((entry) => {
    if (entry === path) return true;
    if (entry.includes("*")) return globToRegExp(entry).test(path);
    const dir = entry.endsWith("/") ? entry : `${entry}/`;
    return path.startsWith(dir);
  });
}

export function isTestFile(path: string): boolean {
  return TEST_FILE.test(path);
}

const squash = (text: string): string => text.replace(/\s+/g, " ").trim();

export interface GateInput {
  plan: PlanFacts;
  files: ChangedFile[];
  /** Text of the session record (the Criteria verification table, a log); undefined when none was given. */
  record: string | undefined;
  approved: string[];
}

export function runGate({ plan, files, record, approved }: GateInput): Finding[] {
  const findings: Finding[] = [];
  for (const file of files) {
    if (inPlan(file.path, plan.affected)) continue;
    const isApproved = approved.includes(file.path);
    findings.push({
      rule: "out-of-plan",
      subject: file.path,
      detail: `changed (${file.status}) but not in the plan's Affected Files`,
      clear: isApproved ? "approved by the user" : "ask the user, then add the file in a comment that extends the plan and pass --approve <path>, or revert the change",
      approved: isApproved,
    });
  }

  if (!files.some((file) => isTestFile(file.path))) {
    for (const file of files) {
      if (!CODE_FILE.test(file.path) || isTestFile(file.path) || file.status.startsWith("D")) continue;
      const kinds = RISKY.filter(({ pattern }) => file.added.some((line) => pattern.test(line))).map(({ kind }) => kind);
      if (kinds.length === 0) continue;
      const example = file.added.find((line) => RISKY.some(({ pattern }) => pattern.test(line))) as string;
      findings.push({
        rule: "risky-without-test",
        subject: file.path,
        detail: `adds ${kinds.join(", ")} logic (e.g. \`${squash(example).slice(0, 80)}\`) and the diff has no test file`,
        clear: "add a test for that behaviour, or state in the readiness description why none is needed",
      });
    }
  }

  const recordLines = record === undefined ? undefined : record.split("\n").map(squash).flatMap((line) => (line.startsWith("|") ? [line, line.replaceAll("\\|", "|")] : [line]));
  // Judged on what follows the command on its line (the result cells of a verification table row).
  const NOT_RUN = /\b(?:not run|pending|skipped|not yet run)\b(?![-/.\w])/i;
  for (const check of plan.checks) {
    if (check.commands.length === 0) {
      findings.push({ rule: "check-manual", subject: check.criterion, detail: "the check names no command", clear: "verify it by hand and record the result in the Criteria verification table" });
      continue;
    }
    for (const command of check.commands) {
      const mentions = recordLines?.filter((line) => line.includes(squash(command))) ?? [];
      if (mentions.some((line) => !NOT_RUN.test(line.slice(line.indexOf(squash(command)) + squash(command).length)))) continue;
      findings.push({
        rule: "check-not-run",
        subject: command,
        detail: recordLines === undefined ? "no session record was given (--record)" : mentions.length > 0 ? "the session record marks it as not run" : "not found in the session record",
        clear: "run it and record the command with its result in the Criteria verification table",
      });
    }
  }
  return findings;
}

/** Exit code: 0 in warn mode; under enforce, 1 when an out-of-plan file is not approved. */
export function exitCode(findings: Finding[], enforce: boolean): 0 | 1 {
  return enforce && findings.some((finding) => finding.rule === "out-of-plan" && finding.approved !== true) ? 1 : 0;
}

export function formatFindings(findings: Finding[], enforce: boolean): string {
  const lines = findings.map((finding) => `${finding.approved === true ? "ok  " : "warn"} ${finding.rule}: ${finding.subject}: ${finding.detail}; to clear: ${finding.clear}`);
  const count = (rule: Rule) => findings.filter((finding) => finding.rule === rule && finding.approved !== true).length;
  lines.push(`diff-gate (${enforce ? "enforce" : "warn"} mode): ${count("out-of-plan")} out-of-plan, ${count("risky-without-test")} risky without test, ${count("check-not-run")} check not run, ${count("check-manual")} manual check`);
  return lines.join("\n");
}

/** Parses `git diff --name-status` and `git diff -U0` output into changed files. */
export function parseGitDiff(nameStatus: string, unified: string): ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  for (const line of nameStatus.split("\n")) {
    if (line.trim() === "") continue;
    const parts = line.split("\t");
    const path = parts[parts.length - 1];
    files.set(path, { path, status: parts[0], added: [] });
  }
  let current: ChangedFile | undefined;
  for (const line of unified.split("\n")) {
    if (line.startsWith("+++ ")) {
      const path = line.slice(4).replace(/^b\//, "");
      current = files.get(path);
      continue;
    }
    if (line.startsWith("+") && current !== undefined) current.added.push(line.slice(1));
  }
  return [...files.values()];
}
