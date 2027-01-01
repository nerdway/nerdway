import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";

import { GIT_TEST_ENV } from "./lib/git-test-env.ts";
import { git, runBash, skillBash, withClone } from "./lib/skill-bash.ts";

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const compact = (path: string) => read(path).replace(/\s+/g, " ");

const SKILL = "skills/nerd-orchestrate/SKILL.md";
const REFERENCE = "skills/nerd-orchestrate/reference.md";
const RECIPE = "Worktree recipe (Claude Code and Cursor)";

const AIM = "skills/auto-issue-mode/SKILL.md";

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

test("auto-issue-mode compares a worktree run with the remote base, so another issue's merge stays out of the review and the diff gate", () => {
  const aim = compact(AIM);
  const range = /on the range `([^`]+\.\.\.<issue branch>)`/.exec(aim)?.[1] ?? "";
  const gateBase = /`scripts\/diff-gate\.ts ([^`]+)`/.exec(aim)?.[1] ?? "";
  const fill = (text: string) => text.replace("<base>", "main").replace("<issue branch>", "13-own");
  withClone(({ parent, project }) => {
    const commitFile = (checkout: string, name: string) => {
      writeFileSync(join(checkout, name), "export const value = 1;\n");
      git(checkout, "add", name);
      git(checkout, "commit", "-q", "-m", `Add ${name}`);
    };
    const merged = createWorktree(project, "#12").stdout;
    commitFile(merged, "other.ts");
    git(merged, "push", "-q", "origin", "HEAD:main");
    const worktree = createWorktree(project, "#13").stdout;
    git(worktree, "checkout", "-q", "-b", "13-own");
    commitFile(worktree, "own.ts");
    const changed = (revisions: string) => git(worktree, "diff", "--name-only", revisions).split("\n");
    assert.deepEqual(changed("main...13-own"), ["other.ts", "own.ts"]);
    assert.deepEqual(changed(fill(range)), ["own.ts"]);

    const plan = join(parent, "plan.md");
    writeFileSync(plan, "## Implementation plan\n\n### Affected Files\n\n| File | Change |\n|------|--------|\n| `own.ts` | new |\n");
    const gate = (base: string) =>
      execFileSync(process.execPath, [join(root, "scripts/diff-gate.ts"), base, "--plan", plan], { cwd: worktree, env: GIT_TEST_ENV, encoding: "utf8" });
    assert.match(gate("main"), /other\.ts/);
    assert.doesNotMatch(gate(fill(gateBase)), /other\.ts/);

    git(project, "pull", "-q", "--ff-only");
    git(project, "checkout", "-q", "-b", "14-ordinary");
    commitFile(project, "ordinary.ts");
    assert.deepEqual(git(project, "diff", "--name-only", fill(range).replace("13-own", "14-ordinary")).split("\n"), ["ordinary.ts"]);
  });
});
