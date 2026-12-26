import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { SkillEvalsFile } from "../types/evals.ts";
import { changedSkills, estimateRun, estimateText, selectCases } from "./eval-select.ts";
import { GIT_TEST_ENV } from "./git-test-env.ts";

function repository(branch = "main") {
  const root = mkdtempSync(join(tmpdir(), "nerdway-eval-select-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { env: GIT_TEST_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  git("init", "-q", "-b", branch);
  for (const skill of ["alpha", "beta", "gamma", "delta"]) write(`skills/${skill}/SKILL.md`, `${skill} has its own text\n`);
  write("README.md", "readme\n");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  return { root, git, write, remove: () => rmSync(root, { recursive: true, force: true }) };
}

test("committed, staged, unstaged and untracked files all mark their skill as changed", () => {
  const repo = repository();
  try {
    assert.deepEqual(changedSkills(repo.root), { ok: true, value: [] });
    repo.git("switch", "-q", "-c", "work");
    repo.write("skills/delta/evals/evals.json", "{}\n");
    repo.git("add", "-A");
    repo.git("commit", "-q", "-m", "committed");
    repo.write("skills/beta/SKILL.md", "beta is staged\n");
    repo.git("add", "-A");
    repo.write("skills/alpha/SKILL.md", "alpha is unstaged\n");
    repo.write("skills/zeta/new file.md", "untracked\n");
    repo.write("README.md", "not a skill\n");
    assert.deepEqual(changedSkills(repo.root), { ok: true, value: ["alpha", "beta", "delta", "zeta"] });
  } finally {
    repo.remove();
  }
});

test("a local main left behind origin/main does not add skills that changed there", () => {
  const repo = repository();
  try {
    repo.git("switch", "-q", "-c", "upstream");
    repo.write("skills/beta/SKILL.md", "beta changed upstream\n");
    repo.git("commit", "-q", "-am", "theirs");
    repo.git("update-ref", "refs/remotes/origin/main", "HEAD");
    repo.git("switch", "-q", "-c", "work");
    repo.write("skills/alpha/SKILL.md", "alpha changed here\n");
    repo.git("commit", "-q", "-am", "mine");
    assert.deepEqual(changedSkills(repo.root), { ok: true, value: ["alpha"] });
  } finally {
    repo.remove();
  }
});

test("a commit that main gained later does not count as a change of this branch", () => {
  const repo = repository();
  try {
    repo.git("switch", "-q", "-c", "work");
    repo.write("skills/alpha/SKILL.md", "alpha changed here\n");
    repo.git("commit", "-q", "-am", "mine");
    repo.git("switch", "-q", "main");
    repo.write("skills/beta/SKILL.md", "beta changed on main\n");
    repo.git("commit", "-q", "-am", "theirs");
    repo.git("switch", "-q", "work");
    assert.deepEqual(changedSkills(repo.root), { ok: true, value: ["alpha"] });
  } finally {
    repo.remove();
  }
});

test("a file moved from one skill to another changes both", () => {
  const repo = repository();
  try {
    renameSync(join(repo.root, "skills/alpha/SKILL.md"), join(repo.root, "skills/beta/moved.md"));
    repo.git("add", "-A");
    assert.deepEqual(changedSkills(repo.root), { ok: true, value: ["alpha", "beta"] });
  } finally {
    repo.remove();
  }
});

test("without a local main the remote one is used, and without either the caller is told to choose", () => {
  const repo = repository("work");
  try {
    const missing = changedSkills(repo.root);
    assert.equal(missing.ok, false);
    assert.match(!missing.ok ? missing.error : "", /no main branch.*--skill, --case or --all/);
    repo.git("update-ref", "refs/remotes/origin/main", "HEAD");
    repo.write("skills/gamma/SKILL.md", "gamma changed\n");
    assert.deepEqual(changedSkills(repo.root), { ok: true, value: ["gamma"] });
  } finally {
    repo.remove();
  }
});

function evalsFile(skill: string, ids: string[]): SkillEvalsFile {
  return { skill_name: skill, max_cases: ids.length, evals: ids.map((id) => ({ id, reason: "r", prompt: "p", expected_output: "", files: [], assertions: ["a"] })) };
}

const files = [evalsFile("issue-close", ["merge-fails-stops", "merge-method-squash", "gate"]), evalsFile("tdd", ["claim"])];
const names = (selected: SkillEvalsFile[]) => selected.flatMap((file) => file.evals.map((item) => `${file.skill_name}--${item.id}`));

test("case patterns pick whole names, with * and ? as in the eval runner, and add up", () => {
  const picked = selectCases(files, ["issue-close--merge-*", "tdd--clai?"]);
  assert.deepEqual(names(picked.files), ["issue-close--merge-fails-stops", "issue-close--merge-method-squash", "tdd--claim"]);
  assert.deepEqual(picked.unmatched, []);
  assert.deepEqual(names(selectCases(files, ["tdd--claim"]).files), ["tdd--claim"]);
  assert.deepEqual(names(selectCases(files, []).files), names(files));
});

test("a pattern that matches no case is reported, and a dot in it stays a dot", () => {
  assert.deepEqual(selectCases(files, ["tdd--claim", "claim", "tdd--cl.im"]).unmatched, ["claim", "tdd--cl.im"]);
});

const figures = (costUsd: number) => ({ runs: 3, score: 1, costUsd, turns: 5, durationSeconds: 30 });
const recorded = { a: { with: figures(0.2), without: figures(0.1) }, b: { with: figures(0.4) } };

test("the estimate multiplies the recorded cost of each arm by the runs", () => {
  assert.deepEqual(estimateRun(["a"], { runs: 3, arms: ["with", "without"] }, recorded), { cases: 1, runs: 3, arms: 2, sessions: 6, costUsd: 0.9, unrecorded: 0 });
});

test("a case without a record for an arm uses that arm's average and is counted", () => {
  assert.deepEqual(estimateRun(["a", "new"], { runs: 1, arms: ["with"] }, recorded), { cases: 2, runs: 1, arms: 1, sessions: 2, costUsd: 0.5, unrecorded: 1 });
  assert.deepEqual(estimateRun(["b"], { runs: 1, arms: ["with", "without"] }, recorded), { cases: 1, runs: 1, arms: 2, sessions: 2, costUsd: 0.5, unrecorded: 1 });
});

test("without any record of an arm there is no estimated cost", () => {
  assert.equal(estimateRun(["a"], { runs: 1, arms: ["with"] }, {}).costUsd, undefined);
});

test("the printed estimate names the sessions, the cost and how many cases used the average", () => {
  assert.equal(
    estimateText({ cases: 5, runs: 1, arms: 1, sessions: 5, costUsd: 1.234, unrecorded: 2 }),
    "estimate: 5 session(s) (5 case(s) x 1 run(s) x 1 arm(s)), about $1.23 by the costs in evals-baseline.json; 2 case(s) have no record there and count as the average of their arm",
  );
  assert.equal(
    estimateText({ cases: 1, runs: 3, arms: 2, sessions: 6, costUsd: 0.9, unrecorded: 0 }),
    "estimate: 6 session(s) (1 case(s) x 3 run(s) x 2 arm(s)), about $0.90 by the costs in evals-baseline.json",
  );
  assert.equal(
    estimateText({ cases: 1, runs: 1, arms: 1, sessions: 1, costUsd: undefined, unrecorded: 1 }),
    "estimate: 1 session(s) (1 case(s) x 1 run(s) x 1 arm(s)), cost unknown: evals-baseline.json has no record to go by",
  );
});
