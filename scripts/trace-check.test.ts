import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { sectionBody } from "./types/workflow-graph.ts";

// The trace check of adapters/statuses.md ("A done issue without a trace of
// work") is prose with two git commands. This test reads that block, fills
// its placeholders and runs it against throwaway histories shaped like each
// host's merge commit, squash commit and rebase, so a pattern change is
// tested against what the hosts write. No shell: the block is parsed into
// arguments and run with execFileSync.

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const statuses = readFileSync(join(repoRoot, "adapters", "statuses.md"), "utf8");

function detectionBlock(): string {
  const section = sectionBody(statuses, "A done issue without a trace of work");
  assert.ok(section, "adapters/statuses.md has no ## A done issue without a trace of work");
  const block = /```bash\n([\s\S]*?)```/.exec(section);
  assert.ok(block, "the trace check section has no bash block");
  return block[1];
}

/** Splits one command line into words: single and double quotes group, nothing expands. */
function words(line: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote: string | undefined;
  let started = false;
  for (const char of line) {
    if (quote !== undefined) {
      if (char === quote) quote = undefined;
      else current += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) out.push(current);
      current = "";
      started = false;
    } else {
      current += char;
      started = true;
    }
  }
  assert.equal(quote, undefined, `unbalanced quote in ${line}`);
  if (started) out.push(current);
  return out;
}

function commands(id: string, branch: string): string[][] {
  const lines = detectionBlock().replace(/\\\n\s*/g, " ").split("\n").filter((line) => line.trim().length > 0);
  return lines.map((line) => {
    const args = words(line).map((word) => word.replaceAll("<default>", "main").replaceAll("<ID>", id).replaceAll("<branch>", branch));
    assert.equal(args[0], "git", `the trace check runs git only: ${line}`);
    // The prose: "For #<n> IDs drop the last pattern".
    if (id.startsWith("#")) {
      const at = args.findIndex((arg, index) => args[index - 1] === "--grep" && arg === `\\(${id}\\)`);
      if (at !== -1) args.splice(at - 1, 2);
    }
    return args.slice(1);
  });
}

const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };

type Step = { message: string } | { merge: string; id: string; message: string };

/**
 * Builds a repository whose `origin/main` holds an initial commit, then the
 * steps: a commit on main (`message`), or a no-fast-forward merge of a side
 * branch holding the start commit of `id` and one change (`merge` names the branch).
 */
function history(steps: Step[]): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "nerdway-trace-")));
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { env: ENV, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "Initial commit");
  let n = 0;
  for (const step of steps) {
    if ("merge" in step) {
      git("checkout", "-q", "-b", step.merge);
      git("commit", "-q", "--allow-empty", "-m", `Start work on ${step.id}`);
      git("commit", "-q", "--allow-empty", "-m", `Change ${++n}`);
      git("checkout", "-q", "main");
      git("merge", "-q", "--no-ff", "-m", step.message, step.merge);
    } else {
      git("commit", "-q", "--allow-empty", "-m", step.message);
    }
  }
  git("update-ref", "refs/remotes/origin/main", "main");
  return dir;
}

function traced(dir: string, id: string, branch: string): boolean {
  return commands(id, branch).some((args) => execFileSync("git", ["-C", dir, ...args], { env: ENV, encoding: "utf8" }).trim().length > 0);
}

function check(steps: Step[], id: string, branch: string): boolean {
  const dir = history(steps);
  try {
    return traced(dir, id, branch);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const BRANCH = "91-make-the-base-branch-configurable";

test("the trace check block holds git commands only, with the three placeholders", () => {
  const block = detectionBlock();
  for (const placeholder of ["<default>", "<ID>", "<branch>"]) assert.ok(block.includes(placeholder), placeholder);
  assert.ok(commands("#91", BRANCH).length >= 2);
});

test("trace check: a GitHub merge commit is found", () => {
  const merge = `Merge pull request #105 from acme/${BRANCH}\n\n#91: Make the base branch configurable`;
  assert.equal(check([{ merge: BRANCH, id: "#91", message: merge }], "#91", BRANCH), true);
});

test("trace check: a GitHub squash commit is found by the PR title", () => {
  const squash = "#91: Make the base branch configurable (#105)\n\n* Start work on #91\n\n* Change 1";
  assert.equal(check([{ message: squash }], "#91", BRANCH), true);
});

test("trace check: a GitHub squash commit of a Linear issue is found", () => {
  const squash = "DEMO-12: Make the base branch configurable (#105)\n\n* Start work on DEMO-12\n\n* Change 1";
  assert.equal(check([{ message: squash }], "DEMO-12", "demo-12-make-the-base-branch"), true);
});

test("trace check: a rebase that keeps the empty start commit is found", () => {
  assert.equal(check([{ message: "Start work on #91" }, { message: "Change 1" }], "#91", BRANCH), true);
});

test("trace check: a rebase that drops the empty start commit leaves no trace", () => {
  // The reason no adapter offers `rebase` until a sandbox merge shows that the
  // host keeps the start commit (adapters/vcs/*.md, ## Merge methods).
  assert.equal(check([{ message: "Change 1" }, { message: "Change 2" }], "#91", BRANCH), false);
});

test("trace check: a GitLab merge commit and a GitLab squash commit are found", () => {
  const merge = `Merge branch '${BRANCH}' into 'main'\n\n#91: Make the base branch configurable\n\nSee merge request acme/app!105`;
  assert.equal(check([{ merge: BRANCH, id: "#91", message: merge }], "#91", BRANCH), true);
  assert.equal(check([{ message: "#91: Make the base branch configurable" }], "#91", BRANCH), true);
});

test("trace check: an Azure DevOps squash commit is found by its Merged PR subject", () => {
  assert.equal(check([{ message: "Merged PR 105: #91: Make the base branch configurable" }], "#91", BRANCH), true);
  assert.equal(check([{ message: "Merged PR 105: DEMO-12: Make the base branch configurable" }], "DEMO-12", "demo-12-x"), true);
});

test("trace check: an Azure DevOps merge commit is found", () => {
  assert.equal(check([{ merge: BRANCH, id: "#91", message: "Merged PR 105: #91: Make the base branch configurable" }], "#91", BRANCH), true);
});

test("trace check: another issue naming the ID, or a longer number, is not a trace", () => {
  const steps: Step[] = [
    { message: "#92: Fix the crash reported in #91 (#106)" },
    { message: "Start work on #910" },
    { message: "#910: Something else" },
    { message: "Merged PR 107: #92: Mention #91 in passing" },
  ];
  assert.equal(check(steps, "#91", BRANCH), false);
});
