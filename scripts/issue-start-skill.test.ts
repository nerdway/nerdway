import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { classifyPrBody } from "./lib/pr-body.ts";
import { git, runBash, skillBash, withClone } from "./lib/skill-bash.ts";
import { sectionBody } from "./types/workflow-graph.ts";

const ROOT = join(import.meta.dirname, "..");
const VCS_DIR = join(ROOT, "adapters", "vcs");
const PLACEHOLDERS: Record<string, string> = {
  "<ID>": "DEMO-7",
  "<n>": "7",
  "<issue URL>": "https://linear.app/team/issue/DEMO-7",
  "<one-paragraph summary>": "Adds the thing for the people who need it.",
};

function read(path: string): string {
  return readFileSync(path, "utf8").replace(/\r\n/g, "\n");
}

function startTemplates(adapter: string): string[] {
  const section = sectionBody(read(join(VCS_DIR, adapter)), "Magic words") ?? "";
  return [...section.matchAll(/^```\n(.*?)\n```$/gms)].map((match) => match[1]);
}

test("step 3 of issue-start adds the issue URL only where the adapter's Magic words section shows it", () => {
  const step = sectionBody(read(join(ROOT, "skills", "issue-start", "SKILL.md")), "Step 3 — Open the draft PR/MR");
  assert.ok(step !== undefined);
  const text = step.replace(/\s+/g, " ");
  assert.doesNotMatch(text, /without a tracker integration/);
  assert.match(text, /body exactly as `vcs --section "Magic words"` prescribes/);
  assert.match(text, /`<url>` [^.]*only when that section shows a URL line, in the position it shows/);
});

for (const adapter of readdirSync(VCS_DIR).filter((name) => name.endsWith(".md"))) {
  test(`every start description ${adapter} prescribes is recognised as the start draft`, () => {
    const templates = startTemplates(adapter);
    assert.notEqual(templates.length, 0);
    for (const template of templates) {
      const body = template.replace(/<[^>\n]+>/g, (placeholder) => PLACEHOLDERS[placeholder] ?? placeholder);
      assert.doesNotMatch(body, /<[^>\n]+>/);
      assert.equal(classifyPrBody(body), "draft", body);
    }
  });
}

const PRECONDITIONS = "Preconditions — check all, stop on the first that fails";

const acceptCheckout = (checkout: string) =>
  runBash(skillBash("skills/issue-start/SKILL.md", PRECONDITIONS, "--is-ancestor"), { "<base>": "main" }, checkout);

function detachedWorktree(parent: string, project: string): string {
  const worktree = join(parent, "proj-7");
  git(project, "worktree", "add", "-q", "--detach", worktree, "origin/main");
  return worktree;
}

test("issue-start reads the current branch first and runs the worktree check only on no branch", () => {
  const section = sectionBody(read(join(ROOT, "skills", "issue-start", "SKILL.md")), PRECONDITIONS) ?? "";
  const current = section.indexOf("git branch --show-current\n");
  assert.notEqual(current, -1);
  assert.ok(current < section.indexOf("--is-ancestor"));
  assert.match(section.replace(/\s+/g, " "), /Another branch → stop and report "on `<current>`, expected the base branch `<base>`"/);
});

test("issue-start accepts a clean detached worktree behind the remote base and moves it to the tip", () => {
  withClone(({ parent, project, advanceRemote }) => {
    const worktree = detachedWorktree(parent, project);
    const tip = advanceRemote();
    const accepted = acceptCheckout(worktree);
    assert.equal(accepted.status, 0, accepted.stderr);
    assert.equal(git(worktree, "rev-parse", "HEAD"), tip);
    assert.equal(git(worktree, "branch", "--show-current"), "");
    assert.equal(git(worktree, "status", "--porcelain"), "");
  });
});

const REFUSED: Record<string, (parent: string, project: string) => string> = {
  "a worktree on another issue's branch": (parent, project) => {
    const worktree = detachedWorktree(parent, project);
    git(worktree, "checkout", "-q", "-b", "8-another-issue");
    return worktree;
  },
  "a worktree with uncommitted changes": (parent, project) => {
    const worktree = detachedWorktree(parent, project);
    writeFileSync(join(worktree, "unsaved.txt"), "work\n");
    return worktree;
  },
  "a worktree at a commit outside the base": (parent, project) => {
    const worktree = detachedWorktree(parent, project);
    git(worktree, "commit", "-q", "--allow-empty", "-m", "Unpublished work");
    return worktree;
  },
  "a detached ordinary checkout": (_parent, project) => {
    git(project, "checkout", "-q", "--detach", "origin/main");
    return project;
  },
};

for (const [name, prepare] of Object.entries(REFUSED)) {
  test(`issue-start refuses ${name} and leaves it where it was`, () => {
    withClone(({ parent, project, advanceRemote }) => {
      const checkout = prepare(parent, project);
      advanceRemote();
      const state = () => [git(checkout, "rev-parse", "HEAD"), git(checkout, "branch", "--show-current"), git(checkout, "status", "--porcelain")];
      const before = state();
      assert.notEqual(acceptCheckout(checkout).status, 0);
      assert.deepEqual(state(), before);
    });
  });
}
