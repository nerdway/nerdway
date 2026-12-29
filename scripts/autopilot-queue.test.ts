import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const SCRIPT = join(import.meta.dirname, "autopilot-queue.ts");

interface Project {
  directory: string;
  call: (args: string[], input?: unknown) => { status: number | null; out: Record<string, any>; stderr: string };
}

function withProject(body: (project: Project) => void): void {
  const base = mkdtempSync(join(tmpdir(), "nerdway-autopilot-cli-"));
  try {
    const repo = join(base, "repo");
    mkdirSync(repo);
    writeFileSync(join(repo, ".nerdbrain-slug"), "demo\n");
    const env = { ...process.env, NERDWAY_CONFIG_DIR: join(base, "config") };
    const call: Project["call"] = (args, input) => {
      const text = input === undefined ? "" : typeof input === "string" ? input : JSON.stringify(input);
      const result = spawnSync(process.execPath, [SCRIPT, ...args, "--repo", repo], { env, input: text, encoding: "utf8" });
      return { status: result.status, out: result.stdout.trim() === "" ? {} : JSON.parse(result.stdout), stderr: result.stderr };
    };
    body({ directory: join(base, "config", "projects", "demo"), call });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

const REQUEST = { scope: "all", visibility: "private", issues: [{ id: "#1", phase: "todo", trusted: true }, { id: "#2", phase: "backlog", trusted: true }, { id: "#3", phase: "in-progress", trusted: true }] };
const MERGED = { outcome: "merged", links: { issue: "https://example.com/1", merge: "https://example.com/c/1" }, reason: "done", bugs: [] };
const BUG = { title: "tests hang", evidence: "npm test never ends", urgency: "blocks-queue", reason: "no issue can be checked", stopped: true, security: false };

test("a whole run: every command prints the next action, and the queue ends as finished", () => {
  withProject(({ call }) => {
    const started = call(["start"], REQUEST);
    assert.equal(started.status, 0, started.stderr);
    assert.deepEqual(started.out, { run: "new", queue: ["#1", "#2"], parked: [], skipped: [], action: "read-phase", id: "#1" });
    assert.deepEqual(call(["next", "#1", "todo"]).out, { action: "dispatch", id: "#1", retry: false });
    const failed = call(["record", "#1"], { outcome: "failed", links: { issue: "https://example.com/1" }, reason: "tests hang", bugs: [BUG] });
    assert.equal(failed.out.action, "file-bugs");
    assert.deepEqual([failed.out.bugs[0].key, failed.out.bugs[0].place, failed.out.bugs[0].blocks], ["bug-1", "front", "#1"]);
    assert.deepEqual(call(["filed", "bug-1", "#9", "--trusted"]).out, { action: "read-phase", id: "#9" });
    call(["next", "#9", "backlog"]);
    assert.deepEqual(call(["record", "#9"], MERGED).out, { action: "read-phase", id: "#1" });
    assert.deepEqual(call(["next", "#1", "in-progress"]).out, { action: "dispatch", id: "#1", retry: true });
    call(["record", "#1"], MERGED);
    call(["next", "#2", "backlog"]);
    assert.deepEqual(call(["record", "#2"], MERGED).out, { action: "finished" });
    const { out } = call(["status"]);
    assert.deepEqual(out.issues.map(({ id, status }: { id: string; status: string }) => [id, status]), [["#1", "merged"], ["#9", "merged"], ["#2", "merged"]]);
    assert.deepEqual(out.bugs.map(({ id }: { id: string }) => id), ["#9"]);
  });
});

test("a reply in the session: the answered issues go on in the ended run, and a new run prints what is still open", () => {
  withProject(({ call }) => {
    const question = { text: "Which channel gets the release?", options: ["Beta: only testers see it", "Stable: everybody gets it"] };
    const parked = { outcome: "parked", links: { issue: "https://example.com/1", comment: "https://example.com/1#c2" }, reason: "every option publishes a package", bugs: [], question };
    call(["start"], REQUEST);
    for (const id of ["#1", "#2"]) {
      call(["next", id, "todo"]);
      call(["record", id], parked);
    }
    assert.deepEqual(call(["status"]).out.issues.map((item: { question: unknown }) => item.question), [question, question]);
    assert.deepEqual(call(["reopen", "#1"]).out, { action: "read-phase", id: "#1" });
    call(["next", "#1", "todo"]);
    assert.deepEqual(call(["record", "#1"], MERGED).out, { action: "finished" });
    const next = call(["start"], { ...REQUEST, issues: [] }).out;
    assert.deepEqual([next.queue, next.parked, next.action], [[], ["#2"], "finished"]);
    assert.deepEqual(call(["start"], REQUEST).out.queue, ["#1", "#2"]);
    assert.deepEqual(call(["status"]).out.issues[1].question, question);
    assert.deepEqual(call(["reopen", "#2", "#7"]).status, 1);
    assert.equal(call(["reopen"]).status, 2);
  });
});

test("resume: start without names prints that the interrupted run goes on, in its own order", () => {
  withProject(({ call }) => {
    call(["start"], REQUEST);
    call(["next", "#1", "todo"]);
    const again = call(["start"], { ...REQUEST, issues: [{ id: "#2", phase: "todo" }] });
    assert.deepEqual(again.out, { run: "resumed", queue: ["#1", "#2"], parked: [], skipped: [], action: "read-phase", id: "#1" });
  });
});

test("a run that replaces an interrupted one prints its merged decisions in status and only its own issues as the queue", () => {
  withProject(({ call }) => {
    call(["start"], REQUEST);
    call(["next", "#1", "todo"]);
    call(["record", "#1"], { ...MERGED, decisions: ["`parse` refuses an empty name"] });
    const next = call(["start"], { ...REQUEST, scope: "named", issues: [{ id: "#7", phase: "todo", named: true }] }).out;
    assert.deepEqual([next.run, next.queue], ["new", ["#7"]]);
    const [, merged] = call(["status"]).out.issues;
    assert.deepEqual([merged.id, merged.status, merged.decisions, merged.links.merge], ["#1", "merged", ["`parse` refuses an empty name"], "https://example.com/c/1"]);
  });
});

test("a run that replaces an interrupted one prints in status the hole that one kept private, with its evidence", () => {
  withProject(({ call }) => {
    const hole = { title: "open admin page", evidence: "GET /admin answers without a login", urgency: "none", reason: "anybody can read the accounts", stopped: false, security: true };
    call(["start"], { ...REQUEST, visibility: "unknown" });
    call(["next", "#1", "todo"]);
    call(["record", "#1"], { ...MERGED, bugs: [hole] });
    const next = call(["start"], { ...REQUEST, scope: "named", issues: [{ id: "#7", phase: "todo", named: true }] }).out;
    assert.deepEqual([next.run, next.action, next.id], ["new", "read-phase", "#7"]);
    const [kept, ...others] = call(["status"]).out.bugs;
    assert.deepEqual([kept.status, kept.title, kept.evidence, kept.foundIn, others], ["kept private", hole.title, hole.evidence, "#1", []]);
  });
});

test("a new run keeps the file of the one before it, with the findings that were never filed", () => {
  withProject(({ directory, call }) => {
    call(["start"], { ...REQUEST, visibility: "unknown" });
    call(["next", "#1", "todo"]);
    call(["record", "#1"], { ...MERGED, bugs: [{ ...BUG, urgency: "data-loss", security: true, stopped: false }] });
    const fresh = call(["start"], { ...REQUEST, scope: "named", issues: [{ id: "#7", phase: "in-review", named: true }] });
    assert.deepEqual([fresh.out.run, fresh.out.queue], ["new", ["#7"]]);
    const files = readdirSync(directory).filter((name) => name !== "autopilot.json");
    assert.equal(files.length, 1);
    assert.match(files[0], /^autopilot-[0-9TZ-]+\.json$/);
    assert.match(readFileSync(join(directory, files[0]), "utf8"), /tests hang/);
  });
});

test("authors: without the trusted fact an issue is skipped, and an issue is refused as the bug's", () => {
  withProject(({ call }) => {
    const started = call(["start"], { ...REQUEST, issues: [{ id: "#5", phase: "todo" }, ...REQUEST.issues] });
    assert.deepEqual([started.out.skipped, started.out.id], [["#5"], "#1"]);
    assert.match(call(["start"], { ...REQUEST, scope: "named", issues: [{ id: "#5", phase: "todo", trusted: "unknown" }] }).stderr, /issues\.0\.trusted: expected boolean/);
    call(["next", "#1", "todo"]);
    call(["record", "#1"], { ...MERGED, bugs: [BUG] });
    const refused = call(["filed", "bug-1", "#9"]);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /file bug-1 as an issue of its own/);
    assert.equal(call(["next"]).out.action, "file-bugs");
    assert.equal(call(["next", "--trusted"]).status, 2);
    assert.equal(call(["filed", "bug-1", "#9", "--trusted"]).out.id, "#9");
    const [first] = call(["status"]).out.issues;
    assert.deepEqual([first.id, first.status], ["#5", "skipped"]);
    assert.match(call(["reopen", "#5"]).stderr, /--named '#5'/);
    assert.equal(call(["next", "--named", "#5"]).status, 2);
    assert.equal(call(["reopen", "--named", "#5"]).status, 0);
    assert.equal(call(["status"]).out.issues[0].status, "waiting");
  });
});

test("record: a broken report is refused with its errors, and the phase then closes the issue", () => {
  withProject(({ call }) => {
    call(["start"], REQUEST);
    call(["next", "#1", "todo"]);
    const refused = call(["record", "#1"], "The issue was merged.");
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /not valid JSON/);
    assert.match(call(["record", "#1"], { ...MERGED, links: {} }).stderr, /report\.links\.issue: required/);
    assert.deepEqual(call(["record", "#1", "--phase", "in-progress"]).out, { action: "read-phase", id: "#2" });
    const [first] = call(["status"]).out.issues;
    assert.deepEqual([first.status, first.reason], ["failed", "no valid report from the runner; the issue is in-progress"]);
  });
});

test("an ID that could change a command is refused", () => {
  withProject(({ call }) => {
    assert.match(call(["start"], { ...REQUEST, issues: [{ id: "#1; rm -rf x", phase: "todo" }] }).stderr, /issues\.0\.id: does not match/);
    call(["start"], REQUEST);
    call(["next", "#1", "todo"]);
    call(["record", "#1"], { ...MERGED, bugs: [BUG] });
    assert.equal(call(["filed", "bug-1", "$(id)", "--trusted"]).status, 1);
  });
});

test("exit codes: 1 refused input or queue file, 2 wrong arguments, 3 no run", () => {
  withProject(({ directory, call }) => {
    assert.equal(call(["next"]).status, 3);
    assert.equal(call(["status"]).status, 3);
    assert.equal(call([]).status, 2);
    assert.equal(call(["next", "#1"]).status, 2);
    assert.equal(call(["start"], { ...REQUEST, scope: "some" }).status, 1);
    assert.equal(existsSync(directory), false);
    call(["start"], REQUEST);
    assert.equal(call(["next", "#1", "closed"]).status, 2);
    assert.equal(call(["record", "#2"], MERGED).status, 1);
    writeFileSync(join(directory, "autopilot.json"), "{");
    for (const args of [["next"], ["status"]]) assert.equal(call(args).status, 1);
    const refused = call(["start"], REQUEST);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /autopilot\.json[^]*move it away/);
    assert.equal(readFileSync(join(directory, "autopilot.json"), "utf8"), "{");
  });
});
