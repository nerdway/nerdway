import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";

import { projectConfigLocation, projectsDir } from "./config-location.ts";
import { validateAgainstSchema, type SectionSchema } from "./section-schema.ts";

export const PHASES = ["backlog", "todo", "in-progress", "in-review", "done"] as const;
export type Phase = (typeof PHASES)[number];

export type Visibility = "public" | "private" | "unknown";

export interface IssueFact {
  id: string;
  phase: Phase | "unknown";
  named?: boolean;
  trusted?: boolean;
  blockedBy?: string[];
}

export interface QueueRequest {
  issues: IssueFact[];
  visibility: Visibility;
  startedAt: string;
}

export const OUTCOMES = ["merged", "parked", "failed"] as const;
export type Outcome = (typeof OUTCOMES)[number];

export const URGENCIES = ["default-branch", "blocks-queue", "data-loss", "security", "none"] as const;
export type Urgency = (typeof URGENCIES)[number];

export interface ReportedBug {
  title: string;
  evidence: string;
  urgency: Urgency;
  reason: string;
  stopped: boolean;
  security: boolean;
}

export interface ReportLinks {
  issue?: string;
  pr?: string;
  merge?: string;
  comment?: string;
}

export interface ParkedQuestion {
  text: string;
  options: string[];
}

export interface RunnerReport {
  outcome: Outcome;
  links: ReportLinks;
  reason: string;
  bugs: ReportedBug[];
  decisions?: string[];
  question?: ParkedQuestion;
}

export type ItemStatus = "waiting" | "running" | "done" | "skipped" | Outcome;

export interface QueueItem {
  id: string;
  named: boolean;
  trusted: boolean;
  started: boolean;
  status: ItemStatus;
  blockedBy: string[];
  retried: boolean;
  urgency: Urgency;
  reason?: string;
  links?: ReportLinks;
  decisions?: string[];
  question?: ParkedQuestion;
  answered?: boolean;
}

export interface QueueBug extends ReportedBug {
  key: string;
  foundIn: string;
  status: "to file" | "filed" | "kept private";
  id?: string;
}

export interface RunEnd {
  reason?: string;
  liftedBy?: string[];
}

export interface QueueState {
  version: 1;
  startedAt: string;
  publicRepository: boolean;
  failuresInRow: number;
  items: QueueItem[];
  bugs: QueueBug[];
  ended?: RunEnd;
}

export interface PhaseReading {
  id: string;
  phase: IssueFact["phase"];
}

export interface BugToFile extends Omit<ReportedBug, "stopped" | "security"> {
  key: string;
  place: "front" | "backlog";
  foundIn: string;
  blocks?: string;
}

export type Action =
  | { action: "file-bugs"; bugs: BugToFile[] }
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
const CLEARED: readonly string[] = ["merged", "done"];
const OUTSIDER = "its author or last editor is not confirmed to have write access to the project";
const PRIVATE_BREAKAGE = "the default branch is broken by a security bug that is kept private; once somebody has repaired it, a new start of the skill goes on, and no reply does";
const IN_WORK: readonly string[] = ["in-progress", "in-review"];

function mayRun(phase: IssueFact["phase"], ownsWork: boolean): boolean {
  return NOT_STARTED.includes(phase) || (ownsWork && IN_WORK.includes(phase));
}

function mayInstruct({ named, trusted }: Pick<IssueFact, "named" | "trusted">): boolean {
  return named === true || trusted === true;
}

function newItem(id: string, rest: Partial<QueueItem>): QueueItem {
  return { id, named: false, trusted: false, started: false, status: "waiting", blockedBy: [], retried: false, urgency: "none", ...rest };
}

function queueItem({ id, named, trusted, blockedBy = [] }: IssueFact): QueueItem {
  const item = newItem(id, { named: named === true, trusted: trusted === true, blockedBy });
  return mayInstruct(item) ? item : { ...item, status: "skipped", reason: OUTSIDER };
}

export function startQueue({ issues, visibility, startedAt }: QueueRequest): QueueState {
  const namedIds = new Set(issues.filter(({ named }) => named === true).map(({ id }) => id));
  const selected = issues.filter(({ id, phase }) => mayRun(phase, namedIds.has(id)));
  const unique = [...new Map(selected.map((issue) => [issue.id, { ...issue, named: namedIds.has(issue.id) }])).values()];
  return {
    version: 1,
    startedAt,
    publicRepository: visibility !== "private",
    failuresInRow: 0,
    items: unique.map(queueItem),
    bugs: [],
  };
}

function openBlockers(state: QueueState, item: QueueItem): string[] {
  const cleared = state.items.filter(({ status }) => CLEARED.includes(status)).map(({ id }) => id);
  return item.blockedBy.filter((id) => !cleared.includes(id));
}

function nextItem(state: QueueState): QueueItem | undefined {
  const running = state.items.find((item) => item.status === "running");
  const ready = state.items.filter((item) => item.status === "waiting" && openBlockers(state, item).length === 0);
  return running ?? ready.find(({ urgency }) => urgency === "default-branch") ?? ready[0];
}

function settleQuestion(item: QueueItem): void {
  delete item.question;
  delete item.answered;
}

function takeUp(item: QueueItem, phase: IssueFact["phase"]): boolean {
  if (mayRun(phase, item.named || item.started)) {
    Object.assign(item, { status: "running", started: true });
    return true;
  }
  if (phase === "done") {
    item.status = item.status === "running" ? "merged" : "done";
    settleQuestion(item);
  } else Object.assign(item, { status: "skipped", reason: phase === "unknown" ? "phase unknown" : `${phase} in another session` });
  return false;
}

function endWithoutRepair(state: QueueState, item: QueueItem): void {
  if (item.urgency !== "default-branch" || CLEARED.includes(item.status)) return;
  const reason = `the default branch is broken and ${item.id} did not repair it; a reply with ${item.id} tries the repair again, and every other issue waits for it`;
  state.ended = { reason, liftedBy: [item.id] };
}

function bugToFile({ key, title, evidence, reason, urgency, foundIn, stopped }: QueueBug): BugToFile {
  return { key, title, evidence, reason, urgency, place: urgency === "none" ? "backlog" : "front", foundIn, ...(stopped ? { blocks: foundIn } : {}) };
}

function endAction({ reason }: RunEnd): Action {
  return reason === undefined ? { action: "finished" } : { action: "stop", reason };
}

export function nextAction(current: QueueState, reading?: PhaseReading): Step {
  const state = structuredClone(current);
  const toFile = state.bugs.filter((bug) => bug.status === "to file");
  if (toFile.length > 0) return { state, action: { action: "file-bugs", bugs: toFile.map(bugToFile) } };
  if (state.ended !== undefined) return { state, action: endAction(state.ended) };
  const item = nextItem(state);
  if (reading !== undefined) {
    if (item === undefined || item.id !== reading.id) throw new Error(`${reading.id} is not the next issue, ${item?.id ?? "none"} is`);
    if (takeUp(item, reading.phase)) return { state, action: { action: "dispatch", id: item.id, retry: item.retried } };
    endWithoutRepair(state, item);
    return nextAction(state);
  }
  if (item !== undefined) return { state, action: { action: "read-phase", id: item.id } };
  state.ended = {};
  return { state, action: endAction(state.ended) };
}

function rank({ urgency, stopped, security }: ReportedBug): Urgency {
  if (urgency !== "none") return urgency;
  if (stopped) return "blocks-queue";
  return security ? "security" : "none";
}

function pushBug(state: QueueState, bug: Omit<QueueBug, "key">): void {
  state.bugs.push({ ...bug, key: `bug-${state.bugs.length + 1}` });
}

function addBug(state: QueueState, bug: ReportedBug, foundIn: string): void {
  const urgency = rank(bug);
  const isPrivate = state.publicRepository && (bug.security || urgency === "security");
  pushBug(state, { ...bug, urgency, status: isPrivate ? "kept private" : "to file", foundIn });
  if (isPrivate && urgency === "default-branch") state.ended = { reason: PRIVATE_BREAKAGE, liftedBy: [] };
}

export function recordReport(current: QueueState, id: string, report: RunnerReport): QueueState {
  const state = structuredClone(current);
  const item = state.items.find((candidate) => candidate.id === id);
  if (item?.status !== "running") throw new Error(`${id} is not running`);
  const { outcome, bugs, ...told } = report;
  delete item.decisions;
  settleQuestion(item);
  Object.assign(item, { status: outcome, ...told });
  state.failuresInRow = outcome === "failed" ? state.failuresInRow + 1 : 0;
  if (state.failuresInRow === FAILURE_LIMIT) state.ended = { reason: "three issues failed in a row" };
  endWithoutRepair(state, item);
  for (const bug of bugs) addBug(state, bug, id);
  return state;
}

const REOPENABLE: readonly ItemStatus[] = ["waiting", "skipped", "parked", "failed"];

export function reopen(current: QueueState, answered: string[], named: string[] = []): QueueState {
  const state = structuredClone(current);
  const ids = [...answered, ...named];
  for (const id of ids) {
    const item = state.items.find((candidate) => candidate.id === id);
    if (item === undefined) throw new Error(`${id} is not in this run; start a new run with it`);
    if (!REOPENABLE.includes(item.status)) throw new Error(`${id} is ${item.status}`);
    const isNamed = named.includes(id);
    if (!isNamed && !mayInstruct(item)) throw new Error(`${id} is skipped: ${OUTSIDER}; an answer does not run it, --named '${id}' does when the user's reply asks for the issue itself`);
    Object.assign(item, { status: "waiting", named: true, blockedBy: [] });
    delete item.reason;
    if (!isNamed && item.question !== undefined) item.answered = true;
  }
  state.failuresInRow = 0;
  const liftedBy = state.ended?.liftedBy ?? ids;
  if (ids.some((id) => liftedBy.includes(id))) delete state.ended;
  return state;
}

const isLessUrgent = (urgency: Urgency, than: Urgency): boolean => URGENCIES.indexOf(urgency) > URGENCIES.indexOf(than);

function putInFront(state: QueueState, id: string, reported: Urgency): void {
  const known = state.items.find((item) => item.id === id);
  if (known !== undefined && known.status !== "waiting") return;
  const urgency = known !== undefined && isLessUrgent(reported, known.urgency) ? known.urgency : reported;
  const others = state.items.filter((item) => item !== known);
  const waitsForRetry = (item: QueueItem): boolean => item.retried && openBlockers(state, item).length > 0;
  const after = others.findIndex((item) => item.status === "waiting" && !waitsForRetry(item) && isLessUrgent(item.urgency, urgency));
  others.splice(after === -1 ? others.length : after, 0, { ...(known ?? newItem(id, { trusted: true })), urgency });
  state.items = others;
}

function retryAfter(item: QueueItem | undefined, bugId: string): void {
  if (item?.status === "failed" && !item.retried) Object.assign(item, { status: "waiting", blockedBy: [] });
  if (item?.status !== "waiting") return;
  item.retried = true;
  item.blockedBy.push(bugId);
}

export function recordFiled(current: QueueState, key: string, id: string, trusted = false): QueueState {
  const state = structuredClone(current);
  const errors = validateAgainstSchema(id, ID, "id");
  if (errors.length > 0) throw new Error(errors.join("\n"));
  const bug = state.bugs.find((candidate) => candidate.key === key);
  if (bug?.status !== "to file") throw new Error(`${key} is not waiting to be filed`);
  if (!mayInstruct(state.items.find((item) => item.id === id) ?? { trusted })) {
    throw new Error(`${id} is not confirmed to come from somebody who may write to the project; file ${key} as an issue of its own`);
  }
  Object.assign(bug, { status: "filed", id });
  if (bug.urgency !== "none") putInFront(state, id, bug.urgency);
  if (bug.stopped) retryAfter(state.items.find((item) => item.id === bug.foundIn), id);
  return state;
}

export interface IssueSummary {
  id: string;
  status: ItemStatus | "blocked" | "not started";
  reason?: string;
  links?: ReportLinks;
  decisions?: string[];
  question?: ParkedQuestion;
  answered?: boolean;
  waitsFor?: string[];
}

export interface RunSummary {
  startedAt: string;
  issues: IssueSummary[];
  bugs: QueueBug[];
  ended?: RunEnd;
}

export function summary(state: QueueState): RunSummary {
  const issues = state.items.map((item): IssueSummary => {
    const { id, reason, links, decisions, answered } = item;
    const question = answered ? undefined : item.question;
    const blockers = item.status === "waiting" ? openBlockers(state, item) : [];
    const leftOver = blockers.length > 0 ? "blocked" : "not started";
    const status = item.status === "waiting" && state.ended !== undefined ? leftOver : item.status;
    return { id, status, reason, links, decisions, question, answered, waitsFor: blockers.length > 0 ? blockers : undefined };
  });
  return { startedAt: state.startedAt, issues, bugs: state.bugs, ended: state.ended };
}

export type Parsed<T> = { value: T } | { errors: string[] };

const TEXT: SectionSchema = { type: "string", minLength: 1 };

function strictObject(properties: Record<string, SectionSchema>, optional: string[] = []): SectionSchema {
  return { type: "object", properties, required: Object.keys(properties).filter((key) => !optional.includes(key)), additionalProperties: false };
}

const ID: SectionSchema = { type: "string", pattern: "^[A-Za-z0-9_./#-]+$" };

const REQUEST_SCHEMA = strictObject({
  scope: { type: "string", enum: ["all", "named"] },
  visibility: { type: "string", enum: ["public", "private", "unknown"] },
  issues: {
    type: "array",
    items: strictObject({ id: ID, phase: { type: "string", enum: [...PHASES, "unknown"] }, named: { type: "boolean" }, trusted: { type: "boolean" }, blockedBy: { type: "array", items: ID } }, ["named", "trusted", "blockedBy"]),
  },
});

export function parseRequest(raw: unknown): Parsed<Omit<RunRequest, "startedAt">> {
  const errors = validateAgainstSchema(raw, REQUEST_SCHEMA, "request");
  return errors.length > 0 ? { errors } : { value: raw as Omit<RunRequest, "startedAt"> };
}

const DECISIONS: SectionSchema = { type: "array", items: TEXT };
const QUESTION = strictObject({ text: TEXT, options: { type: "array", items: TEXT } });

const REPORT_SCHEMA = strictObject({
  outcome: { type: "string", enum: [...OUTCOMES] },
  links: strictObject({ issue: TEXT, pr: TEXT, merge: TEXT, comment: TEXT }, ["pr", "merge", "comment"]),
  reason: TEXT,
  bugs: {
    type: "array",
    items: strictObject({ title: TEXT, evidence: TEXT, urgency: { type: "string", enum: [...URGENCIES] }, reason: TEXT, stopped: { type: "boolean" }, security: { type: "boolean" } }),
  },
  decisions: DECISIONS,
  question: QUESTION,
}, ["decisions", "question"]);

const PROOF: Partial<Record<Outcome, keyof ReportLinks>> = { merged: "merge", parked: "comment" };

export function parseReport(raw: unknown): Parsed<RunnerReport> {
  const errors = validateAgainstSchema(raw, REPORT_SCHEMA, "report");
  if (errors.length > 0) return { errors };
  const report = raw as RunnerReport;
  const proof = PROOF[report.outcome];
  if (proof !== undefined && report.links[proof] === undefined) return { errors: [`report.links.${proof}: required when the outcome is ${report.outcome}`] };
  if (report.outcome === "parked" && report.question === undefined) return { errors: ["report.question: required when the outcome is parked"] };
  if (report.question !== undefined && report.question.options.length < 2) return { errors: ["report.question.options: expected at least two"] };
  return { value: report };
}

export function reportFromPhase(phase: IssueFact["phase"]): RunnerReport {
  const outcome = phase === "done" ? "merged" : "failed";
  return { outcome, links: {}, reason: `no valid report from the runner; the issue is ${phase}`, bugs: [] };
}

export interface RunRequest extends QueueRequest {
  scope: "all" | "named";
}

function takeOver(state: QueueState, previous: QueueState, issues: IssueFact[]): void {
  for (const { id, named, trusted, urgency, status, question, answered, decisions, links } of previous.items) {
    const fact = issues.find((issue) => issue.id === id) ?? { id, phase: "unknown", named, trusted };
    const isOpen = question !== undefined && fact.phase !== "done";
    const isUnreported = previous.ended === undefined && decisions !== undefined && CLEARED.includes(status);
    if (!isOpen && !isUnreported) continue;
    const listed = state.items.find((item) => item.id === id);
    const item = listed ?? { ...queueItem(fact), urgency, started: true };
    if (listed === undefined) state.items.push(item);
    if (listed === undefined && isUnreported) Object.assign(item, { status, reason: undefined });
    else if (listed === undefined && mayInstruct(item)) item.status = answered ? "waiting" : "parked";
    Object.assign(item, { question, answered, decisions, links });
  }
  for (const bug of previous.bugs) {
    if (bug.status === "to file") addBug(state, bug, bug.foundIn);
    else if (bug.status === "kept private" && previous.ended === undefined) pushBug(state, bug);
  }
}

export function openRun(existing: QueueState | undefined, request: RunRequest): { state: QueueState; resumed: boolean } {
  if (request.scope === "all" && existing !== undefined && existing.ended === undefined) return { state: existing, resumed: true };
  const state = startQueue(request);
  if (existing !== undefined) takeOver(state, existing, request.issues);
  return { state, resumed: false };
}

export function queueFile(repoRoot: string, env: NodeJS.ProcessEnv): string {
  const { configDir, slug } = projectConfigLocation(repoRoot, env);
  const path = join(projectsDir(configDir), slug, "autopilot.json");
  const fromRepo = relative(repoRoot, path);
  if (!fromRepo.startsWith("..") && !isAbsolute(fromRepo)) throw new Error(`the queue file ${path} would be inside the repository`);
  return path;
}

const ITEM_STATUSES: ItemStatus[] = ["waiting", "running", "done", "skipped", ...OUTCOMES];

const STATE_SCHEMA: SectionSchema = {
  type: "object",
  required: ["version", "startedAt", "publicRepository", "failuresInRow", "items", "bugs"],
  properties: {
    version: { const: 1 },
    startedAt: TEXT,
    publicRepository: { type: "boolean" },
    failuresInRow: { type: "integer" },
    items: {
      type: "array",
      items: {
        type: "object",
        required: ["id", "named", "trusted", "status", "blockedBy", "urgency"],
        properties: { id: ID, named: { type: "boolean" }, trusted: { type: "boolean" }, status: { type: "string", enum: ITEM_STATUSES }, blockedBy: { type: "array", items: ID }, urgency: { type: "string", enum: [...URGENCIES] }, decisions: DECISIONS, question: QUESTION, answered: { type: "boolean" } },
      },
    },
    bugs: { type: "array", items: { type: "object", required: ["key", "status", "urgency", "foundIn"] } },
    ended: { type: "object", properties: { reason: TEXT, liftedBy: { type: "array", items: ID } } },
  },
};

export type QueueRead = { status: "absent" } | { status: "invalid"; errors: string[] } | { status: "found"; state: QueueState };

export function readQueue(path: string): QueueRead {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { status: "absent" };
    return { status: "invalid", errors: [(error as Error).message] };
  }
  try {
    const state = JSON.parse(text);
    const errors = validateAgainstSchema(state, STATE_SCHEMA, "queue");
    return errors.length > 0 ? { status: "invalid", errors } : { status: "found", state };
  } catch (error) {
    return { status: "invalid", errors: [(error as Error).message] };
  }
}

export function writeQueue(path: string, state: QueueState): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, path);
}
