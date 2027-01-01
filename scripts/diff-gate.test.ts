import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { exitCode, formatFindings, inPlan, parseGitDiff, readPlan, runGate, type ChangedFile } from "./lib/diff-gate.ts";
import { GIT_TEST_ENV } from "./lib/git-test-env.ts";

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, "diff-gate.ts");

const PLAN = `## Implementation plan

### Affected Files

| File | Change |
|------|--------|
| [\`src/retry.ts\`](https://example.test/blob/main/src/retry.ts), \`retry.test.ts\` | retry loop and its test |
| \`docs/*.md\` | docs |
| \`fixtures/\` (new files) | fixtures |

### Acceptance Criteria

- [ ] Retries three times — check: \`node --test src/retry.test.ts\`
- [ ] Docs build - check: \`npm run docs && npm run lint\`
- [ ] Looks right — check: read the page by hand

### Risks
`;

const file = (path: string, added: string[] = [], status = "M"): ChangedFile => ({ path, status, added });

test("readPlan reads every Affected Files path, bare names beside a path, and each check command", () => {
  const plan = readPlan(PLAN);
  assert.deepEqual(plan.affected, ["src/retry.ts", "src/retry.test.ts", "retry.test.ts", "docs/*.md", "fixtures/"]);
  assert.deepEqual(plan.checks, [
    { criterion: "Retries three times", commands: ["node --test src/retry.test.ts"] },
    { criterion: "Docs build", commands: ["npm run docs", "npm run lint"] },
    { criterion: "Looks right", commands: [] },
  ]);
});

test("inPlan matches exact paths, globs within one directory and directory prefixes", () => {
  const { affected } = readPlan(PLAN);
  assert.ok(inPlan("src/retry.ts", affected));
  assert.ok(inPlan("docs/USAGE.md", affected));
  assert.ok(!inPlan("docs/deep/USAGE.md", affected));
  assert.ok(inPlan("fixtures/a/b.json", affected));
  assert.ok(!inPlan("src/config.ts", affected));
});

test("a file outside the plan is a finding; --approve marks it approved; only enforce mode exits 1", () => {
  const plan = readPlan(PLAN);
  const files = [file("src/retry.ts", ["return 1;"]), file("src/retry.test.ts"), file("src/config.ts", ["export const x = 1;"])];
  const findings = runGate({ plan, files, record: "node --test src/retry.test.ts pass\nnpm run docs pass\nnpm run lint pass", approved: [] });
  const outside = findings.filter((finding) => finding.rule === "out-of-plan");
  assert.deepEqual(outside.map((finding) => finding.subject), ["src/config.ts"]);
  assert.match(outside[0].clear, /--approve/);
  assert.equal(exitCode(findings, false), 0);
  assert.equal(exitCode(findings, true), 1);
  const approved = runGate({ plan, files, record: undefined, approved: ["src/config.ts"] });
  assert.equal(approved.find((finding) => finding.rule === "out-of-plan")?.approved, true);
  assert.equal(exitCode(approved, true), 0);
});

test("risky logic in a diff with no test file is a finding per file, naming the kinds", () => {
  const plan = readPlan(PLAN);
  const risky = [file("src/retry.ts", ["  for (let i = 0; i < 3; i += 1) {", "    if (ok) return;"]), file("src/price.py", ["total = amount * rate"]), file("docs/a.md", ["if you want"])];
  const findings = runGate({ plan, files: risky, record: undefined, approved: [] }).filter((finding) => finding.rule === "risky-without-test");
  assert.deepEqual(findings.map((finding) => finding.subject), ["src/retry.ts", "src/price.py"]);
  assert.match(findings[0].detail, /adds branch, loop logic/);
  assert.match(findings[1].detail, /money or security/);
  const withTest = runGate({ plan, files: [...risky, file("src/retry.test.ts", [], "A")], record: undefined, approved: [] });
  assert.equal(withTest.filter((finding) => finding.rule === "risky-without-test").length, 0);
});

test("a check counts as run only when the record shows it with a result that is not 'pending' or 'not run'", () => {
  const plan = readPlan(PLAN);
  const record = "| Retries | `node --test src/retry.test.ts` | pass | 3 tests |\n| Docs | `npm run docs` | pending | needs a login |\n";
  const findings = runGate({ plan, files: [], record, approved: [] });
  assert.deepEqual(
    findings.map((finding) => [finding.rule, finding.subject, finding.detail]),
    [
      ["check-not-run", "npm run docs", "the session record marks it as not run"],
      ["check-not-run", "npm run lint", "not found in the session record"],
      ["check-manual", "Looks right", "the check names no command"],
    ],
  );
  assert.equal(runGate({ plan, files: [], record: undefined, approved: [] }).filter((finding) => finding.detail.startsWith("no session record")).length, 3);
});

const checkFindings = (command: string, record: string) =>
  runGate({ plan: readPlan(`### Acceptance Criteria\n\n- [ ] Works — check: \`${command}\`\n`), files: [], record, approved: [] }).map((finding) => [finding.rule, finding.subject, finding.detail]);

test("a check with a pipe is found in a table row that escapes the pipe", () => {
  assert.deepEqual(checkFindings("cat a.txt | grep foo", "| Works | `cat a.txt \\| grep foo` | pass | 1 line |\n"), []);
});

test("a check with an escaped pipe and the result 'pending' is still not run", () => {
  assert.deepEqual(checkFindings("cat a.txt | grep foo", "| Works | `cat a.txt \\| grep foo` | pending | needs a login |\n"), [
    ["check-not-run", "cat a.txt | grep foo", "the session record marks it as not run"],
  ]);
});

test("a check that itself holds an escaped pipe is found in a table row that copies it unchanged", () => {
  assert.deepEqual(checkFindings('grep "a\\|b" a.txt', '| Works | `grep "a\\|b" a.txt` | pass | 1 line |\n'), []);
});

test("an escaped pipe outside a table row is not read as a pipe", () => {
  assert.deepEqual(checkFindings("cat a.txt | grep foo", "`cat a.txt \\| grep foo` pass\n"), [
    ["check-not-run", "cat a.txt | grep foo", "not found in the session record"],
  ]);
});

test("the report names the file, the rule and how to clear it, and ends with the counts", () => {
  const plan = readPlan(PLAN);
  const text = formatFindings(runGate({ plan, files: [file("src/config.ts")], record: "node --test src/retry.test.ts ok\nnpm run docs ok\nnpm run lint ok", approved: [] }), false);
  assert.match(text, /^warn out-of-plan: src\/config\.ts: changed \(M\) but not in the plan's Affected Files; to clear: /);
  assert.match(text, /\ndiff-gate \(warn mode\): 1 out-of-plan, 0 risky without test, 0 check not run, 1 manual check$/);
});

test("parseGitDiff joins name-status and the added lines of -U0", () => {
  const files = parseGitDiff("M\tsrc/a.ts\nA\tsrc/b.ts\nR100\told.ts\tsrc/c.ts\n", "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new line\n");
  assert.deepEqual(files, [file("src/a.ts", ["new line"]), file("src/b.ts", [], "A"), file("src/c.ts", [], "R100")]);
});

// False-positive set: merged PRs of this repository, with the plan comment of the
// issue, the PR description as the session record, and the changed files (added
// lines kept for non-test code files only). Counts are the gate's output today.
const EXPECTED: Record<string, { "out-of-plan": number; "risky-without-test": number; "check-not-run": number; "check-manual": number }> = {
  "pr-30.json": { "out-of-plan": 0, "risky-without-test": 0, "check-not-run": 0, "check-manual": 3 },
  "pr-32.json": { "out-of-plan": 1, "risky-without-test": 0, "check-not-run": 1, "check-manual": 0 },
  "pr-34.json": { "out-of-plan": 0, "risky-without-test": 0, "check-not-run": 0, "check-manual": 0 },
  "pr-37.json": { "out-of-plan": 0, "risky-without-test": 0, "check-not-run": 3, "check-manual": 0 },
};

test("the recorded false-positive set gives the documented warning counts", () => {
  const dir = join(here, "fixtures", "diff-gate");
  assert.deepEqual(readdirSync(dir).sort(), Object.keys(EXPECTED).sort());
  for (const name of Object.keys(EXPECTED)) {
    const fixture = JSON.parse(readFileSync(join(dir, name), "utf8"));
    const findings = runGate({ plan: readPlan(fixture.plan), files: fixture.files, record: fixture.record, approved: [] });
    const counts = { "out-of-plan": 0, "risky-without-test": 0, "check-not-run": 0, "check-manual": 0 };
    for (const finding of findings) counts[finding.rule] += 1;
    assert.deepEqual(counts, EXPECTED[name], name);
  }
});

test("the CLI runs on a git range and stays at exit 0 in warn mode", () => {
  const repo = mkdtempSync(join(tmpdir(), "diff-gate-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, env: GIT_TEST_ENV, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  writeFileSync(join(repo, "README.md"), "x\n");
  git("add", ".");
  git("commit", "-qm", "init");
  git("checkout", "-qb", "feature");
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, "src", "retry.ts"), "for (const a of b) { if (a) run(a); }\n");
  writeFileSync(join(repo, "src", "config.ts"), "export const x = 1;\n");
  git("add", ".");
  git("commit", "-qm", "work");
  writeFileSync(join(repo, "plan.md"), PLAN);
  const warn = spawnSync(process.execPath, [cli, "main", "--plan", "plan.md"], { cwd: repo, encoding: "utf8" });
  assert.equal(warn.status, 0, warn.stderr);
  assert.match(warn.stdout, /warn out-of-plan: src\/config\.ts/);
  assert.match(warn.stdout, /warn risky-without-test: src\/retry\.ts/);
  const enforce = spawnSync(process.execPath, [cli, "main", "--plan", "plan.md", "--enforce"], { cwd: repo, encoding: "utf8" });
  assert.equal(enforce.status, 1);
  const approved = spawnSync(process.execPath, [cli, "main", "--plan", "plan.md", "--enforce", "--approve", "src/config.ts"], { cwd: repo, encoding: "utf8" });
  assert.equal(approved.status, 0);
  const stdin = spawnSync(process.execPath, [cli, "main"], { cwd: repo, encoding: "utf8", input: PLAN });
  assert.equal(stdin.status, 0);
  assert.equal(spawnSync(process.execPath, [cli], { cwd: repo, encoding: "utf8" }).status, 2);
});
