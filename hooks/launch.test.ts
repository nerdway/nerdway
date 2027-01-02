import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { renderAllow } from "../scripts/lib/hook-decision.ts";
import { renderContextOutput, renderHookOutput, type Runtime } from "../scripts/lib/install-check.ts";
import { compareVersions } from "../scripts/lib/version.ts";

type Decision = { run: string } | { print: string } | { error: string };

interface Launcher {
  TARGETS: Record<string, string>;
  compareVersions(a: string, b: string): number;
  minimumFrom(manifestText: string): string | null;
  decide(input: { nodeVersion: string; minimum: string | null; target: string; args: string[] }): Decision;
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const launcherPath = join(repoRoot, "hooks", "launch.cjs");
const launcher = createRequire(import.meta.url)(launcherPath) as Launcher;

const LINE_20 =
  "nerdway needs Node 24.0.0 or newer, found 20.20.2: its hooks are off (no session context, no update check, no issue reminder, no commit gate, no private-data check, no merge check) and its scripts will fail until Node is updated.";

const OLD = ["18.19.0", "20.20.2", "23.11.0"];
const SUPPORTED = ["24.0.0", "24.24.0"];

const CALLS: Array<{ target: string; args: string[] }> = [
  { target: "check-install", args: ["--runtime", "claude"] },
  { target: "check-install", args: ["--runtime", "cursor"] },
  { target: "migrate-platform", args: ["--runtime", "claude"] },
  { target: "migrate-platform", args: ["--runtime", "cursor"] },
  { target: "session-start", args: ["--runtime", "claude"] },
  { target: "session-start", args: ["--runtime", "cursor"] },
  { target: "require-issue", args: ["--runtime", "claude", "--event", "reminder"] },
  { target: "require-issue", args: ["--runtime", "cursor", "--event", "reminder"] },
  { target: "require-issue", args: ["--runtime", "claude", "--event", "gate"] },
  { target: "require-issue", args: ["--runtime", "cursor", "--event", "gate"] },
  { target: "private-data", args: ["--runtime", "claude", "--event", "shell"] },
  { target: "private-data", args: ["--runtime", "cursor", "--event", "shell"] },
  { target: "private-data", args: ["--runtime", "claude", "--event", "mcp"] },
  { target: "private-data", args: ["--runtime", "cursor", "--event", "mcp"] },
  { target: "merge-method", args: ["--runtime", "claude", "--event", "shell"] },
  { target: "merge-method", args: ["--runtime", "cursor", "--event", "shell"] },
  { target: "merge-method", args: ["--runtime", "claude", "--event", "mcp"] },
  { target: "merge-method", args: ["--runtime", "cursor", "--event", "mcp"] },
];

test("the launcher maps the six hook names to their files in the plugin", () => {
  assert.deepEqual(launcher.TARGETS, {
    "check-install": "scripts/check-install.ts",
    "migrate-platform": "hooks/migrate-platform.ts",
    "session-start": "hooks/session-start.ts",
    "require-issue": "hooks/require-issue.ts",
    "private-data": "hooks/private-data.ts",
    "merge-method": "hooks/merge-method.ts",
  });
});

test("with a supported Node every call runs its hook file", () => {
  for (const nodeVersion of SUPPORTED) {
    for (const { target, args } of CALLS) {
      assert.deepEqual(launcher.decide({ nodeVersion, minimum: "24.0.0", target, args }), { run: launcher.TARGETS[target] }, `${nodeVersion} ${target} ${args.join(" ")}`);
    }
  }
});

test("with an older Node only the three deny hooks answer allow and only the install check prints the line", () => {
  for (const nodeVersion of OLD) {
    for (const { target, args } of CALLS) {
      const decision = launcher.decide({ nodeVersion, minimum: "24.0.0", target, args });
      const label = `${nodeVersion} ${target} ${args.join(" ")}`;
      if ((target === "require-issue" && args.includes("gate")) || target === "private-data" || target === "merge-method") {
        assert.deepEqual(decision, { print: args.includes("cursor") ? '{"permission":"allow"}' : "" }, label);
      } else if (target === "check-install") {
        assert.ok("print" in decision && decision.print.length > 0, label);
      } else {
        assert.deepEqual(decision, { print: "" }, label);
      }
    }
  }
});

test("the line names the Node found and the Node needed, in the install check's envelope of each runtime", () => {
  const claude = launcher.decide({ nodeVersion: "20.20.2", minimum: "24.0.0", target: "check-install", args: ["--runtime", "claude"] });
  assert.ok("print" in claude);
  assert.deepEqual(JSON.parse(claude.print), {
    systemMessage: LINE_20,
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext: `nerdway install check (already shown to the user at session start):\n${LINE_20}`,
    },
  });
  const cursor = launcher.decide({ nodeVersion: "20.20.2", minimum: "24.0.0", target: "check-install", args: ["--runtime", "cursor"] });
  assert.ok("print" in cursor);
  assert.deepEqual(JSON.parse(cursor.print), { additional_context: `nerdway install check:\n${LINE_20}` });
});

test("the minimum comes from the node entry of cli-dependencies.json", () => {
  assert.equal(launcher.minimumFrom(readFileSync(join(repoRoot, "cli-dependencies.json"), "utf8")), "24.0.0");
  const moved = JSON.stringify({ clis: [{ id: "git", minVersion: "2.40.0" }, { id: "node", minVersion: "26.1.0" }] });
  assert.equal(launcher.minimumFrom(moved), "26.1.0");
  assert.deepEqual(launcher.decide({ nodeVersion: "24.24.0", minimum: "26.1.0", target: "session-start", args: [] }), { print: "" });
  assert.deepEqual(launcher.decide({ nodeVersion: "26.1.0", minimum: "26.1.0", target: "session-start", args: [] }), { run: "hooks/session-start.ts" });
});

test("a manifest without a usable node minimum lets the hook run", () => {
  for (const text of ["", "not json", "{}", '{"clis":[]}', '{"clis":[{"id":"node"}]}', '{"clis":[{"id":"node","minVersion":24}]}', "null"]) {
    assert.equal(launcher.minimumFrom(text), null, text);
  }
  assert.deepEqual(launcher.decide({ nodeVersion: "20.20.2", minimum: null, target: "require-issue", args: ["--event", "gate"] }), { run: "hooks/require-issue.ts" });
});

test("an unknown hook name is an error whatever the Node version", () => {
  for (const nodeVersion of ["20.20.2", "24.24.0"]) {
    const decision = launcher.decide({ nodeVersion, minimum: "24.0.0", target: "require-isue", args: [] });
    assert.ok("error" in decision);
    assert.match(decision.error, /require-isue/);
  }
});

test("the launcher's version comparison and answers match the TypeScript helpers", () => {
  const pairs: Array<[string, string]> = [
    ["24.0.0", "24.0.0"], ["23.11.0", "24.0.0"], ["24.0.1", "24.0.0"], ["22.18.0", "22.9.0"],
    ["24", "24.0.0"], ["24.1", "24.0.9"], ["10.24.1", "9.99.99"], ["24.0.0", "24.0.0.1"],
  ];
  for (const [a, b] of pairs) {
    assert.equal(launcher.compareVersions(a, b), compareVersions(a, b), `${a} vs ${b}`);
    assert.equal(launcher.compareVersions(b, a), compareVersions(b, a), `${b} vs ${a}`);
  }
  for (const runtime of ["claude", "cursor"] as Runtime[]) {
    const gate = launcher.decide({ nodeVersion: "20.20.2", minimum: "24.0.0", target: "require-issue", args: ["--runtime", runtime, "--event", "gate"] });
    assert.deepEqual(gate, { print: renderAllow(runtime) });
    const drift = JSON.parse(renderHookOutput([{ kind: "version-drift", installed: "1.0.0", release: "2.0.0" }], runtime, repoRoot)) as {
      hookSpecificOutput?: { additionalContext: string };
      additional_context?: string;
    };
    const header = (drift.hookSpecificOutput?.additionalContext ?? drift.additional_context ?? "").split("\n")[0];
    const line = launcher.decide({ nodeVersion: "20.20.2", minimum: "24.0.0", target: "check-install", args: ["--runtime", runtime] });
    const expected = renderContextOutput(`${header}\n${LINE_20}`, runtime, { systemMessage: LINE_20 });
    assert.deepEqual(line, { print: expected });
  }
});

test("the launcher source keeps to syntax an old Node can parse", () => {
  const source = readFileSync(launcherPath, "utf8");
  const forbidden: Array<[RegExp, string]> = [
    [/\?\./, "optional chaining"],
    [/\?\?/, "nullish coalescing"],
    [/^\s*(import|export)\s/m, "a static import or export"],
    [/\bclass\b/, "a class"],
    [/\bawait\b/, "await"],
    [/["']node:/, "a node: specifier"],
    [/#[A-Za-z_$]/, "a private field"],
  ];
  for (const [pattern, name] of forbidden) assert.equal(pattern.test(source), false, `launch.cjs uses ${name}`);
  assert.equal(source.split("import(").length - 1, 1, "launch.cjs has exactly one import() expression");
  assert.match(source, /require\.main === module/);
});

function tempDir(prefix: string): string {
  return realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
}

function cleanEnv(extra: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { NERDWAY_NO_ISSUE: _issue, NERDWAY_CONFIG_DIR: _config, NERDWAY_RELEASE_VERSION: _release, ...base } = process.env;
  return { ...base, ...extra };
}

function node(args: string[], input: string, env: NodeJS.ProcessEnv) {
  return spawnSync(process.execPath, args, { cwd: repoRoot, input, encoding: "utf8", env });
}

const PLATFORM_MD = "## Platform\n\n```yaml\ntracker: linear\nvcs: github\nlinear:\n  team: DEMO\n  project: p\n```\n";

type Case = { name: string; target: string; args: string[]; input: string; env: NodeJS.ProcessEnv };

function cases(root: string): Case[] {
  const repo = join(root, "repo");
  mkdirSync(repo);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(join(repo, "CLAUDE.md"), PLATFORM_MD);
  const home = join(root, "home");
  mkdirSync(home);
  const hookEnv = cleanEnv({ HOME: home, NERDWAY_CONFIG_DIR: join(root, "config"), NERDBRAIN_VAULT: join(root, "missing-vault") });
  return [
    { name: "commit gate, Claude Code", target: "require-issue", args: ["--runtime", "claude", "--event", "gate"], input: JSON.stringify({ cwd: repo, tool_input: { command: "git push" } }), env: hookEnv },
    { name: "commit gate, Cursor", target: "require-issue", args: ["--runtime", "cursor", "--event", "gate"], input: JSON.stringify({ cwd: repo, command: "git commit -m x" }), env: hookEnv },
    { name: "merge check", target: "merge-method", args: ["--runtime", "claude", "--event", "shell"], input: JSON.stringify({ cwd: repo, tool_input: { command: "gh pr merge --squash" } }), env: hookEnv },
    { name: "issue reminder", target: "require-issue", args: ["--runtime", "claude", "--event", "reminder"], input: JSON.stringify({ cwd: repo, prompt: "x" }), env: hookEnv },
    { name: "platform migration", target: "migrate-platform", args: ["--runtime", "cursor"], input: JSON.stringify({ cwd: repo }), env: hookEnv },
    { name: "session inject", target: "session-start", args: ["--runtime", "claude"], input: JSON.stringify({ cwd: repo }), env: hookEnv },
    {
      name: "install check",
      target: "check-install",
      args: ["--runtime", "claude"],
      input: JSON.stringify({ cwd: repo }),
      env: { ...hookEnv, NERDWAY_RELEASE_VERSION: "9.9.9", NERDWAY_SKILL_DIRS: "", NERDWAY_CACHE_DIR: join(root, "cache") },
    },
  ];
}

function assertSameAsDirect(launcherFile: string) {
  const root = tempDir("launch-");
  try {
    for (const run of cases(root)) {
      const direct = [join(repoRoot, launcher.TARGETS[run.target]), ...run.args];
      node(direct, run.input, run.env);
      const expected = node(direct, run.input, run.env);
      const actual = node([launcherFile, run.target, ...run.args], run.input, run.env);
      assert.equal(expected.status, 0, `${run.name}: ${expected.stderr}`);
      assert.notEqual(expected.stdout, "", `${run.name} prints something when run directly`);
      assert.equal(actual.status, expected.status, `${run.name}: ${actual.stderr}`);
      assert.equal(actual.stdout, expected.stdout, run.name);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("with a supported Node each hook prints through the launcher what it prints when run directly", () => {
  assertSameAsDirect(launcherPath);
});

test("the launcher runs each hook the same way when the plugin root is reached through a link", () => {
  const linkRoot = tempDir("launch-link-");
  try {
    const plugin = join(linkRoot, "plugin");
    symlinkSync(repoRoot, plugin, "junction");
    assertSameAsDirect(join(plugin, "hooks", "launch.cjs"));
  } finally {
    rmSync(linkRoot, { recursive: true, force: true });
  }
});

test("an unknown hook name exits non-zero with the name on stderr", () => {
  const result = node([launcherPath, "require-isue", "--runtime", "claude"], "{}", cleanEnv({}));
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /require-isue/);
});

test("a plugin whose manifest asks for a newer Node gets the allow answer, the one line and silence, all with exit 0", () => {
  const root = tempDir("launch-min-");
  try {
    mkdirSync(join(root, "hooks"));
    copyFileSync(launcherPath, join(root, "hooks", "launch.cjs"));
    writeFileSync(join(root, "cli-dependencies.json"), JSON.stringify({ clis: [{ id: "node", minVersion: "99.0.0" }] }));
    const file = join(root, "hooks", "launch.cjs");
    const env = cleanEnv({});
    const run = (args: string[]) => node([file, ...args], "{}", env);

    const cursorGate = run(["require-issue", "--runtime", "cursor", "--event", "gate"]);
    assert.deepEqual([cursorGate.status, cursorGate.stdout, cursorGate.stderr], [0, '{"permission":"allow"}\n', ""]);
    for (const args of [
      ["require-issue", "--runtime", "claude", "--event", "gate"],
      ["require-issue", "--runtime", "claude", "--event", "reminder"],
      ["session-start", "--runtime", "claude"],
      ["migrate-platform", "--runtime", "cursor"],
    ]) {
      const result = run(args);
      assert.deepEqual([result.status, result.stdout, result.stderr], [0, "", ""], args.join(" "));
    }
    const line = run(["check-install", "--runtime", "cursor"]);
    assert.equal(line.status, 0);
    assert.equal(line.stderr, "");
    assert.deepEqual(JSON.parse(line.stdout), {
      additional_context: `nerdway install check:\nnerdway needs Node 99.0.0 or newer, found ${process.versions.node}: its hooks are off (no session context, no update check, no issue reminder, no commit gate, no private-data check, no merge check) and its scripts will fail until Node is updated.`,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
