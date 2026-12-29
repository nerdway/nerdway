import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  nextAction,
  openRun,
  parseReport,
  queueFile,
  readQueue,
  recordFiled as recordFiledAs,
  recordReport,
  reopen,
  reportFromPhase,
  startQueue,
  summary,
  type Action,
  type IssueFact,
  type QueueState,
  type ReportedBug,
  type RunnerReport,
  type Step,
  writeQueue,
} from "./autopilot-queue.ts";

const STARTED_AT = "2026-01-02T03:04:05.000Z";
const issue = (id: string, phase: IssueFact["phase"], rest: Partial<IssueFact> = {}): IssueFact => ({ id, phase, trusted: true, ...rest });
const start = (issues: IssueFact[], visibility: "public" | "private" | "unknown" = "private"): QueueState => startQueue({ issues, visibility, startedAt: STARTED_AT });
const ids = (state: QueueState): string[] => state.items.map((item) => item.id);
const recordFiled = (state: QueueState, key: string, id: string): QueueState => recordFiledAs(state, key, id, true);

test("selection: a run over open issues takes backlog and todo in the order of the tracker, and nothing already in work", () => {
  const state = start([issue("#5", "todo"), issue("#2", "in-progress"), issue("#9", "backlog"), issue("#3", "in-review"), issue("#4", "done")]);
  assert.deepEqual(ids(state), ["#5", "#9"]);
});

test("selection: an issue the user named is taken from in-progress and in-review too, never from done", () => {
  const state = start([issue("#2", "in-progress", { named: true }), issue("#3", "in-review", { named: true }), issue("#4", "done", { named: true })]);
  assert.deepEqual(ids(state), ["#2", "#3"]);
});

test("selection: an issue listed twice runs once", () => {
  assert.deepEqual(ids(start([issue("#5", "todo"), issue("#5", "todo")])), ["#5"]);
});

const OUTSIDER = "its author or last editor is not confirmed to have write access to the project";
const standing = (state: QueueState): [string, string, string | undefined][] => summary(state).issues.map(({ id, status, reason }) => [id, status, reason]);

for (const [name, fact] of [["cannot write", { trusted: false }], ["was not checked or could not be confirmed", { trusted: undefined }]] as const) {
  test(`authors: an issue whose author ${name} never runs and is reported with the reason`, () => {
    const { order, state, action } = run(start([issue("#1", "todo", fact), issue("#2", "backlog"), issue("#3", "backlog", fact)]), {});
    assert.deepEqual([order, action], [["#2"], { action: "finished" }]);
    assert.deepEqual(standing(state), [["#1", "skipped", OUTSIDER], ["#2", "merged", "merged for a reason"], ["#3", "skipped", OUTSIDER]]);
  });
}

test("authors: an issue the user named runs whoever wrote it, also when an epic lists it again", () => {
  const byOutsider = issue("#1", "in-progress", { trusted: false });
  const { order } = run(start([{ ...byOutsider, named: true }, byOutsider]), {});
  assert.deepEqual(order, ["#1"]);
});

test("authors: an issue another session works on is left out, not reported as an outsider's", () => {
  assert.deepEqual(ids(start([issue("#1", "in-progress", { trusted: false }), issue("#2", "done", { trusted: false })])), []);
});

test("authors: an issue that waits for a skipped one is reported as blocked by it", () => {
  const { order, state } = run(start([issue("#1", "todo", { trusted: false }), issue("#2", "todo", { blockedBy: ["#1"] })]), {});
  assert.deepEqual(order, []);
  assert.deepEqual(summary(state).issues[1], { id: "#2", status: "blocked", reason: undefined, links: undefined, decisions: undefined, question: undefined, answered: undefined, waitsFor: ["#1"] });
});

function reading(state: QueueState, phases: Record<string, IssueFact["phase"]>): { state: QueueState; action: Action } {
  let step = nextAction(state);
  while (step.action.action === "read-phase") {
    const { id } = step.action;
    step = nextAction(step.state, { id, phase: phases[id] ?? "todo" });
  }
  return step;
}

test("next: an issue is dispatched only after its phase was read again", () => {
  const first = nextAction(start([issue("#5", "todo"), issue("#9", "backlog")]));
  assert.deepEqual(first.action, { action: "read-phase", id: "#5" });
  const second = nextAction(first.state, { id: "#5", phase: "todo" });
  assert.deepEqual(second.action, { action: "dispatch", id: "#5", retry: false });
  assert.equal(second.state.items[0].status, "running");
});

test("next: an issue another session took since the start is left alone and the queue goes on", () => {
  const { state, action } = reading(start([issue("#5", "todo"), issue("#9", "backlog")]), { "#5": "in-progress" });
  assert.deepEqual(action, { action: "dispatch", id: "#9", retry: false });
  assert.deepEqual([state.items[0].status, state.items[0].reason], ["skipped", "in-progress in another session"]);
});

test("next: an issue closed since the start counts as done", () => {
  const { state } = reading(start([issue("#5", "todo"), issue("#9", "todo")]), { "#5": "done" });
  assert.equal(state.items[0].status, "done");
});

test("next: an issue whose phase the status map does not know is left alone", () => {
  const { state } = reading(start([issue("#5", "todo"), issue("#9", "todo")]), { "#5": "unknown" });
  assert.deepEqual([state.items[0].status, state.items[0].reason], ["skipped", "phase unknown"]);
});

test("next: a run interrupted while an issue was running takes that issue up again from its phase", () => {
  const { state } = reading(start([issue("#5", "todo"), issue("#9", "todo")]), {});
  const resumed = nextAction(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(resumed.action, { action: "read-phase", id: "#5" });
  assert.deepEqual(nextAction(resumed.state, { id: "#5", phase: "in-review" }).action, { action: "dispatch", id: "#5", retry: false });
});

test("next: an issue that was merged before its report was recorded counts as merged", () => {
  const { state } = reading(start([issue("#5", "todo"), issue("#9", "todo")]), {});
  const { state: after, action } = nextAction(state, { id: "#5", phase: "done" });
  assert.equal(after.items[0].status, "merged");
  assert.deepEqual(action, { action: "read-phase", id: "#9" });
});

test("next: a phase given for any issue but the next one is refused", () => {
  assert.throws(() => nextAction(start([issue("#5", "todo"), issue("#9", "todo")]), { id: "#9", phase: "todo" }), /#9 is not the next issue, #5 is/);
});

test("next: an empty queue is finished, and stays finished", () => {
  const { state, action } = nextAction(start([]));
  assert.deepEqual(action, { action: "finished" });
  assert.deepEqual(nextAction(state).action, { action: "finished" });
});

const QUESTION = { text: "Which rows may the clean-up delete?", options: ["Only rows without an owner: nothing in use is lost", "Every row before 2020: also removes archived reports"] };

const report = (outcome: RunnerReport["outcome"], bugs: ReportedBug[] = []): RunnerReport => ({
  outcome,
  links: { issue: "https://example.com/issues/1", pr: "https://example.com/pull/2", merge: "https://example.com/commit/3", comment: "https://example.com/issues/1#c4" },
  reason: `${outcome} for a reason`,
  bugs,
  ...(outcome === "parked" ? { question: QUESTION } : {}),
});

function run(state: QueueState, outcomes: Record<string, RunnerReport["outcome"]>): { order: string[]; state: QueueState; action: Action } {
  const order: string[] = [];
  let step = reading(state, {});
  while (step.action.action === "dispatch") {
    const { id } = step.action;
    order.push(id);
    step = reading(recordReport(step.state, id, report(outcomes[id] ?? "merged")), {});
  }
  return { order, ...step };
}

test("record: the outcome, the reason and the links of the report stay on the issue, and the next one follows", () => {
  const { state } = reading(start([issue("#5", "todo"), issue("#9", "todo")]), {});
  const recorded = recordReport(state, "#5", report("merged"));
  const { id, status, reason, links } = recorded.items[0];
  assert.deepEqual({ id, status, reason, links }, { id: "#5", status: "merged", reason: "merged for a reason", links: report("merged").links });
  assert.deepEqual(nextAction(recorded).action, { action: "read-phase", id: "#9" });
});

const DECISIONS = ["`formatDuration(NaN)` returns an empty string"];

test("decisions: what the agent decided for callers is stored with the issue and printed with its pull request, in a run read back from its file", () => {
  withProject((repo, configDir) => {
    const path = queueFile(repo, { NERDWAY_CONFIG_DIR: configDir });
    const { state } = reading(start(queueOf("#5", "#9")), {});
    writeQueue(path, recordReport(state, "#5", { ...report("merged"), decisions: DECISIONS }));
    const read = readQueue(path) as { state: QueueState };
    const [decided, untouched] = summary(read.state).issues;
    assert.deepEqual([decided.decisions, decided.links?.pr], [DECISIONS, "https://example.com/pull/2"]);
    assert.equal(untouched.decisions, undefined);
  });
});

test("decisions: the last report of an issue that was tried twice is the one that counts", () => {
  const failed = recordReport(reading(start(queueOf("#5")), {}).state, "#5", { ...report("failed"), decisions: DECISIONS });
  const again = recordReport(reading(reopen(failed, ["#5"]), {}).state, "#5", report("merged"));
  assert.equal(summary(again).issues[0].decisions, undefined);
});

test("record: a report for an issue that is not running is refused", () => {
  assert.throws(() => recordReport(start([issue("#5", "todo")]), "#5", report("merged")), /#5 is not running/);
});

test("blockers: an issue waits for the open blocker the queue holds, whatever the order", () => {
  const state = start([issue("#5", "todo", { blockedBy: ["#9"] }), issue("#7", "todo"), issue("#9", "todo")]);
  assert.deepEqual(run(state, {}).order, ["#7", "#9", "#5"]);
});

test("blockers: an issue whose blocker was parked, failed or is outside the queue never runs and is reported as blocked", () => {
  const state = start([
    issue("#1", "todo"),
    issue("#2", "todo", { blockedBy: ["#1"] }),
    issue("#3", "todo", { blockedBy: ["#99"] }),
    issue("#4", "todo", { blockedBy: ["#2"] }),
    issue("#5", "todo"),
    issue("#6", "todo", { blockedBy: ["#5"] }),
  ]);
  const { order, action, state: after } = run(state, { "#1": "parked", "#5": "failed" });
  assert.deepEqual(order, ["#1", "#5"]);
  assert.deepEqual(action, { action: "finished" });
  assert.deepEqual(
    summary(after).issues.map(({ id, status, waitsFor }) => [id, status, waitsFor]),
    [
      ["#1", "parked", undefined],
      ["#2", "blocked", ["#1"]],
      ["#3", "blocked", ["#99"]],
      ["#4", "blocked", ["#2"]],
      ["#5", "failed", undefined],
      ["#6", "blocked", ["#5"]],
    ],
  );
});

test("blockers: issues that block each other end as blocked instead of holding the run", () => {
  const { order, action } = run(start([issue("#1", "todo", { blockedBy: ["#2"] }), issue("#2", "todo", { blockedBy: ["#1"] })]), {});
  assert.deepEqual([order, action], [[], { action: "finished" }]);
});

test("failures: the run stops after three in a row and names the issues it did not reach", () => {
  const { order, action, state } = run(start(["#1", "#2", "#3", "#4"].map((id) => issue(id, "todo"))), { "#1": "failed", "#2": "failed", "#3": "failed" });
  assert.deepEqual(order, ["#1", "#2", "#3"]);
  assert.deepEqual(action, { action: "stop", reason: "three issues failed in a row" });
  assert.deepEqual(nextAction(state).action, action);
  assert.equal(summary(state).issues[3].status, "not started");
});

for (const between of ["merged", "parked"] as const) {
  test(`failures: a ${between} issue between two failures starts the count again`, () => {
    const queue = ["#1", "#2", "#3", "#4", "#5"].map((id) => issue(id, "todo"));
    const { order } = run(start(queue), { "#1": "failed", "#2": "failed", "#3": between, "#4": "failed", "#5": "failed" });
    assert.deepEqual(order, ["#1", "#2", "#3", "#4", "#5"]);
  });
}

test("parked: a parked issue is left out and never counts as a failure", () => {
  const { order, action } = run(start(["#1", "#2", "#3", "#4"].map((id) => issue(id, "todo"))), { "#1": "parked", "#2": "parked", "#3": "parked" });
  assert.deepEqual([order, action], [["#1", "#2", "#3", "#4"], { action: "finished" }]);
});

test("parked: the whole question and its options are printed with the issue", () => {
  const { state } = run(start(queueOf("#1")), { "#1": "parked" });
  assert.deepEqual(summary(state).issues[0].question, QUESTION);
});

test("reopen: one reply puts several parked issues back, the ended run goes on, and what waited for them follows", () => {
  const issues = [issue("#1", "todo"), issue("#2", "todo", { blockedBy: ["#1"] }), issue("#3", "todo"), issue("#4", "todo")];
  const { state: ended } = run(start(issues), { "#1": "parked", "#3": "parked", "#4": "parked" });
  const reopened = reopen(ended, ["#1", "#3"]);
  const { order, action, state } = run(reopened, {});
  assert.deepEqual([order, action], [["#1", "#2", "#3"], { action: "finished" }]);
  assert.deepEqual(summary(state).issues.map(({ id, status, question }) => [id, status, question]), [
    ["#1", "merged", undefined],
    ["#2", "merged", undefined],
    ["#3", "merged", undefined],
    ["#4", "parked", QUESTION],
  ]);
});

test("reopen: an issue in progress runs, because the user asked for it in the session", () => {
  const { state } = run(start(queueOf("#1")), { "#1": "parked" });
  assert.deepEqual(reading(reopen(state, ["#1"]), { "#1": "in-progress" }).action, { action: "dispatch", id: "#1", retry: false });
});

test("reopen: a skipped, a failed and a blocked issue run when the reply names them", () => {
  const issues = [issue("#1", "todo", { trusted: false }), issue("#2", "todo"), issue("#3", "todo", { blockedBy: ["#99"] })];
  const { state } = run(start(issues), { "#2": "failed" });
  assert.deepEqual(run(reopen(state, [], ["#1", "#2", "#3"]), {}).order, ["#1", "#2", "#3"]);
});

test("reopen: after three failures the count starts again", () => {
  const { state } = run(start(queueOf("#1", "#2", "#3", "#4")), { "#1": "failed", "#2": "failed", "#3": "failed" });
  assert.deepEqual(run(reopen(state, ["#3"]), { "#3": "failed" }).order, ["#3", "#4"]);
});

test("reopen: a merged issue and one outside the run are refused, and the queue stays as it was", () => {
  const { state } = run(start(queueOf("#1", "#2")), { "#2": "parked" });
  assert.throws(() => reopen(state, ["#2", "#1"]), /#1 is merged/);
  assert.throws(() => reopen(state, ["#7"]), /#7 is not in this run; start a new run with it/);
  assert.equal(summary(state).issues[1].status, "parked");
});

const bug = (title: string, urgency: ReportedBug["urgency"], rest: Partial<ReportedBug> = {}): ReportedBug => ({ title, evidence: "npm test: 1 fail", urgency, reason: `why ${title}`, stopped: false, security: false, ...rest });

function afterReport(state: QueueState, outcome: RunnerReport["outcome"], bugs: ReportedBug[]): Step {
  const running = reading(state, {});
  assert.equal(running.action.action, "dispatch");
  return nextAction(recordReport(running.state, (running.action as { id: string }).id, report(outcome, bugs)));
}

const queueOf = (...names: string[]): IssueFact[] => names.map((id) => issue(id, "todo"));

test("bugs: every reported bug is asked for before the next issue, until its filed issue is known", () => {
  const first = afterReport(start(queueOf("#1", "#2")), "merged", [bug("slow", "none")]);
  assert.deepEqual(first.action, {
    action: "file-bugs",
    bugs: [{ key: "bug-1", title: "slow", evidence: "npm test: 1 fail", reason: "why slow", urgency: "none", place: "backlog", foundIn: "#1" }],
  });
  assert.deepEqual(nextAction(first.state).action, first.action);
  assert.deepEqual(nextAction(recordFiled(first.state, "bug-1", "#50")).action, { action: "read-phase", id: "#2" });
});

test("bugs: a bug that is not urgent stays out of the queue and is listed at the end", () => {
  const filed = recordFiled(afterReport(start(queueOf("#1", "#2")), "merged", [bug("slow", "none")]).state, "bug-1", "#50");
  assert.deepEqual(ids(filed), ["#1", "#2"]);
  assert.deepEqual(
    summary(filed).bugs.map(({ id, title, urgency, status }) => ({ id, title, urgency, status })),
    [{ id: "#50", title: "slow", urgency: "none", status: "filed" }],
  );
});

for (const urgency of ["default-branch", "blocks-queue", "data-loss", "security"] as const) {
  test(`bugs: ${urgency} puts the filed bug in front of the waiting issues`, () => {
    const filed = recordFiled(afterReport(start(queueOf("#1", "#2")), "merged", [bug("urgent", urgency)]).state, "bug-1", "#50");
    assert.deepEqual(ids(filed), ["#1", "#50", "#2"]);
  });
}

test("bugs: several urgent bugs run in the order default branch, queue, data loss, security, then as they were found", () => {
  let { state } = afterReport(start(queueOf("#1", "#2")), "merged", [bug("a", "security"), bug("b", "data-loss"), bug("c", "data-loss"), bug("d", "default-branch"), bug("e", "blocks-queue")]);
  for (const [key, id] of [["bug-1", "#a"], ["bug-2", "#b"], ["bug-3", "#c"], ["bug-4", "#d"], ["bug-5", "#e"]]) state = recordFiled(state, key, id);
  assert.deepEqual(ids(state), ["#1", "#d", "#e", "#b", "#c", "#a", "#2"]);
});

test("bugs: an open duplicate that already waits in the queue moves to the front instead of running twice", () => {
  const filed = recordFiled(afterReport(start(queueOf("#1", "#2", "#3")), "merged", [bug("urgent", "data-loss")]).state, "bug-1", "#3");
  assert.deepEqual(ids(filed), ["#1", "#3", "#2"]);
});

test("bugs: a duplicate keeps the more urgent of its two reasons to go first", () => {
  const { state } = afterReport(start(queueOf("#1", "#2")), "merged", [bug("a", "default-branch"), bug("b", "data-loss"), bug("a again", "data-loss")]);
  const filed = [["bug-1", "#50"], ["bug-2", "#51"], ["bug-3", "#50"]].reduce((before, [key, id]) => recordFiled(before, key, id), state);
  assert.deepEqual(ids(filed), ["#1", "#50", "#51", "#2"]);
});

test("bugs: an open duplicate by an outsider is refused, so its text never runs in place of the bug", () => {
  const { state } = afterReport(start(queueOf("#1", "#2")), "merged", [bug("urgent", "data-loss")]);
  assert.throws(() => recordFiledAs(state, "bug-1", "#50"), /#50 is not confirmed .*file bug-1 as an issue of its own/);
  assert.throws(() => recordFiledAs(state, "bug-1", "#50", false), /#50 is not confirmed/);
  assert.deepEqual(ids(recordFiledAs(state, "bug-1", "#50", true)), ["#1", "#50", "#2"]);
});

test("bugs: an issue the queue skipped as an outsider's is no duplicate either, whatever the caller says", () => {
  const { state } = afterReport(start([issue("#1", "todo"), issue("#2", "todo", { trusted: false })]), "merged", [bug("urgent", "data-loss")]);
  assert.throws(() => recordFiledAs(state, "bug-1", "#2", true), /#2 is not confirmed/);
});

test("bugs: an outsider's issue the user named may stand for the bug", () => {
  const { state } = afterReport(start([issue("#1", "todo"), issue("#2", "todo"), issue("#3", "todo", { named: true, trusted: false })]), "merged", [bug("urgent", "data-loss")]);
  assert.deepEqual(ids(recordFiledAs(state, "bug-1", "#3")), ["#1", "#3", "#2"]);
});

for (const visibility of ["public", "unknown"] as const) {
  test(`security: with a ${visibility} repository the hole is never handed out for filing and is kept for the final report`, () => {
    const { state, action } = afterReport(start(queueOf("#1", "#2"), visibility), "merged", [bug("hole", "security")]);
    assert.deepEqual(action, { action: "read-phase", id: "#2" });
    assert.deepEqual(summary(state).bugs.map(({ title, status, id }) => [title, status, id]), [["hole", "kept private", undefined]]);
    assert.throws(() => recordFiled(state, "bug-1", "#50"), /bug-1 is not waiting to be filed/);
  });
}

for (const urgency of ["default-branch", "blocks-queue", "data-loss", "none"] as const) {
  test(`security: a hole reported with the urgency ${urgency} is kept private like any other hole`, () => {
    const { state, action } = afterReport(start(queueOf("#1", "#2"), "unknown"), "merged", [bug("hole", urgency, { security: true })]);
    assert.notEqual(action.action, "file-bugs");
    assert.deepEqual(summary(state).bugs.map(({ title, status, id }) => [title, status, id]), [["hole", "kept private", undefined]]);
  });
}

test("security: in a private repository a hole keeps its other urgency, and goes first when it has none", () => {
  const { action } = afterReport(start(queueOf("#1")), "merged", [bug("wipe", "data-loss", { security: true }), bug("leak", "none", { security: true })]);
  assert.equal(action.action, "file-bugs");
  assert.deepEqual((action as { bugs: { urgency: string; place: string }[] }).bugs.map(({ urgency, place }) => [urgency, place]), [["data-loss", "front"], ["security", "front"]]);
});

const PRIVATE_HOLE = { action: "stop", reason: "the default branch is broken by a security bug that is kept private; once somebody has repaired it, a new start of the skill goes on, and no reply does" };

test("security: a default branch broken by a hole nobody may see ends the run, because its repair cannot be queued", () => {
  const { action } = afterReport(start(queueOf("#1", "#2"), "unknown"), "failed", [bug("hole", "default-branch", { security: true, stopped: true })]);
  assert.deepEqual(action, PRIVATE_HOLE);
});

function stoppedOn(urgency: ReportedBug["urgency"]): QueueState {
  const { state } = afterReport(start(queueOf("#1", "#2")), "failed", [bug("blocker", urgency, { stopped: true })]);
  return recordFiled(state, "bug-1", "#50");
}

test("retry: an issue that stopped on a bug runs again right after that bug was merged", () => {
  const { order } = run(stoppedOn("blocks-queue"), {});
  assert.deepEqual(order, ["#50", "#1", "#2"]);
});

test("retry: the second dispatch says that it is the retry", () => {
  const bugFix = reading(stoppedOn("blocks-queue"), {});
  const again = reading(recordReport(bugFix.state, "#50", report("merged")), { "#1": "in-progress" });
  assert.deepEqual(again.action, { action: "dispatch", id: "#1", retry: true });
});

test("retry: an issue gets one more try, never a second one", () => {
  let step = reading(stoppedOn("blocks-queue"), {});
  step = reading(recordReport(step.state, "#50", report("merged")), {});
  step = nextAction(recordReport(step.state, "#1", report("failed", [bug("another", "blocks-queue", { stopped: true })])));
  assert.deepEqual(run(recordFiled(step.state, "bug-2", "#51"), {}).order, ["#51", "#2"]);
});

test("retry: without the merged bug there is no second try, and the issue is reported as blocked by it", () => {
  const { order, state } = run(stoppedOn("blocks-queue"), { "#50": "parked" });
  assert.deepEqual(order, ["#50", "#2"]);
  const [first] = summary(state).issues;
  assert.deepEqual([first.id, first.status, first.waitsFor], ["#1", "blocked", ["#50"]]);
});

test("retry: a less urgent bug of the same report waits for the bug that stopped the issue and for its retry", () => {
  const { state } = afterReport(start(queueOf("#1", "#2")), "failed", [bug("blocker", "blocks-queue", { stopped: true }), bug("other", "data-loss")]);
  const filed = recordFiled(recordFiled(state, "bug-1", "#50"), "bug-2", "#51");
  assert.deepEqual(run(filed, {}).order, ["#50", "#1", "#51", "#2"]);
});

test("retry: an issue that stopped on two bugs waits for both", () => {
  const { state } = afterReport(start(queueOf("#1", "#2")), "failed", [bug("a", "blocks-queue", { stopped: true }), bug("b", "data-loss", { stopped: true })]);
  const filed = recordFiled(recordFiled(state, "bug-1", "#50"), "bug-2", "#51");
  assert.deepEqual(run(filed, {}).order, ["#50", "#51", "#1", "#2"]);
});

test("retry: a failed issue that did not stop on the reported bug is not tried again", () => {
  const { state } = afterReport(start(queueOf("#1", "#2")), "failed", [bug("other", "data-loss")]);
  assert.deepEqual(run(recordFiled(state, "bug-1", "#50"), {}).order, ["#50", "#2"]);
});

test("retry: a bug the issue stopped on is urgent even when the report calls it none", () => {
  assert.deepEqual(run(stoppedOn("none"), {}).order, ["#50", "#1", "#2"]);
});

for (const outcome of ["failed", "parked"] as const) {
  test(`default branch: a repair that ends as ${outcome} ends the run`, () => {
    const { order, action } = run(stoppedOn("default-branch"), { "#50": outcome });
    assert.deepEqual(order, ["#50"]);
    assert.deepEqual(action, NOT_REPAIRED);
  });
}

test("default branch: a repair another session holds ends the run too", () => {
  const { action } = reading(stoppedOn("default-branch"), { "#50": "in-progress" });
  assert.deepEqual(action, NOT_REPAIRED);
});

const NOT_REPAIRED = { action: "stop", reason: "the default branch is broken and #50 did not repair it; a reply with #50 tries the repair again, and every other issue waits for it" };

function brokenBranch(repair: RunnerReport["outcome"]): QueueState {
  const parked = recordReport(reading(start(queueOf("#1", "#2", "#3")), {}).state, "#1", report("parked"));
  const { state } = afterReport(parked, "failed", [bug("red", "default-branch", { stopped: true })]);
  return run(recordFiled(state, "bug-1", "#50"), { "#50": repair }).state;
}

for (const repair of ["failed", "parked"] as const) {
  test(`default branch: an answer to another issue does not lift the stop after a repair that ${repair}`, () => {
    const reopened = reopen(brokenBranch(repair), ["#1"]);
    const { order, action, state } = run(reopened, {});
    assert.deepEqual([order, action], [[], NOT_REPAIRED]);
    assert.equal(summary(state).issues[0].status, "not started");
  });

  test(`default branch: a reply with the repair that ${repair} goes on, the repair first and the answered issues after it`, () => {
    const held = reopen(brokenBranch(repair), ["#1"]);
    assert.deepEqual(run(reopen(held, ["#50"]), {}).order, ["#50", "#1", "#2", "#3"]);
    assert.deepEqual(run(reopen(brokenBranch(repair), ["#1", "#50"]), { "#50": "failed" }).order, ["#50"]);
  });
}

test("default branch: a repair that waits for a bug of its own still holds the run", () => {
  const { state } = afterReport(recordFiled(afterReport(start(queueOf("#1", "#2")), "failed", [bug("red", "default-branch", { stopped: true })]).state, "bug-1", "#50"), "failed", [bug("deeper", "blocks-queue", { stopped: true })]);
  assert.deepEqual(nextAction(reopen(recordFiled(state, "bug-2", "#51"), ["#2"])).action, NOT_REPAIRED);
});

test("default branch: no reply lifts the stop for a hole that is kept private, also when it is the third failure in a row", () => {
  const failing = run(start(queueOf("#1", "#2", "#3", "#4"), "unknown"), { "#1": "parked" , "#2": "parked", "#3": "parked", "#4": "parked" }).state;
  const twice = { ...reopen(failing, ["#1", "#2"]), failuresInRow: 2 };
  const { state } = afterReport(twice, "failed", [bug("hole", "default-branch", { security: true })]);
  assert.deepEqual(run(reopen(state, ["#1", "#3"]), {}).action, PRIVATE_HOLE);
});

test("default branch: a repair filed with the third failure runs before the issues the reply puts back", () => {
  const parked = recordReport(reading(start(queueOf("#1", "#2", "#3")), {}).state, "#1", report("parked"));
  const { state } = afterReport({ ...parked, failuresInRow: 2 }, "failed", [bug("red", "default-branch")]);
  assert.deepEqual(run(reopen(recordFiled(state, "bug-1", "#50"), ["#1"]), {}).order, ["#50", "#1", "#3"]);
});

const VALID = { ...report("merged"), bugs: [{ title: "t", evidence: "e", urgency: "none", reason: "r", stopped: false, security: false }] };

test("report: the fixed shape of the runner's report is accepted as it is", () => {
  assert.deepEqual(parseReport(VALID), { value: VALID });
  const decided = { ...VALID, decisions: DECISIONS };
  assert.deepEqual(parseReport(decided), { value: decided });
  assert.deepEqual(parseReport(report("parked")), { value: report("parked") });
  const { pr: _pr, merge: _merge, comment: _comment, ...onlyIssue } = VALID.links;
  assert.deepEqual("errors" in parseReport({ ...VALID, outcome: "failed", links: onlyIssue, bugs: [] }), false);
});

const BROKEN: [string, unknown, RegExp][] = [
  ["prose instead of an object", "merged it", /report: expected object/],
  ["an unknown outcome", { ...VALID, outcome: "done" }, /report\.outcome: expected one of "merged", "parked", "failed"/],
  ["no reason", { ...VALID, reason: "" }, /report\.reason/],
  ["no list of bugs", { ...VALID, bugs: undefined }, /report\.bugs: expected array/],
  ["a bug without its urgency", { ...VALID, bugs: [{ title: "t", evidence: "e", reason: "r", stopped: false }] }, /report\.bugs\.0\.urgency: required/],
  ["a bug that does not say whether it stopped the issue", { ...VALID, bugs: [{ title: "t", evidence: "e", urgency: "none", reason: "r" }] }, /report\.bugs\.0\.stopped: required/],
  ["a bug that does not say whether it is a security hole", { ...VALID, bugs: [{ title: "t", evidence: "e", urgency: "data-loss", reason: "r", stopped: false }] }, /report\.bugs\.0\.security: required/],
  ["a merge without its commit", { ...VALID, links: { issue: "u" } }, /report\.links\.merge: required when the outcome is merged/],
  ["a parked issue without its question", { ...VALID, outcome: "parked", links: { issue: "u" } }, /report\.links\.comment: required when the outcome is parked/],
  ["a parked issue that names its question only by a link", { ...VALID, outcome: "parked" }, /report\.question: required when the outcome is parked/],
  ["a question with one option", { ...report("parked"), question: { text: "q", options: ["a"] } }, /report\.question\.options: expected at least two/],
  ["decisions that are no texts", { ...VALID, decisions: [{ choice: "x" }] }, /report\.decisions\.0: expected string/],
  ["a field outside the shape", { ...VALID, story: "long" }, /report\.story: unexpected property/],
];
for (const [name, raw, expected] of BROKEN) {
  test(`report: ${name} is refused`, () => {
    const parsed = parseReport(raw);
    assert.ok("errors" in parsed);
    assert.match(parsed.errors.join("\n"), expected);
  });
}

test("report: without a valid report the phase on the tracker decides between merged and failed", () => {
  assert.equal(reportFromPhase("done").outcome, "merged");
  for (const phase of ["backlog", "todo", "in-progress", "in-review", "unknown"] as const) assert.equal(reportFromPhase(phase).outcome, "failed", phase);
});

function withProject(body: (repo: string, configDir: string) => void): void {
  const base = mkdtempSync(join(tmpdir(), "nerdway-autopilot-"));
  try {
    const repo = join(base, "repo");
    mkdirSync(repo);
    writeFileSync(join(repo, ".nerdbrain-slug"), "demo\n");
    body(repo, join(base, "config"));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

test("file: the queue lives in the project's directory below the nerdway config directory, outside the repository", () => {
  withProject((repo, configDir) => {
    assert.equal(queueFile(repo, { NERDWAY_CONFIG_DIR: configDir }), join(configDir, "projects", "demo", "autopilot.json"));
  });
});

test("file: a config directory inside the repository is refused", () => {
  withProject((repo) => {
    assert.throws(() => queueFile(repo, { NERDWAY_CONFIG_DIR: join(repo, ".config") }), /inside the repository/);
  });
});

test("file: a project config kept under the old layout is moved before the queue takes its directory", () => {
  withProject((repo, configDir) => {
    mkdirSync(join(configDir, "demo"), { recursive: true });
    writeFileSync(join(configDir, "demo", "config.yml"), "tracker: github\n");
    writeQueue(queueFile(repo, { NERDWAY_CONFIG_DIR: configDir }), start(queueOf("#1")));
    assert.deepEqual(readdirSync(join(configDir, "projects", "demo")).sort(), ["autopilot.json", "config.yml"]);
  });
});

test("file: a written queue reads back as it was, with no temporary file left", () => {
  withProject((repo, configDir) => {
    const path = queueFile(repo, { NERDWAY_CONFIG_DIR: configDir });
    assert.deepEqual(readQueue(path), { status: "absent" });
    const state = stoppedOn("blocks-queue");
    writeQueue(path, state);
    writeQueue(path, state);
    assert.deepEqual(readQueue(path), { status: "found", state });
    assert.deepEqual(readdirSync(join(configDir, "projects", "demo")), ["autopilot.json"]);
  });
});

for (const [name, text] of [["broken JSON", "{"], ["another version", '{"version":2,"items":[],"bugs":[]}'], ["an item without a status", '{"version":1,"startedAt":"x","publicRepository":true,"failuresInRow":0,"items":[{"id":"#1"}],"bugs":[]}'], ["an item that does not say whether its author is trusted", '{"version":1,"startedAt":"x","publicRepository":true,"failuresInRow":0,"items":[{"id":"#1","status":"waiting","blockedBy":[],"urgency":"none"}],"bugs":[]}']]) {
  test(`file: ${name} is reported as invalid and left as it is`, () => {
    withProject((repo, configDir) => {
      const path = queueFile(repo, { NERDWAY_CONFIG_DIR: configDir });
      writeQueue(path, start([]));
      writeFileSync(path, text);
      const read = readQueue(path);
      assert.equal(read.status, "invalid");
      assert.equal(readFileSync(path, "utf8"), text);
    });
  });
}

const openRequest = (scope: "all" | "named", issues: IssueFact[]) => ({ scope, issues, visibility: "private" as const, startedAt: "2026-02-02T00:00:00.000Z" });

test("resume: a run interrupted halfway goes on in the same order when no issue is named, whatever the tracker lists now", () => {
  const halfway = reading(start(queueOf("#1", "#2", "#3")), {});
  const later = recordReport(halfway.state, "#1", report("merged"));
  const { state, resumed } = openRun(later, openRequest("all", queueOf("#3", "#2", "#4")));
  assert.equal(resumed, true);
  assert.deepEqual(state, later);
  assert.deepEqual(run(state, {}).order, ["#2", "#3"]);
});

test("resume: named issues start a new run, and so does a run without names after the last one ended", () => {
  const unfinished = start(queueOf("#1"));
  assert.deepEqual(ids(openRun(unfinished, openRequest("named", [issue("#7", "todo", { named: true })])).state), ["#7"]);
  const ended = run(unfinished, {}).state;
  const next = openRun(ended, openRequest("all", queueOf("#8")));
  assert.deepEqual([ids(next.state), next.resumed], [["#8"], false]);
});

function endedWithBugToFile(): QueueState {
  const repair = reading(stoppedOn("default-branch"), {});
  const step = nextAction(recordReport(repair.state, "#50", report("failed", [bug("a", "none"), bug("b", "data-loss")])));
  assert.equal(step.action.action, "file-bugs");
  assert.notEqual(step.state.ended, undefined);
  return recordFiled(step.state, "bug-2", "#60");
}

for (const scope of ["all", "named"] as const) {
  test(`resume: a new run with scope ${scope} files first what the run before it could not file`, () => {
    const { state, resumed } = openRun(endedWithBugToFile(), openRequest(scope, queueOf("#8")));
    assert.equal(resumed, false);
    const { action } = nextAction(state);
    assert.deepEqual(action, {
      action: "file-bugs",
      bugs: [{ key: "bug-1", title: "b", evidence: "npm test: 1 fail", reason: "why b", urgency: "data-loss", place: "front", foundIn: "#50" }],
    });
    assert.deepEqual(run(recordFiled(state, "bug-1", "#61"), {}).order, ["#61", "#8"]);
  });
}

test("resume: an issue of the new run waits for the unfiled bug that stopped it in the run before", () => {
  const stopped = afterReport(start(queueOf("#1")), "failed", [bug("blocker", "blocks-queue", { stopped: true })]);
  const { state } = openRun(stopped.state, openRequest("named", [issue("#1", "in-progress", { named: true })]));
  const filed = recordFiled(state, "bug-1", "#50");
  assert.deepEqual(run(filed, { "#50": "parked" }).order, ["#50"]);
  const repaired = reading(recordReport(reading(filed, {}).state, "#50", report("merged")), { "#1": "in-progress" });
  assert.deepEqual(repaired.action, { action: "dispatch", id: "#1", retry: true });
});

test("resume: skipped issues stay skipped with their reason and a filed bug still runs, in a run read back from its file", () => {
  withProject((repo, configDir) => {
    const path = queueFile(repo, { NERDWAY_CONFIG_DIR: configDir });
    const stopped = afterReport(start([issue("#1", "todo"), issue("#2", "todo", { trusted: false })]), "merged", [bug("urgent", "data-loss")]);
    writeQueue(path, recordFiled(stopped.state, "bug-1", "#50"));
    const read = readQueue(path);
    assert.equal(read.status, "found");
    const { state, resumed } = openRun((read as { state: QueueState }).state, openRequest("all", [issue("#2", "todo")]));
    assert.equal(resumed, true);
    const { order, state: after } = run(state, {});
    assert.deepEqual(order, ["#50"]);
    assert.deepEqual(standing(after).find(([id]) => id === "#2"), ["#2", "skipped", OUTSIDER]);
  });
});

function endedWithParked(): QueueState {
  return run(start([issue("#1", "todo"), issue("#2", "todo", { named: true })]), { "#1": "parked", "#2": "parked" }).state;
}

for (const scope of ["all", "named"] as const) {
  test(`resume: a new run with scope ${scope} prints the questions the run before it left open, without running them`, () => {
    const { state, resumed } = openRun(endedWithParked(), openRequest(scope, queueOf("#8")));
    assert.equal(resumed, false);
    const { order, state: after } = run(state, {});
    assert.deepEqual(order, ["#8"]);
    assert.deepEqual(summary(after).issues.map(({ id, status, question }) => [id, status, question]), [["#8", "merged", undefined], ["#1", "parked", QUESTION], ["#2", "parked", QUESTION]]);
    assert.deepEqual(run(reopen(after, ["#1"]), {}).order, ["#1"]);
  });
}

const questions = (state: QueueState) => summary(state).issues.map(({ id, status, question }) => [id, status, question]);

test("resume: an open question stays with an issue the new run takes up but does not reach, over any number of runs", () => {
  const listed = [issue("#8", "todo"), issue("#9", "todo"), issue("#7", "todo"), issue("#1", "todo"), issue("#2", "todo", { blockedBy: ["#99"] })];
  const failing = { "#8": "failed", "#9": "failed", "#7": "failed" } as const;
  let state = endedWithParked();
  for (let runs = 0; runs < 2; runs += 1) state = run(openRun(state, openRequest("all", listed)).state, failing).state;
  assert.deepEqual(questions(state).slice(3), [["#1", "not started", QUESTION], ["#2", "blocked", QUESTION]]);
  assert.equal(summary(state).issues[3].links?.comment, "https://example.com/issues/1#c4");
  assert.deepEqual(questions(openRun(state, openRequest("named", [issue("#6", "todo", { named: true })])).state), [["#6", "waiting", undefined], ["#1", "parked", QUESTION], ["#2", "parked", QUESTION]]);
});

test("resume: the report of the runner settles a question taken over from an earlier run", () => {
  for (const outcome of ["merged", "failed"] as const) {
    const { state } = run(openRun(endedWithParked(), openRequest("all", queueOf("#1", "#2"))).state, { "#1": outcome });
    assert.deepEqual(questions(state), [["#1", outcome, undefined], ["#2", "merged", undefined]]);
  }
  const { state } = reading(openRun(endedWithParked(), openRequest("all", queueOf("#1", "#2"))).state, { "#1": "done", "#2": "done" });
  assert.deepEqual(questions(state), [["#1", "done", undefined], ["#2", "done", undefined]]);
});

test("resume: an answered issue the run did not reach is not asked about again and runs in the next run, also when it is in progress", () => {
  const held = reopen(brokenBranch("failed"), ["#1"]);
  assert.deepEqual([summary(held).issues[0].question, summary(held).issues[0].answered], [undefined, true]);
  for (const request of [openRequest("all", [issue("#8", "todo"), issue("#1", "in-progress")]), openRequest("named", [issue("#8", "todo", { named: true })])]) {
    let step = reading(openRun(held, request).state, {});
    assert.deepEqual(step.action, { action: "dispatch", id: "#8", retry: false });
    step = reading(recordReport(step.state, "#8", report("merged")), { "#1": "in-progress" });
    assert.deepEqual(step.action, { action: "dispatch", id: "#1", retry: false });
    assert.equal(summary(recordReport(step.state, "#1", report("merged"))).issues[1].answered, undefined);
  }
});

function interruptedAfterDecision(): QueueState {
  const { state } = reading(start(queueOf("#3", "#4", "#5")), {});
  const decided = reading(recordReport(state, "#3", { ...report("merged"), decisions: DECISIONS }), {});
  return recordReport(decided.state, "#4", report("merged"));
}
const decisions = (state: QueueState) => summary(state).issues.map(({ id, status, decisions: taken, links }) => [id, status, taken, taken && links?.pr]);
const named = (id: string) => openRequest("named", [issue(id, "todo", { named: true })]);

test("resume: the decisions merged by an interrupted run reach the report of the run that replaces it, over any number of interruptions", () => {
  const first = openRun(interruptedAfterDecision(), named("#8")).state;
  const second = openRun(first, named("#9")).state;
  assert.deepEqual(decisions(second), [["#9", "waiting", undefined, undefined], ["#3", "merged", DECISIONS, "https://example.com/pull/2"]]);
  assert.deepEqual(run(second, {}).order, ["#9"]);
});

test("resume: decisions of a run that ended are not reported a second time", () => {
  const { state } = run(openRun(interruptedAfterDecision(), named("#8")).state, {});
  assert.deepEqual(decisions(openRun(state, named("#9")).state), [["#9", "waiting", undefined, undefined]]);
});

const HOLE = bug("hole", "none", { security: true, evidence: "GET /admin answers without a login" });
const KEPT = { ...HOLE, urgency: "security", foundIn: "#3", status: "kept private", key: "bug-1" };
const interruptedWithHole = (): QueueState => afterReport(start(queueOf("#3", "#4"), "unknown"), "merged", [HOLE]).state;

test("resume: a hole kept private by an interrupted run reaches the report of the run that replaces it, over any number of interruptions", () => {
  let state = interruptedWithHole();
  for (const id of ["#8", "#9", "#10"]) {
    state = openRun(state, named(id)).state;
    assert.deepEqual(summary(state).bugs, [KEPT]);
  }
});

test("resume: a hole kept private by a run that ended is not reported a second time", () => {
  for (const ended of [run(interruptedWithHole(), {}).state, run(openRun(interruptedWithHole(), named("#8")).state, {}).state]) {
    assert.deepEqual(summary(ended).bugs, [KEPT]);
    for (const request of [named("#9"), openRequest("all", queueOf("#9"))]) assert.deepEqual(summary(openRun(ended, request).state).bugs, []);
  }
});

test("resume: a start without names keeps the hole, in the interrupted run and in one that had taken it over", () => {
  for (const interrupted of [interruptedWithHole(), openRun(interruptedWithHole(), named("#8")).state]) {
    const { state, resumed } = openRun(interrupted, openRequest("all", queueOf("#9")));
    assert.deepEqual([resumed, summary(state).bugs, summary(run(state, {}).state).bugs], [true, [KEPT], [KEPT]]);
  }
});

function toTheEnd(state: QueueState, found: ReportedBug[]): { state: QueueState; actions: Action[] } {
  const actions: Action[] = [];
  let step = nextAction(state);
  for (;;) {
    const { action } = step;
    actions.push(action);
    if (action.action === "read-phase") step = nextAction(step.state, { id: action.id, phase: "todo" });
    else if (action.action === "dispatch") step = nextAction(recordReport(step.state, action.id, report("merged", found.splice(0))));
    else if (action.action === "file-bugs") step = nextAction(recordFiled(step.state, action.bugs[0].key, `filed-${action.bugs[0].title}`));
    else return { state: step.state, actions };
  }
}

test("resume: a hole taken over is never handed out for filing, also when the new run is told that the repository is private", () => {
  const { state } = openRun(interruptedWithHole(), named("#8"));
  assert.equal(state.publicRepository, false);
  assert.throws(() => recordFiled(state, "bug-1", "#50"), /bug-1 is not waiting to be filed/);
  const end = toTheEnd(state, []);
  assert.deepEqual(end.actions.map(({ action }) => action), ["read-phase", "dispatch", "finished"]);
  assert.deepEqual(summary(end.state).bugs, [KEPT]);
});

test("resume: next to a hole taken over, the bugs carried with it and those the new run finds have keys of their own and are the only ones filed", () => {
  const first = afterReport(start(queueOf("#3", "#4"), "unknown"), "merged", [bug("fixed", "none"), HOLE, bug("slow", "none")]);
  const { state } = openRun(recordFiled(first.state, "bug-1", "#50"), named("#8"));
  const end = toTheEnd(state, [bug("late", "none"), bug("leak", "none", { security: true })]);
  const handedOut = end.actions.flatMap((action) => (action.action === "file-bugs" ? action.bugs.map(({ key, title }) => [key, title]) : []));
  assert.deepEqual(handedOut, [["bug-2", "slow"], ["bug-3", "late"], ["bug-4", "leak"], ["bug-4", "leak"]]);
  assert.deepEqual(summary(end.state).bugs.map(({ key, title, status, id }) => [key, title, status, id]), [
    ["bug-1", "hole", "kept private", undefined],
    ["bug-2", "slow", "filed", "filed-slow"],
    ["bug-3", "late", "filed", "filed-late"],
    ["bug-4", "leak", "filed", "filed-leak"],
  ]);
});

test("resume: a merged issue with decisions that the new run lists again stays in the report once", () => {
  const { state } = openRun(interruptedAfterDecision(), named("#3"));
  assert.deepEqual(decisions(state), [["#3", "waiting", DECISIONS, "https://example.com/pull/2"]]);
});

test("resume: a parked issue the new run takes up again is not listed twice, and one that is done is dropped", () => {
  const { state } = openRun(endedWithParked(), openRequest("all", [issue("#1", "todo"), issue("#2", "done")]));
  assert.deepEqual(summary(state).issues.map(({ id, status }) => [id, status]), [["#1", "waiting"]]);
});

for (const phase of ["todo", "in-progress"] as const) {
  test(`resume: a parked issue in ${phase} whose text an outsider may have changed is skipped with that reason and keeps its question, over any number of runs`, () => {
    const untrusted = openRun(endedWithParked(), openRequest("all", [issue("#1", "todo"), issue("#2", phase, { trusted: false })])).state;
    const later = openRun(run(untrusted, { "#1": "parked" }).state, openRequest("named", [issue("#8", "todo", { named: true })])).state;
    for (const state of [untrusted, later]) {
      const skipped = summary(state).issues.find(({ id }) => id === "#2");
      assert.deepEqual([skipped?.status, skipped?.reason, skipped?.question], ["skipped", OUTSIDER, QUESTION]);
    }
  });
}

test("resume: an answer given before an outsider may have changed the issue does not run it", () => {
  const held = reopen(brokenBranch("failed"), ["#1"]);
  const { state } = openRun(held, openRequest("all", [issue("#1", "in-progress", { trusted: false })]));
  assert.deepEqual(run(state, {}).order, []);
  assert.deepEqual(standing(state)[0], ["#1", "skipped", OUTSIDER]);
});

test("resume: a skipped issue with a question is parked again once its author and last editor are confirmed", () => {
  const untrusted = openRun(endedWithParked(), openRequest("all", [issue("#1", "in-progress", { trusted: false })])).state;
  const { state } = openRun(run(untrusted, {}).state, openRequest("all", [issue("#1", "in-progress")]));
  assert.deepEqual(standing(state)[0], ["#1", "parked", undefined]);
  assert.deepEqual(run(reopen(state, ["#1"]), {}).order, ["#1"]);
});

test("reopen: an answer never runs an issue skipped for its author or editor, its ID alone does", () => {
  const { state } = run(openRun(endedWithParked(), openRequest("all", [issue("#1", "todo", { trusted: false }), issue("#2", "in-progress")])).state, {});
  assert.throws(() => reopen(state, ["#2", "#1"]), /#1 is skipped: its author or last editor is not confirmed .*an answer does not run it/);
  const named = reopen(state, ["#2"], ["#1"]);
  assert.deepEqual([questions(named), run(named, {}).order], [[["#1", "waiting", QUESTION], ["#2", "waiting", undefined]], ["#1", "#2"]]);
});
