import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { git, runBash, skillBash, withClone } from "./lib/skill-bash.ts";

const ISSUE_CLOSE = "skills/issue-close/SKILL.md";
const compact = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8").replace(/\s+/g, " ");

const switchToBase = (checkout: string) =>
  runBash(skillBash(ISSUE_CLOSE, "Step 4 — Switch to the base branch and sync", "git pull"), { "<base>": "main" }, checkout);

test("issue-close in a linked worktree ends detached at the remote base tip while the project holds the base branch", () => {
  withClone(({ parent, project, advanceRemote }) => {
    const worktree = join(parent, "proj-7");
    git(project, "worktree", "add", "-q", "-b", "7-the-issue", worktree, "origin/main");
    const before = git(project, "rev-parse", "HEAD");
    const merged = advanceRemote("#7: The issue");
    const switched = switchToBase(worktree);
    assert.equal(switched.status, 0, switched.stderr);
    assert.equal(git(worktree, "rev-parse", "HEAD"), merged);
    assert.equal(git(worktree, "branch", "--show-current"), "");
    assert.equal(git(project, "branch", "--show-current"), "main");
    assert.equal(git(project, "rev-parse", "HEAD"), before);
  });
});

test("issue-close in an ordinary checkout ends on the updated base branch", () => {
  withClone(({ project, advanceRemote }) => {
    git(project, "checkout", "-q", "-b", "7-the-issue");
    const merged = advanceRemote("#7: The issue");
    const switched = switchToBase(project);
    assert.equal(switched.status, 0, switched.stderr);
    assert.equal(git(project, "branch", "--show-current"), "main");
    assert.equal(git(project, "rev-parse", "HEAD"), merged);
  });
});

const mergeCommit = (id: string, checkout: string) =>
  runBash(skillBash("skills/auto-issue-mode/SKILL.md", "Stages", "git log -1"), { "<ID>": id }, checkout).stdout;

test("auto-issue-mode reads its own merge commit when another issue merged on top", () => {
  withClone(({ parent, project, advanceRemote }) => {
    const worktree = join(parent, "proj-7");
    git(project, "worktree", "add", "-q", "-b", "7-the-issue", worktree, "origin/main");
    const own = advanceRemote("Merge pull request #20 from acme/7-the-issue\n\n#7: The issue");
    const other = advanceRemote("#17: Another issue (#21)");
    assert.equal(switchToBase(worktree).status, 0);
    assert.equal(git(worktree, "rev-parse", "HEAD"), other);
    assert.equal(git(worktree, "rev-parse", mergeCommit("#7", worktree)), own);
    assert.equal(git(worktree, "rev-parse", mergeCommit("#17", worktree)), other);
    assert.equal(mergeCommit("#8", worktree), "");
  });
});
