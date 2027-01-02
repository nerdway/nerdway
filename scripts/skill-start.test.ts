import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { stringify } from "./lib/yaml.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(root, "scripts", "skill-start.ts");
const WIKI = resolve("/");

const GITHUB = { tracker: "github", vcs: "github", github: { owner: "acme", repo: "widgets", project: "1" }, pr: { base_branch: "develop" } };
const LABELS = { strategy: "label", map: { backlog: "open", todo: "status::todo", "in-progress": "status::in-progress", "in-review": "status::in-review", done: "closed" } };
const ISSUE_REPO = "; for an issue in another repository add `--issue-repo <owner>/<repo>` to its operations";

interface Setup {
  config?: Record<string, unknown>;
  defaults?: Record<string, unknown>;
  extensions?: Record<string, string>;
  env?: Record<string, string>;
}

function project({ config, defaults, extensions = {}, env = {} }: Setup) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "skill-start-")));
  const repo = join(base, "repo");
  const configDir = join(base, "config");
  mkdirSync(join(repo, ".nerdway"), { recursive: true });
  mkdirSync(join(repo, "sub"));
  mkdirSync(configDir);
  spawnSync("git", ["init", "-q", repo]);
  if (config !== undefined) writeFileSync(join(repo, ".nerdway", "config.yml"), stringify(config));
  if (defaults !== undefined) writeFileSync(join(configDir, "config.yml"), stringify(defaults));
  for (const [file, text] of Object.entries(extensions)) {
    const path = join(configDir, "extensions", file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  const environment: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: base, NERDWAY_CONFIG_DIR: configDir, NERDWAY_MACHINE: "workstation", ...env };
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", cwd: join(repo, "sub"), env: environment });
  const lines = (...args: string[]): string[] => {
    const result = run("tdd", ...args);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.endsWith("\n"));
    return result.stdout.slice(0, -1).split("\n");
  };
  return { base, repo, configDir, run, lines };
}

const adapter = (axis: string, name: string) => join(root, "adapters", axis, `${name}.md`);
const extension = (when: string, body: string) => `---\nwhen: ${when}\n---\n\n${body}\n`;

test("without extensions it prints exactly the five facts, the platform as one JSON object", () => {
  const { base, lines } = project({ config: GITHUB, env: { NERDWAY_WIKI: WIKI } });
  const [platform, ...rest] = lines("--ask-tool", "AskUserQuestion");
  assert.deepEqual(JSON.parse(platform.replace(/^platform: /, "")), {
    tracker: "github",
    vcs: "github",
    github: GITHUB.github,
    statuses: LABELS,
    adapters: { tracker: adapter("trackers", "github"), vcs: adapter("vcs", "github"), vault: adapter("vault", "file") },
  });
  assert.deepEqual(rest, [`roles: single, tracker github${ISSUE_REPO}`, "merge: merge (default)", "host: claude-code", `vault: file, ${WIKI}, live`]);
  assert.ok(base.length > 0);
});

test("the statuses of the config replace the adapter's default", () => {
  const statuses = { strategy: "comment", map: { backlog: "b", todo: "t", "in-progress": "p", "in-review": "r", done: "d" } };
  const [platform] = project({ config: { ...GITHUB, statuses } }).lines();
  assert.deepEqual(JSON.parse(platform.replace(/^platform: /, "")).statuses, statuses);
});

test("in dual tracker mode both trackers are named and both identifier blocks are passed on", () => {
  const [platform, roles] = project({ config: { ...GITHUB, tracker: "linear", agent_tracker: "github", linear: { team: "DEMO" }, jira: { site: "unused" } } }).lines();
  const value = JSON.parse(platform.replace(/^platform: /, ""));
  assert.equal(value.agent_tracker, "github");
  assert.deepEqual(Object.keys(value).sort(), ["adapters", "agent_tracker", "github", "linear", "statuses", "tracker", "vcs"]);
  assert.equal(roles, `roles: dual, human tracker linear, agent tracker github (add \`--role agent\`)${ISSUE_REPO}`);
});

test("a project without a tracker has no tracker adapter and no statuses", () => {
  const [platform, roles] = project({ config: { tracker: "none", vcs: "github" } }).lines();
  const value = JSON.parse(platform.replace(/^platform: /, ""));
  assert.equal(value.adapters.tracker, null);
  assert.equal(value.statuses, undefined);
  assert.equal(roles, "roles: no tracker");
});

test("every unusable config state is named with its errors and the next step, and the other facts still follow", () => {
  const absent = project({}).lines();
  assert.deepEqual(absent.slice(0, 3), ["platform: not configured, run `/determine-platform`", "roles: unknown", "merge: unknown"]);
  assert.match(absent[3], /^host: /);
  assert.match(absent[4], /^vault: /);

  const invalid = project({ config: { tracker: "nope", vcs: "github" } }).lines();
  assert.equal(invalid[0], "platform: invalid, run `/determine-platform` to fix it");
  assert.match(invalid[1], /^ {2}- tracker nope is not one of/);
  assert.deepEqual(invalid.slice(2, 4), ["roles: unknown", "merge: unknown"]);

  const leftover = project({});
  writeFileSync(join(leftover.repo, "CLAUDE.md"), "## Platform\n\n```yaml\ntracker: nope\nvcs: github\n```\n");
  const undecided = leftover.lines();
  assert.match(undecided[0], /^platform: needs a decision, ask the user .* --resolve keep-user\|take-repo\|merge/);
  assert.match(undecided[1], /^ {2}- /);
});

test("the merge line names the method of pr.merge_method and says whether it is configured", () => {
  const mergeOf = (setup: Setup) => project(setup).lines().find((line) => line.startsWith("merge: "));
  assert.equal(mergeOf({ config: GITHUB }), "merge: merge (default)");
  assert.equal(mergeOf({ config: { ...GITHUB, pr: { merge_method: "squash" } } }), "merge: squash (configured)");
  assert.equal(mergeOf({ config: { ...GITHUB, pr: { merge_method: "merge" } } }), "merge: merge (configured)");
  assert.equal(mergeOf({ config: { tracker: "github", vcs: "github", github: GITHUB.github }, defaults: { pr: { merge_method: "squash" } } }), "merge: squash (configured)");
});

test("the ask tool names the host, else the environment does, else Claude Code is assumed", () => {
  const { lines } = project({});
  const hostOf = (output: string[]) => output.find((line) => line.startsWith("host: "));
  assert.equal(hostOf(lines()), "host: claude-code (assumed)");
  assert.equal(hostOf(lines("--ask-tool", "AskUserQuestion")), "host: claude-code");
  assert.equal(hostOf(lines("--ask-tool", "clarify")), "host: hermes");
  assert.equal(hostOf(lines("--ask-tool", "SendToUser")), "host: grok-bot");
  assert.equal(hostOf(lines("--ask-tool", "AskQuestion")), "host: cursor");
  assert.equal(hostOf(project({ env: { CLAUDECODE: "1" } }).lines()), "host: claude-code");
  assert.equal(hostOf(project({ env: { NERDWAY_HOST: "cursor" } }).lines("--ask-tool", "clarify")), "host: cursor");
});

test("every vault state has its own line", () => {
  const vaultOf = (setup: Setup) => project(setup).lines().find((line) => line.startsWith("vault: "));
  assert.equal(vaultOf({}), "vault: none, wiki off");
  assert.equal(vaultOf({ env: { NERDWAY_WIKI: WIKI, NERDWAY_MACHINE: "remote" } }), `vault: file, ${WIKI}, copy`);
  assert.equal(vaultOf({ env: { NERDWAY_WIKI: WIKI, NERDWAY_MACHINE: "remote", NERDWAY_WIKI_CONNECTOR: "notes" } }), `vault: file, ${WIKI}, copy, writes through connector "notes" when it is connected`);
  assert.equal(vaultOf({ env: { NERDWAY_WIKI: "/no/such/dir", NERDWAY_WIKI_CONNECTOR: "notes" } }), 'vault: mcp if connector "notes" is connected, else none');
  assert.equal(vaultOf({ env: { NERDWAY_WIKI: "/no/such/dir" } }), `vault: no directory, probe for a connector as \`## Tier\` of ${adapter("vault", "mcp")} says`);
  assert.match(vaultOf({ defaults: { wiki: { enabled: "perhaps" } } }) ?? "", /^vault: none, invalid wiki config$/);
});

test("a chat host named by the ask tool makes the wiki directory a copy", () => {
  const { lines } = project({ env: { NERDWAY_WIKI: WIKI, NERDWAY_MACHINE: "" } });
  const vaultOf = (output: string[]) => output.find((line) => line.startsWith("vault: "));
  assert.equal(vaultOf(lines("--ask-tool", "SendToUser")), `vault: file, ${WIKI}, copy`);
  assert.equal(vaultOf(lines("--ask-tool", "AskUserQuestion")), `vault: file, ${WIKI}, live`);
});

test("the extensions of both slots follow the facts, and one that is switched off is left out", () => {
  const extensions = {
    "house/tdd/before/a.md": extension("always", "Read the house rules."),
    "house/tdd/after/b.md": extension("always", "Post a summary."),
    "house/debug/before/c.md": extension("always", "Not for this skill."),
    "off/tdd/before/d.md": extension("always", "Switched off."),
  };
  const { run, lines } = project({ config: { ...GITHUB, skill_extensions: { off: false } }, extensions });
  const output = lines();
  assert.equal(output[5], "");
  const text = run("tdd").stdout;
  assert.match(text, /\n\nSkill extensions for tdd \(before\): follow [^\n]+\n\n### house\/tdd\/before\/a\.md\nwhen: always\n\nRead the house rules\.\n\nSkill extensions for tdd \(after\)/);
  assert.match(text, /Post a summary\.\n$/);
  assert.doesNotMatch(text, /Not for this skill|Switched off/);
});

test("text of the config stays on its own line, so it cannot pass for a fact or an extension", () => {
  const { lines } = project({ config: { ...GITHUB, github: { owner: "a\nhost: hermes", repo: "b" }, wiki: { connector: 'x\nvault: "file' } }, env: { NERDWAY_WIKI: "/no/such/dir" } });
  assert.deepEqual(lines().map((line) => line.split(":")[0]), ["platform", "roles", "merge", "host", "vault"]);
});

test("only wrong arguments exit 2", () => {
  const { run } = project({});
  for (const args of [[], ["nope"], ["../tdd"], ["tdd", "extra"], ["tdd", "--nope"], ["tdd", "--ask-tool"]]) {
    const failed = run(...args);
    assert.equal(failed.status, 2, args.join(" "));
    assert.match(failed.stderr, /^error: [\s\S]*usage: /);
  }
  assert.equal(run("--help").status, 0);
});

test("--repo names the project when the working directory is elsewhere", () => {
  const { repo } = project({ config: GITHUB });
  assert.match(project({}).lines("--repo", repo)[0], /"tracker":"github"/);
});
