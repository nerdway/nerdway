import { test } from "node:test";
import assert from "node:assert/strict";

import { claudeArgs, parseRunArgs, passthroughValue, runShape } from "./eval-run.ts";

test("with no arguments nothing is selected by name, and a run is one session per case with the plugin only", () => {
  assert.deepEqual(parseRunArgs([]), {
    skills: [],
    cases: [],
    all: false,
    dryRun: false,
    keepCases: false,
    help: false,
    recordBaseline: false,
    compareBaseline: false,
    results: undefined,
    passthrough: ["--runs", "1", "--ablation", "none"],
  });
});

test("--runs and --ablation override the defaults, in either form", () => {
  const parsed = parseRunArgs(["--runs", "3", "--ablation=with-without"]);
  assert.deepEqual("passthrough" in parsed && parsed.passthrough, ["--runs", "3", "--ablation=with-without"]);
});

test("--runs without a positive whole number is an error, since the estimate multiplies by it", () => {
  for (const argv of [["--runs", "0"], ["--runs", "many"], ["--runs=1.5"], ["--runs"]]) {
    assert.deepEqual(parseRunArgs(argv), { error: "--runs needs a positive whole number" }, argv.join(" "));
  }
});

test("--all selects the whole suite and is not combined with --skill", () => {
  const parsed = parseRunArgs(["--all"]);
  assert.equal("all" in parsed && parsed.all, true);
  assert.deepEqual("passthrough" in parsed && parsed.passthrough, ["--runs", "1", "--ablation", "none"]);
  assert.deepEqual(parseRunArgs(["--all", "--skill", "tdd"]), { error: "--all and --skill exclude each other" });
});

test("--case is kept for the runner's own filter and can repeat", () => {
  const parsed = parseRunArgs(["--case", "issue-close--merge-*", "--case=tdd--plan-tdd-red-first"]);
  assert.deepEqual("cases" in parsed && parsed.cases, ["issue-close--merge-*", "tdd--plan-tdd-red-first"]);
  assert.deepEqual("passthrough" in parsed && parsed.passthrough, ["--runs", "1", "--ablation", "none"]);
  assert.deepEqual(parseRunArgs(["--case"]), { error: "--case needs a case name or pattern" });
});

test("runShape reads the runs per case and the arms from the options", () => {
  assert.deepEqual(runShape(["--runs", "1", "--ablation", "none"]), { runs: 1, arms: ["with"] });
  assert.deepEqual(runShape(["--runs=3", "--ablation", "with-without"]), { runs: 3, arms: ["with", "without"] });
});

test("--skill filters the skills, repeated or comma-separated", () => {
  const parsed = parseRunArgs(["--skill", "issue-start", "--skill=issue-close,issue-workflow"]);
  assert.deepEqual("skills" in parsed && parsed.skills, ["issue-start", "issue-close", "issue-workflow"]);
});

test("the runner's own flags are not passed through, everything else is", () => {
  const parsed = parseRunArgs(["--runs", "1", "--dry-run", "--no-publish", "--keep-cases", "--max-cost-usd", "5"]);
  assert.deepEqual(parsed, {
    skills: [],
    cases: [],
    all: false,
    dryRun: true,
    keepCases: true,
    help: false,
    recordBaseline: false,
    compareBaseline: false,
    results: undefined,
    passthrough: ["--runs", "1", "--no-publish", "--max-cost-usd", "5", "--ablation", "none"],
  });
});

test("--skill without a value is an error", () => {
  assert.deepEqual(parseRunArgs(["--skill"]), { error: "--skill needs a skill name" });
});

test("granting Bash or an MCP tool is refused", () => {
  for (const argv of [
    ["--allow-tools", "Bash"],
    ["--allow-tools", "Write", "Bash(git status:*)"],
    ["--allow-tools=mcp__plugin_x__*"],
    ["--allow-tools", "mcp__linear__save_issue"],
  ]) {
    const parsed = parseRunArgs(argv);
    assert.ok("error" in parsed, argv.join(" "));
    assert.match(parsed.error, /Bash or MCP/);
  }
});

test("other tool grants are passed through", () => {
  const parsed = parseRunArgs(["--allow-tools", "Write", "Edit", "--runs", "1"]);
  assert.deepEqual("passthrough" in parsed && parsed.passthrough, ["--allow-tools", "Write", "Edit", "--runs", "1", "--ablation", "none"]);
});

test("real MCP servers, scaffold scripts and a foreign eval dir are refused", () => {
  for (const argv of [["--allow-real-servers"], ["--mocks", "off"], ["--mocks=off"], ["--scaffold"], ["--eval-dir", "x"], ["--eval-dir=x"]]) {
    assert.ok("error" in parseRunArgs(argv), argv.join(" "));
  }
  assert.ok("passthrough" in parseRunArgs(["--mocks", "record"]));
});

test("the claude command targets the plugin root with the generated eval dir and a results dir", () => {
  assert.deepEqual(claudeArgs({ root: "/repo", evalDir: "eval-cases/s1", outputDir: "/repo/results/s1", passthrough: ["--runs", "1"] }), [
    "plugin",
    "eval",
    "/repo",
    "--eval-dir",
    "eval-cases/s1",
    "--output-dir",
    "/repo/results/s1",
    "--runs",
    "1",
  ]);
});

test("an --output-dir the caller passes wins over the default results dir", () => {
  const args = claudeArgs({ root: "/repo", evalDir: "eval-cases/s1", outputDir: "/repo/results/s1", passthrough: ["--output-dir", "/elsewhere"] });
  assert.deepEqual(args, ["plugin", "eval", "/repo", "--eval-dir", "eval-cases/s1", "--output-dir", "/elsewhere"]);
});

test("--record-baseline, --compare-baseline and --results never reach claude", () => {
  const parsed = parseRunArgs(["--compare-baseline", "--runs", "3", "--results", "results/s1", "--no-publish"]);
  assert.ok("passthrough" in parsed);
  assert.equal(parsed.compareBaseline, true);
  assert.equal(parsed.results, "results/s1");
  assert.deepEqual(parsed.passthrough, ["--runs", "3", "--no-publish", "--ablation", "none"]);
  const command = claudeArgs({ root: "/repo", evalDir: "e", outputDir: "/o", passthrough: parsed.passthrough });
  assert.ok(!command.some((arg) => /baseline|--results/.test(arg)));
});

test("recording and comparing together, or --results alone, is an error", () => {
  assert.deepEqual(parseRunArgs(["--record-baseline", "--compare-baseline"]), { error: "--record-baseline and --compare-baseline exclude each other" });
  assert.deepEqual(parseRunArgs(["--results", "r"]), { error: "--results only makes sense with --record-baseline or --compare-baseline" });
  assert.deepEqual(parseRunArgs(["--compare-baseline", "--results"]), { error: "--results needs a results directory" });
});

test("passthroughValue reads an option in either form", () => {
  assert.equal(passthroughValue(["--runs", "1", "--model", "opus"], "--model"), "opus");
  assert.equal(passthroughValue(["--output-dir=/tmp/o"], "--output-dir"), "/tmp/o");
  assert.equal(passthroughValue(["--runs", "1"], "--model"), undefined);
});
