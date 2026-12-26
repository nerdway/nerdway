import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, sep } from "node:path";

import { agentSessionVariable } from "./lib/agent-session.ts";
import { GIT_TEST_ENV } from "./lib/git-test-env.ts";

const ROOT = join(import.meta.dirname, "..");

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "nerdway-run-evals-")));
after(() => rmSync(scratch, { recursive: true, force: true }));

function pathWithoutClaude(): string {
  const dirs = (process.env.PATH ?? "").split(delimiter).filter((dir) => dir !== "");
  if (process.platform === "win32") {
    return dirs.filter((dir) => !["claude", "claude.exe", "claude.cmd"].some((name) => existsSync(join(dir, name)))).join(delimiter);
  }
  const git = dirs.map((dir) => join(dir, "git")).find((path) => existsSync(path));
  assert.ok(git, "git is on PATH");
  const bin = join(scratch, "bin");
  mkdirSync(bin);
  symlinkSync(git, join(bin, "git"));
  return bin;
}

function personEnvironment(): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== "PATH")) as NodeJS.ProcessEnv;
  for (let name = agentSessionVariable(env); name !== undefined; name = agentSessionVariable(env)) delete env[name];
  return { ...env, PATH: pathWithoutClaude() };
}

const PERSON = personEnvironment();
const AGENT = { ...PERSON, CLAUDECODE: "1" };

before(() => {
  const claude = spawnSync("claude", ["--version"], { env: PERSON });
  assert.equal((claude.error as NodeJS.ErrnoException | undefined)?.code, "ENOENT", "claude must not be found, so no test can start a paid run");
});

function runIn(root: string, args: string[], env = PERSON) {
  const result = spawnSync(process.execPath, [join(root, "scripts", "run-evals.ts"), ...args], { encoding: "utf8", cwd: root, env });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

const run = (args: string[]) => runIn(ROOT, args);

const figures = (costUsd: number) => ({ runs: 3, score: 1, costUsd, turns: 5, durationSeconds: 30 });
const BASELINE = {
  schemaVersion: 1,
  pluginVersion: "0.89.0",
  claudeVersion: "2.1.318",
  model: "default",
  runsPerCase: 3,
  recordedAt: "2026-12-06",
  cases: { "alpha--one": { with: figures(0.2), without: figures(0.1) }, "beta--one": { with: figures(0.4) } },
};

let copies = 0;

function pluginCopy(): string {
  const root = join(scratch, `plugin-${(copies += 1)}`);
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  for (const path of ["scripts/run-evals.ts", "scripts/lib", "scripts/types", "vendor"]) {
    cpSync(join(ROOT, path), join(root, path), { recursive: true, filter: (source) => !source.endsWith(".test.ts") });
  }
  for (const [skill, ids] of [["alpha", ["one", "two"]], ["beta", ["one"]]] as const) {
    const evals = ids.map((id) => ({ id, reason: "r", prompt: "p", expected_output: "", files: [], assertions: ["a"] }));
    write(`skills/${skill}/SKILL.md`, `${skill}\n`);
    write(`skills/${skill}/evals/evals.json`, JSON.stringify({ skill_name: skill, max_cases: ids.length, evals }));
  }
  write("skills/plain/SKILL.md", "no evals\n");
  write(".claude-plugin/plugin.json", JSON.stringify({ version: "9.9.9" }));
  write(".gitignore", "eval-cases/\nresults/\n");
  write("evals-baseline.json", JSON.stringify(BASELINE));
  for (const args of [["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-q", "-m", "start"]]) {
    assert.equal(spawnSync("git", ["-C", root, ...args], { env: GIT_TEST_ENV }).status, 0, args.join(" "));
  }
  return root;
}

function writtenCases(root: string): string[] {
  const base = join(root, "eval-cases");
  return readdirSync(base).flatMap((stamp) => readdirSync(join(base, stamp)).flatMap((skill) => readdirSync(join(base, stamp, skill)).map((id) => `${skill}--${id}`))).sort();
}

test("--dry-run writes the cases of the chosen skill and prints the claude command without running it", () => {
  const { status, stdout } = run(["--skill", "issue-close", "--dry-run", "--runs", "1", "--no-publish"]);
  assert.equal(status, 0);
  const dir = /written to (eval-cases\/[^/\s]+)\//.exec(stdout)?.[1];
  assert.ok(dir, stdout);
  try {
    assert.deepEqual(readdirSync(join(ROOT, dir)), ["issue-close"]);
    const ids = readdirSync(join(ROOT, dir, "issue-close"));
    assert.ok(ids.length > 0 && ids.every((id) => existsSync(join(ROOT, dir, "issue-close", id, "prompt.md"))), ids.join(", "));
    const results = escapeRegExp(join(ROOT, "results") + sep);
    assert.match(stdout, new RegExp(`claude plugin eval ${escapeRegExp(ROOT)} --eval-dir ${escapeRegExp(dir)} --output-dir ${results}\\S+ --runs 1 --no-publish`));
  } finally {
    rmSync(join(ROOT, dir), { recursive: true, force: true });
  }
});

test("an unknown skill stops before anything is written", () => {
  const { status, stderr } = run(["--skill", "no-such-skill", "--dry-run"]);
  assert.equal(status, 2);
  assert.match(stderr, /no-such-skill/);
});

test("a Bash grant is refused with the usage", () => {
  const { status, stderr } = run(["--allow-tools", "Bash", "--dry-run"]);
  assert.equal(status, 2);
  assert.match(stderr, /Bash or MCP/);
  assert.match(stderr, /usage:/);
});

test("with no option and no changed skill it says so and starts nothing", () => {
  const root = pluginCopy();
  writeFileSync(join(root, "skills", "plain", "SKILL.md"), "changed, but it has no evals\n");
  const { status, stdout, stderr } = runIn(root, []);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /no skill with evals differs from main; nothing to run/);
  assert.equal(existsSync(join(root, "eval-cases")), false);
});

test("with no option only the changed skills run, one session per case with the plugin", () => {
  const root = pluginCopy();
  writeFileSync(join(root, "skills", "alpha", "SKILL.md"), "changed\n");
  const { status, stdout, stderr } = runIn(root, ["--dry-run"]);
  assert.equal(status, 0, stderr);
  assert.deepEqual(writtenCases(root), ["alpha--one", "alpha--two"]);
  assert.match(stdout, /--runs 1 --ablation none/);
  assert.match(stdout, /estimate: 2 session\(s\) \(2 case\(s\) x 1 run\(s\) x 1 arm\(s\)\), about \$0\.50 .*; 1 case\(s\) have no record/);
});

test("--all takes every skill, --case the matching cases only", () => {
  const all = pluginCopy();
  assert.equal(runIn(all, ["--all", "--dry-run"]).status, 0);
  assert.deepEqual(writtenCases(all), ["alpha--one", "alpha--two", "beta--one"]);
  const some = pluginCopy();
  const { stdout } = runIn(some, ["--case", "*--one", "--runs", "3", "--ablation", "with-without", "--dry-run"]);
  assert.deepEqual(writtenCases(some), ["alpha--one", "beta--one"]);
  assert.match(stdout, /estimate: 12 session\(s\) \(2 case\(s\) x 3 run\(s\) x 2 arm\(s\)\)/);
});

test("a --case pattern that matches nothing stops before anything is written", () => {
  const root = pluginCopy();
  const { status, stderr } = runIn(root, ["--skill", "alpha", "--case", "beta--one", "--dry-run"]);
  assert.equal(status, 2);
  assert.match(stderr, /no case matches beta--one/);
  assert.equal(existsSync(join(root, "eval-cases")), false);
});

test("in a person's terminal the estimate comes before the start", () => {
  const { status, stdout, stderr } = runIn(pluginCopy(), ["--skill", "beta"]);
  assert.equal(status, 2);
  assert.match(stdout, /estimate: 1 session\(s\).*about \$0\.40/);
  assert.match(stderr, /could not start claude/);
});

test("in an agent session it starts nothing and prints the command for a person with its cost", () => {
  const root = pluginCopy();
  const { status, stdout, stderr } = runIn(root, ["--skill", "alpha", "--case", "alpha--*", "--runs", "3"], AGENT);
  assert.equal(status, 2);
  assert.match(stdout, /estimate: 6 session\(s\).*about \$1\.50/);
  assert.match(stderr, /CLAUDECODE is set/);
  assert.match(stderr, /node scripts\/run-evals\.ts --skill alpha --case 'alpha--\*' --runs 3/);
  assert.doesNotMatch(stderr, /could not start claude/);
  assert.equal(existsSync(join(root, "eval-cases")), false);
});

test("the printed command keeps every argument literal in a shell", () => {
  const { stderr } = runIn(pluginCopy(), ["--skill", "alpha", "--model", "$(touch x) `y` it's"], AGENT);
  assert.ok(stderr.includes(`--model '$(touch x) \`y\` it'\\''s'`), stderr);
});

test("--dry-run still works in an agent session", () => {
  const root = pluginCopy();
  const { status, stdout } = runIn(root, ["--skill", "beta", "--dry-run"], AGENT);
  assert.equal(status, 0);
  assert.match(stdout, /estimate: 1 session\(s\)/);
  assert.deepEqual(writtenCases(root), ["beta--one"]);
});

test("a malformed baseline stops the run instead of giving a wrong estimate", () => {
  const root = pluginCopy();
  writeFileSync(join(root, "evals-baseline.json"), "{");
  const { status, stderr } = runIn(root, ["--all", "--dry-run"]);
  assert.equal(status, 1);
  assert.match(stderr, /evals-baseline\.json.*not valid JSON/s);
});

function resultsOf(root: string, partial: boolean, failedCase?: string): string {
  const run = { score: 0.75, turns: 4, costUsd: 0.3, judgeCostUsd: 0.05, durationSeconds: 20, error: null };
  const failed = failedCase === undefined ? [] : [{ name: failedCase, runsPerCase: 1, arms: { with: [{ ...run, error: "timed out" }] } }];
  const dir = join(root, "results", "s1");
  mkdirSync(dir, { recursive: true });
  const suite = { plugins: [{ name: "nerdway", version: "9.9.8" }] };
  writeFileSync(join(dir, "aggregate-result.json"), JSON.stringify({ schemaVersion: 1, claudeVersion: "2.2.0", partial, suite, cases: [{ name: "alpha--one", runsPerCase: 1, arms: { with: [run] } }, ...failed] }));
  return dir;
}

test("--record-baseline merges the cases and arms that ran into the committed file, also in an agent session", () => {
  const root = pluginCopy();
  const { status, stderr } = runIn(root, ["--results", resultsOf(root, false), "--record-baseline"], AGENT);
  assert.equal(status, 0, stderr);
  const written = JSON.parse(readFileSync(join(root, "evals-baseline.json"), "utf8"));
  assert.equal(written.pluginVersion, "0.89.0");
  assert.deepEqual(written.cases["beta--one"], BASELINE.cases["beta--one"]);
  assert.deepEqual(written.cases["alpha--one"].without, BASELINE.cases["alpha--one"].without);
  const { recordedAt, ...arm } = written.cases["alpha--one"].with;
  assert.match(recordedAt, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(arm, { runs: 1, score: 0.75, costUsd: 0.35, turns: 4, durationSeconds: 20, pluginVersion: "9.9.8", claudeVersion: "2.2.0", model: "default" });
});

test("a partial run leaves the committed baseline as it is", () => {
  const root = pluginCopy();
  const before = readFileSync(join(root, "evals-baseline.json"), "utf8");
  const { status, stderr } = runIn(root, ["--results", resultsOf(root, true), "--record-baseline"]);
  assert.equal(status, 1);
  assert.match(stderr, /partial/);
  assert.equal(readFileSync(join(root, "evals-baseline.json"), "utf8"), before);
});

test("--compare-baseline prints only the cases that ran, with the runs and the plugin version of both sides", () => {
  const root = pluginCopy();
  const { status, stdout } = runIn(root, ["--results", resultsOf(root, false), "--compare-baseline"], AGENT);
  assert.equal(status, 0);
  assert.match(stdout, /alpha--one \[with\]: score -0\.25 \(1 → 0\.75\).*3 run\(s\) on plugin 0\.89\.0 → 1 run\(s\) on plugin 9\.9\.8/);
  assert.doesNotMatch(stdout, /beta--one|without/);
});

test("a case that ran without a verdict is named, and its record stays", () => {
  const root = pluginCopy();
  const results = resultsOf(root, false, "beta--one");
  const note = /beta--one \[with\]: ran without a verdict/;
  const compared = runIn(root, ["--results", results, "--compare-baseline"]);
  assert.equal(compared.status, 0);
  assert.match(compared.stdout, note);
  const recorded = runIn(root, ["--results", results, "--record-baseline"]);
  assert.equal(recorded.status, 0);
  assert.match(recorded.stdout, note);
  assert.deepEqual(JSON.parse(readFileSync(join(root, "evals-baseline.json"), "utf8")).cases["beta--one"], BASELINE.cases["beta--one"]);
});
