import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";

import { git, runBash, skillBash, withClone } from "./lib/skill-bash.ts";

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const compact = (path: string) => read(path).replace(/\s+/g, " ");

const SKILL = "skills/nerd-orchestrate/SKILL.md";
const REFERENCE = "skills/nerd-orchestrate/reference.md";
const RECIPE = "Worktree recipe (Claude Code and Cursor)";

const createWorktree = (project: string, id: string) =>
  runBash(skillBash(REFERENCE, RECIPE, "git worktree add"), { "<repo>": "Proj", "<ID>": id, "<base>": "main" }, project);

test("nerd-orchestrate is model-invokable and catches PL/EN triggers", () => {
  const source = read(SKILL);
  const frontmatter = source.slice(0, source.indexOf("\n---", 4) + 4);
  assert.doesNotMatch(frontmatter, /disable-model-invocation/);
  assert.match(frontmatter, /orkiestruj/);
  assert.match(frontmatter, /orchestrate/);
  assert.match(frontmatter, /zaplanuj projekt/);
  assert.match(frontmatter, /worktrees/);
  assert.match(frontmatter, /argument-hint:/);
});

test("nerd-orchestrate invokes project-continue read-only then filters unplanned issues", () => {
  const skill = compact(SKILL);
  assert.match(skill, /nerdway:project-continue/);
  assert.match(skill, /do not record a checkpoint unless/);
  assert.match(skill, /unplanned issue/);
  assert.match(skill, /first line is exactly/);
  assert.match(skill, /## Implementation plan/);
  assert.match(skill, /`in-review` is open and never unplanned/);
  assert.match(skill, /scripts\/lib\/implementation-plan\.ts/);
});

test("nerd-orchestrate always asks batch versus just-in-time, then asks before AIM", () => {
  const skill = compact(SKILL);
  assert.match(skill, /Planning-mode menu/);
  assert.match(skill, /Always ask/);
  assert.match(skill, /Batch/);
  assert.match(skill, /Just-in-time/);
  assert.match(skill, /Ask before AIM/);
  assert.match(skill, /After every posted plan/);
  assert.match(skill, /Run auto-issue-mode/);
  assert.match(skill, /Skip AIM/);
  assert.match(skill, /planning-mode answer as AIM consent/);
});

test("nerd-orchestrate planning is issue-workflow Planning only", () => {
  const skill = compact(SKILL);
  assert.match(skill, /Planning phase only/);
  assert.match(skill, /nerdway:issue-workflow/);
  assert.match(skill, /write phase `todo`/);
  assert.match(skill, /Do not Start/);
  assert.match(skill, /Stop \*\*before\*\* `post-plan\.after-plan`/);
});

test("nerd-orchestrate AIM dispatch caps worktrees on Claude Code and Cursor and not on Grok Bot", () => {
  const skill = compact(SKILL);
  const reference = compact(REFERENCE);
  assert.match(skill, /the host on the start-up output's `host:` line/);
  assert.match(skill, /scripts\/lib\/orchestrate-dispatch\.ts/);
  assert.match(skill, /at most \*\*two\*\* worktrees/);
  assert.match(skill, /grok-bot/);
  assert.match(skill, /Do \*\*not\*\* add local worktrees as the parallel path/);
  assert.match(skill, /CloudAgent/);
  assert.match(skill, /entry B/);
  assert.match(skill, /disable-model-invocation/);
  assert.match(reference, /git worktree add/);
  assert.match(reference, /ORCHESTRATE_PARALLEL_CAP/);
  assert.match(reference, /Do not `git worktree add` here/);
});

test("the worktree recipe gives two issues a checkout each at the remote base tip, beside a project that stands on its base branch", () => {
  withClone(({ parent, project, advanceRemote }) => {
    const tip = advanceRemote();
    assert.notEqual(git(project, "rev-parse", "HEAD"), tip);
    const created = ["#12", "group/project#13"].map((id) => createWorktree(project, id));
    for (const { status, stdout, stderr } of created) {
      assert.equal(status, 0, stderr);
      assert.equal(git(stdout, "rev-parse", "HEAD"), tip);
      assert.equal(git(stdout, "branch", "--show-current"), "");
      assert.equal(git(stdout, "status", "--porcelain"), "");
    }
    assert.deepEqual(readdirSync(parent).sort(), ["proj", "proj-12", "proj-group-project-13"]);
    assert.deepEqual(created.map(({ stdout }) => basename(stdout)), ["proj-12", "proj-group-project-13"]);
    assert.equal(git(project, "status", "--porcelain"), "");
    assert.equal(git(project, "branch", "--show-current"), "main");
  });
});

test("the worktree recipe removes a clean worktree and keeps one with uncommitted work", () => {
  withClone(({ project }) => {
    const remove = (worktree: string) =>
      runBash(skillBash(REFERENCE, RECIPE, "git worktree remove"), { "<worktree>": worktree }, project);
    const [clean, dirty] = ["#12", "#13"].map((id) => createWorktree(project, id).stdout);
    writeFileSync(join(dirty, "unsaved.txt"), "work\n");
    assert.equal(remove(clean).status, 0);
    assert.equal(existsSync(clean), false);
    const kept = remove(dirty);
    assert.notEqual(kept.status, 0);
    assert.notEqual(kept.stderr, "");
    assert.equal(readFileSync(join(dirty, "unsaved.txt"), "utf8"), "work\n");
  });
});

test("a worktree that cannot be created fails with git's error and leaves nothing behind", () => {
  withClone(({ parent, project }) => {
    git(project, "remote", "set-url", "origin", join(parent, "no-such-remote.git"));
    const failed = createWorktree(project, "#12");
    assert.notEqual(failed.status, 0);
    assert.equal(failed.stdout, "");
    assert.notEqual(failed.stderr, "");
    assert.deepEqual(readdirSync(parent), ["proj"]);
  });
});

test("the worktree recipe tells the user in one line why the remaining issues run one at a time", () => {
  const reference = compact(REFERENCE);
  assert.match(reference, /`No worktree for <ID>: <git error>\. Running the remaining issues one at a time\.`/);
  assert.match(reference, /An issue already running in a worktree finishes first/);
  assert.match(reference, /`git pull --ff-only` in the original checkout/);
});
