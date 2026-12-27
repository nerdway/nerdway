export const PHASES = ["backlog", "todo", "in-progress", "in-review", "done"] as const;
export type Phase = (typeof PHASES)[number];

export type Visibility = "public" | "private" | "unknown";

export interface IssueFact {
  id: string;
  phase: Phase | "unknown";
  named?: boolean;
  blockedBy?: string[];
}

export interface QueueRequest {
  issues: IssueFact[];
  visibility: Visibility;
  startedAt: string;
}

export const OUTCOMES = ["merged", "parked", "failed"] as const;
export type Outcome = (typeof OUTCOMES)[number];

export type Urgency = "default-branch" | "blocks-queue" | "data-loss" | "security" | "none";

export interface ReportedBug {
  title: string;
  evidence: string;
  urgency: Urgency;
  reason: string;
  stopped: boolean;
}

export interface ReportLinks {
  issue: string | null;
  pr: string | null;
  merge: string | null;
  comment: string | null;
}

export interface RunnerReport {
  outcome: Outcome;
  links: ReportLinks;
  reason: string;
  bugs: ReportedBug[];
}

export type ItemStatus = "waiting" | "running" | "done" | "skipped" | Outcome;

export interface QueueItem {
  id: string;
  named: boolean;
  started: boolean;
  status: ItemStatus;
  blockedBy: string[];
  reason?: string;
  links?: ReportLinks;
}

export interface QueueState {
  version: 1;
  startedAt: string;
  failuresInRow: number;
  items: QueueItem[];
  ended?: { reason?: string };
}

export interface PhaseReading {
  id: string;
  phase: IssueFact["phase"];
}

export type Action =
  | { action: "read-phase"; id: string }
  | { action: "dispatch"; id: string; retry: boolean }
  | { action: "finished" }
  | { action: "stop"; reason: string };

export interface Step {
  state: QueueState;
  action: Action;
}

const FAILURE_LIMIT = 3;
const NOT_STARTED: readonly string[] = ["backlog", "todo"];
const IN_WORK: readonly string[] = ["in-progress", "in-review"];

function mayRun(phase: IssueFact["phase"], ownsWork: boolean): boolean {
  return NOT_STARTED.includes(phase) || (ownsWork && IN_WORK.includes(phase));
}

export function startQueue({ issues, startedAt }: QueueRequest): QueueState {
  const selected = issues.filter((issue) => mayRun(issue.phase, issue.named === true));
  const unique = [...new Map(selected.map((issue) => [issue.id, issue])).values()];
  return {
    version: 1,
    startedAt,
    failuresInRow: 0,
    items: unique.map((issue) => ({ id: issue.id, named: issue.named === true, started: false, status: "waiting", blockedBy: issue.blockedBy ?? [] })),
  };
}

function openBlockers(state: QueueState, item: QueueItem): string[] {
  const cleared = state.items.filter(({ status }) => status === "merged" || status === "done").map(({ id }) => id);
  return item.blockedBy.filter((id) => !cleared.includes(id));
}

function nextItem(state: QueueState): QueueItem | undefined {
  const running = state.items.find((item) => item.status === "running");
  return running ?? state.items.find((item) => item.status === "waiting" && openBlockers(state, item).length === 0);
}

function takeUp(item: QueueItem, phase: IssueFact["phase"]): boolean {
  if (mayRun(phase, item.named || item.started)) {
    Object.assign(item, { status: "running", started: true });
    return true;
  }
  if (phase === "done") item.status = item.status === "running" ? "merged" : "done";
  else Object.assign(item, { status: "skipped", reason: phase === "unknown" ? "phase unknown" : `${phase} in another session` });
  return false;
}

function endAction({ reason }: { reason?: string }): Action {
  return reason === undefined ? { action: "finished" } : { action: "stop", reason };
}

export function nextAction(current: QueueState, reading?: PhaseReading): Step {
  const state = structuredClone(current);
  if (state.ended !== undefined) return { state, action: endAction(state.ended) };
  const item = nextItem(state);
  if (reading !== undefined) {
    if (item === undefined || item.id !== reading.id) throw new Error(`${reading.id} is not the next issue, ${item?.id ?? "none"} is`);
    if (takeUp(item, reading.phase)) return { state, action: { action: "dispatch", id: item.id, retry: false } };
    return nextAction(state);
  }
  if (item !== undefined) return { state, action: { action: "read-phase", id: item.id } };
  state.ended = {};
  return { state, action: endAction(state.ended) };
}

export function recordReport(current: QueueState, id: string, report: RunnerReport): QueueState {
  const state = structuredClone(current);
  const item = state.items.find((candidate) => candidate.id === id);
  if (item?.status !== "running") throw new Error(`${id} is not running`);
  Object.assign(item, { status: report.outcome, reason: report.reason, links: report.links });
  state.failuresInRow = report.outcome === "failed" ? state.failuresInRow + 1 : 0;
  if (state.failuresInRow === FAILURE_LIMIT) state.ended = { reason: "three issues failed in a row" };
  return state;
}

export interface IssueSummary {
  id: string;
  status: ItemStatus | "blocked" | "not started";
  reason?: string;
  links?: ReportLinks;
  waitsFor?: string[];
}

export interface RunSummary {
  startedAt: string;
  issues: IssueSummary[];
  ended?: { reason?: string };
}

export function summary(state: QueueState): RunSummary {
  const issues = state.items.map((item): IssueSummary => {
    const { id, reason, links } = item;
    const blockers = item.status === "waiting" ? openBlockers(state, item) : [];
    const leftOver = blockers.length > 0 ? "blocked" : "not started";
    const status = item.status === "waiting" && state.ended !== undefined ? leftOver : item.status;
    return { id, status, reason, links, waitsFor: blockers.length > 0 ? blockers : undefined };
  });
  return { startedAt: state.startedAt, issues, ended: state.ended };
}
