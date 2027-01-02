import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { stringify } from "../scripts/lib/yaml.ts";
import { sectionBody, tableRows, UNSUPPORTED } from "../scripts/types/workflow-graph.ts";
import { runHook, type MergeProbe } from "./merge-method.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CWD = resolve("repo-root");
const GITHUB = { tracker: "github", vcs: "github", github: { owner: "acme", repo: "app" } };
const GITLAB = { tracker: "gitlab", vcs: "gitlab", gitlab: { group: "acme/tools", project: "app" } };
const ADO = { tracker: "ado", vcs: "ado", ado: { org: "acme", project: "Shop" } };
const HOSTS = { github: GITHUB, gitlab: GITLAB, ado: ADO };

type Config = Record<string, unknown>;

const withMethod = (config: Config, method: string): Config => ({ ...config, pr: { merge_method: method } });

function probe(config: Config | null, origin = ""): MergeProbe {
  return { platformFor: () => config, originPath: () => origin };
}

function shell(command: string, config: Config | null, origin?: string): string {
  return runHook("claude", "shell", JSON.stringify({ cwd: CWD, tool_name: "Bash", tool_input: { command } }), {}, CWD, probe(config, origin));
}

function mcp(tool: string, input: unknown, config: Config | null, origin?: string): string {
  return runHook("claude", "mcp", JSON.stringify({ cwd: CWD, tool_name: tool, tool_input: input }), {}, CWD, probe(config, origin));
}

function reason(output: string): string {
  assert.notEqual(output, "", "the merge was let through");
  const parsed = JSON.parse(output).hookSpecificOutput;
  assert.equal(parsed.permissionDecision, "deny");
  return parsed.permissionDecisionReason as string;
}

test("without pr.merge_method only a gh merge commit passes, and the message names the default", () => {
  assert.equal(shell("gh pr merge --merge", GITHUB), "");
  assert.equal(
    reason(shell("gh pr merge --squash", GITHUB)),
    "nerdway blocked gh pr merge: it merges with squash, but pr.merge_method of this project is merge (default).\n" +
      "If the user asked to close this issue, run it with --merge instead of --squash.\n" +
      "Without such a request do not merge and do not offer it. Do not merge another way " +
      "and do not change pr.merge_method yourself; the user sets it in the nerdway config.",
  );
  assert.match(reason(shell("gh pr merge --rebase", GITHUB)), /with rebase, but pr\.merge_method of this project is merge \(default\)[\s\S]*with --merge instead of --rebase/);
  assert.match(reason(shell("gh pr merge", GITHUB)), /it names no merge method, but pr\.merge_method of this project is merge \(default\)[\s\S]*run it with --merge\./);
});

test("with squash configured only a gh squash passes, and the message names squash", () => {
  const config = withMethod(GITHUB, "squash");
  assert.equal(shell("gh pr merge --squash", config), "");
  assert.match(reason(shell("gh pr merge --merge", config)), /with merge, but pr\.merge_method of this project is squash \(configured\)[\s\S]*with --squash instead of --merge/);
  assert.match(reason(shell("gh pr merge --rebase", config)), /is squash \(configured\)/);
  assert.match(reason(shell("gh pr merge", config)), /it names no merge method[\s\S]*run it with --squash\./);
});

test("one wrong method among several, or one wrong merge among several, is enough to block", () => {
  assert.match(reason(shell("gh pr merge --merge --squash", GITHUB)), /it merges with merge and squash/);
  assert.match(reason(shell("gh pr merge 1 --merge && gh pr merge 2 --squash", GITHUB)), /it merges with squash/);
});

test("glab is told to add or drop its flag", () => {
  assert.match(reason(shell("glab mr merge --yes --squash", GITLAB)), /blocked glab mr merge[\s\S]*run it without --squash\./);
  assert.match(reason(shell("glab mr merge --yes", withMethod(GITLAB, "squash"))), /it merges with merge[\s\S]*run it with --squash\./);
  assert.match(reason(shell("glab mr accept --rebase", withMethod(GITLAB, "squash"))), /run it with --squash instead of --rebase\./);
});

test("az is told the value of --squash, and that it has no rebase", () => {
  const complete = "az repos pr update --id 5 --status completed";
  assert.match(reason(shell(`${complete} --squash true`, ADO)), /blocked az repos pr update[\s\S]*run it with --squash false\./);
  assert.match(reason(shell(complete, withMethod(ADO, "squash"))), /run it with --squash true\./);
  assert.match(reason(shell(complete, withMethod(ADO, "rebase"))), /Azure DevOps has no command that merges with rebase/);
  assert.equal(shell("az repos pr update --id 5 --squash true", ADO), "");
});

test("an MCP merge is checked too, and without an argument it counts as merge", () => {
  assert.equal(mcp("mcp__github__merge_pull_request", { owner: "acme", repo: "app" }, GITHUB), "");
  assert.match(reason(mcp("mcp__github__merge_pull_request", { merge_method: "squash" }, GITHUB)), /blocked the MCP tool merge_pull_request: it merges with squash[\s\S]*call it with the merge method merge\./);
  assert.match(reason(mcp("mcp__github__merge_pull_request", {}, withMethod(GITHUB, "squash"))), /call it with the merge method squash\./);
  assert.match(reason(mcp("mcp__gitlab__merge_merge_request", { squash: true }, GITLAB)), /it merges with squash/);
  assert.equal(mcp("mcp__github__create_pull_request", { title: "squash" }, withMethod(GITHUB, "squash")), "");
});

test("an MCP update that completes a pull request is checked, in both hosts, and any other update passes", () => {
  const squash = { action: "complete", mergeStrategy: "Squash" };
  assert.match(reason(mcp("mcp__ado__repo_pull_request_write", squash, ADO)), /blocked the MCP tool repo_pull_request_write: it merges with squash/);
  assert.equal(mcp("mcp__ado__repo_pull_request_write", squash, withMethod(ADO, "squash")), "");
  assert.equal(mcp("mcp__ado__repo_pull_request_write", { action: "update", title: "Ready" }, withMethod(ADO, "squash")), "");
  const cursor = JSON.stringify({ tool_name: "repo_pull_request_write", tool_input: JSON.stringify(squash) });
  assert.equal(JSON.parse(runHook("cursor", "mcp", cursor, {}, CWD, probe(ADO))).permission, "deny");
});

test("Cursor gets its own envelope for both events", () => {
  const denied = JSON.parse(runHook("cursor", "shell", JSON.stringify({ command: "gh pr merge --squash", cwd: CWD }), {}, CWD, probe(GITHUB)));
  assert.equal(denied.permission, "deny");
  assert.equal(denied.user_message, "nerdway: gh pr merge blocked, it merges with squash but pr.merge_method is merge (default).");
  assert.match(denied.agent_message, /--merge instead of --squash/);
  const tool = { tool_name: "merge_pull_request", tool_input: JSON.stringify({ merge_method: "squash" }) };
  assert.equal(JSON.parse(runHook("cursor", "mcp", JSON.stringify(tool), {}, CWD, probe(GITHUB))).permission, "deny");
  assert.deepEqual(JSON.parse(runHook("cursor", "shell", JSON.stringify({ command: "gh pr merge --merge", cwd: CWD }), {}, CWD, probe(GITHUB))), { permission: "allow" });
});

test("without a usable platform config, and when the config cannot be read, everything passes", () => {
  assert.equal(shell("gh pr merge --squash", null), "");
  assert.equal(mcp("merge_pull_request", { merge_method: "squash" }, null), "");
  const broken: MergeProbe = { platformFor: () => { throw new Error("unreadable"); }, originPath: () => "" };
  const input = JSON.stringify({ cwd: CWD, tool_input: { command: "gh pr merge --squash" } });
  assert.equal(runHook("claude", "shell", input, {}, CWD, broken), "");
  assert.equal(runHook("claude", "shell", "not json", {}, CWD, probe(GITHUB)), "");
});

test("a merge in another repository passes, and naming the project's own one changes nothing", () => {
  assert.equal(shell("gh pr merge 5 --squash -R other/app", GITHUB), "");
  assert.equal(shell("gh pr merge https://github.com/other/app/pull/5 --squash", GITHUB), "");
  assert.equal(mcp("merge_pull_request", { owner: "other", repo: "app", merge_method: "squash" }, GITHUB), "");
  assert.equal(shell("az repos pr update --status completed --squash true --org https://dev.azure.com/other", ADO), "");
  assert.equal(shell("glab mr merge --squash", GITHUB), "", "the CLI of another host");
  assert.equal(shell("gh pr merge 5 --squash -R acme/app", { tracker: "linear", vcs: "github" }), "", "the project's repository is unknown");

  reason(shell("gh pr merge 5 --squash -R Acme/App", GITHUB));
  reason(shell("glab mr merge 5 --squash -R acme/tools/app", GITLAB));
  reason(shell("az repos pr update --status completed --squash true --org https://dev.azure.com/Acme", ADO));
  reason(shell("gh pr merge 5 --squash -R acme/app", { tracker: "linear", vcs: "github" }, "acme/app"));
  reason(shell("az repos pr update --status completed --squash true --org https://dev.azure.com/acme", { tracker: "linear", vcs: "ado" }, "acme/shop/app"));
  reason(mcp("merge_pull_request", { owner: "acme", repo: "app", merge_method: "squash" }, GITHUB));
});

test("the home directory of a cd is the HOME of the environment", () => {
  const home = resolve("/home/me");
  const dirs: string[] = [];
  const recording: MergeProbe = { platformFor: (dir) => { dirs.push(dir); return null; }, originPath: () => "" };
  runHook("claude", "shell", JSON.stringify({ cwd: CWD, tool_input: { command: "cd ~/app && gh pr merge" } }), { HOME: home }, CWD, recording);
  assert.deepEqual(dirs, [join(home, "app")]);
});

test("a command without a merge asks neither git nor the config", () => {
  const untouched: MergeProbe = {
    platformFor: () => assert.fail("the config was read"),
    originPath: () => assert.fail("git was asked"),
  };
  const input = JSON.stringify({ cwd: CWD, command: "gh pr view 5" });
  assert.equal(runHook("claude", "shell", input, {}, CWD, untouched), "");
});

test("every merge command of the adapters passes with its method configured", () => {
  const passed: string[] = [];
  for (const [vcs, config] of Object.entries(HOSTS)) {
    const adapter = readFileSync(join(repoRoot, "adapters", "vcs", `${vcs}.md`), "utf8");
    for (const [method, command] of tableRows(sectionBody(adapter, "Merge methods") ?? "")) {
      if (command === UNSUPPORTED) continue;
      assert.equal(shell(command.replace("<id>", "5"), withMethod(config, method)), "", command);
      if (method === "merge") assert.equal(shell(command.replace("<id>", "5"), config), "", `${command} without the key`);
      reason(shell(command.replace("<id>", "5"), withMethod(config, method === "merge" ? "squash" : "merge")));
      passed.push(`${vcs} ${method}`);
    }
  }
  assert.deepEqual(passed, ["github merge", "github squash", "gitlab merge", "gitlab squash", "ado merge", "ado squash"]);
});

test("the hook reads the config of the repository the merge runs in", () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "merge-method-")));
  try {
    const repo = (name: string, config?: Config): string => {
      const dir = join(root, name);
      mkdirSync(join(dir, ".nerdway"), { recursive: true });
      mkdirSync(join(dir, "sub"));
      execFileSync("git", ["init", "-q", dir]);
      execFileSync("git", ["-C", dir, "remote", "add", "origin", `git@github.com:acme/${name}.git`]);
      if (config !== undefined) writeFileSync(join(dir, ".nerdway", "config.yml"), stringify(config));
      return dir;
    };
    const app = repo("app", withMethod({ tracker: "none", vcs: "github" }, "squash"));
    repo("plain");
    const configDir = join(root, "config");
    mkdirSync(configDir);
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: root, NERDWAY_CONFIG_DIR: configDir };
    const run = (command: string, ...script: string[]) => {
      const result = spawnSync(process.execPath, [...script, "--runtime", "claude", "--event", "shell"], {
        encoding: "utf8",
        env,
        input: JSON.stringify({ cwd: join(app, "sub"), tool_input: { command } }),
      });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stderr, "");
      return result.stdout;
    };
    const direct = [join(repoRoot, "hooks", "merge-method.ts")];
    const launched = [join(repoRoot, "hooks", "launch.cjs"), "merge-method"];
    for (const script of [direct, launched]) {
      assert.match(reason(run("gh pr merge --merge", ...script)), /is squash \(configured\)/);
      assert.equal(run("gh pr merge --squash", ...script), "");
      assert.equal(run("cd ../../plain && gh pr merge --merge", ...script), "");
      reason(run("cd ~/app && gh pr merge --merge", ...script));
      reason(run("(cd ~/plain && ls); gh pr merge --merge", ...script));
      reason(run("gh pr merge --merge -R acme/app", ...script));
      assert.equal(run("gh pr merge --merge -R acme/plain", ...script), "");
    }
    writeFileSync(join(configDir, "config.yml"), stringify({ tracker: "none", vcs: "github" }));
    reason(run("cd ../../plain && gh pr merge --squash", ...direct));
    assert.equal(run('cd "$APP" && gh pr merge --squash', ...direct), "", "an unknown directory is not judged by the defaults");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the user guide entry for pr.merge_method leads to the section about the merge check", () => {
  const guide = readFileSync(join(repoRoot, "docs", "USER-GUIDE.md"), "utf8");
  const entry = guide.split("\n").find((line) => line.startsWith("- `pr.merge_method` ")) ?? "";
  assert.match(entry, /\(#no-merge-with-another-method\)/);
  assert.match(guide, /^### No merge with another method$/m);
});
