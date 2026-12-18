import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { denyMessages, ghUserFromCache, noPrivateCheck, runHook, type PrivateProbe } from "./private-data.ts";
import { scanText } from "../scripts/lib/private-data.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CWD = resolve("repo-root");
const TOKEN = `ghp_${"aB3".repeat(12)}`;
const GITHUB = { tracker: "github", vcs: "github", github: { owner: "nerdway", repo: "nerdway" } };

type ProbeOptions = {
  platform?: Record<string, unknown> | null;
  files?: Record<string, string>;
  terms?: string[];
  others?: unknown[];
  user?: { login: string | null; email: string | null } | null;
  lookups?: { count: number };
};

function probe(options: ProbeOptions = {}): PrivateProbe {
  return {
    platformFor: () => (options.platform === undefined ? GITHUB : options.platform),
    otherConfigs: () => options.others ?? [],
    privateTerms: () => options.terms ?? [],
    ghUser: () => {
      if (options.lookups !== undefined) options.lookups.count += 1;
      return options.user === undefined ? null : options.user;
    },
    readFile: (path) => options.files?.[path] ?? null,
  };
}

function claudeShell(command: string, options: ProbeOptions = {}, env: NodeJS.ProcessEnv = {}): string {
  return runHook("claude", "shell", JSON.stringify({ cwd: CWD, tool_name: "Bash", tool_input: { command } }), env, CWD, probe(options));
}

function claudeMcp(tool: string, input: unknown, options: ProbeOptions = {}): string {
  return runHook("claude", "mcp", JSON.stringify({ cwd: CWD, tool_name: tool, tool_input: input }), {}, CWD, probe(options));
}

function reason(output: string): string {
  return JSON.parse(output).hookSpecificOutput.permissionDecisionReason as string;
}

// The body of the issue this hook was built for: it names every pattern only as a placeholder.
const CLEAN_ISSUE = `## Goal
Agents tend to put local context into public issues, PRs and comments: home paths, hostnames, internal IPs, private repo URLs, keys from other trackers.

## Scope
- Intercept \`gh issue|pr create|edit|comment\` (body, title, \`--body-file\`) and the equivalent MCP write tools for the supported trackers.
- Built-in detectors: private IPv4/IPv6 ranges and CIDRs; internal hostnames and domains (\`.local\`, \`.lan\`, \`.internal\`, \`.home.arpa\`); home directory paths (\`/Users/<name>\`, \`/home/<name>\`, \`C:\\Users\\<name>\`); secrets and secret-manager URIs; issue keys and URLs from trackers other than the project's; repository URLs outside the current project's owner.
- Optional user deny-list outside the repo (for example \`~/.config/nerdway/private-terms\`), never committed.
- Explicit opt-out env var for a single call, consistent with \`NERDWAY_NO_ISSUE\`.

See https://github.com/nerdway/nerdway/issues/68 and ADR-0018.`;

test("a shell write with private data is denied for Claude Code, a clean one passes", () => {
  const denied = claudeShell('gh issue comment 5 --body "Logs are on 192.168.1.20"');
  assert.equal(JSON.parse(denied).hookSpecificOutput.permissionDecision, "deny");
  assert.match(reason(denied), /argument --body line 1: private network address 192\.168\.1\.20/);
  assert.equal(claudeShell('gh issue comment 5 --body "Logs are attached"'), "");
  assert.equal(claudeShell("gh issue view 5"), "");
  assert.equal(claudeShell("ls /home/alice"), "");
});

test("a clean issue body passes through gh and through an MCP write", () => {
  const files = { [resolve(CWD, "body.md")]: CLEAN_ISSUE };
  assert.equal(claudeShell("gh issue create --title 'Block private data' --body-file body.md", { files }), "");
  assert.equal(claudeMcp("mcp__github__issue_write", { method: "create", owner: "nerdway", repo: "nerdway", title: "t", body: CLEAN_ISSUE }), "");
});

test("the text of a file, a heredoc and gh api fields is checked", () => {
  const files = { [resolve(CWD, "pr.md")]: `Summary\n\nToken ${TOKEN}` };
  assert.match(reason(claudeShell("gh api -X PATCH repos/nerdway/nerdway/pulls/3 -F body=@pr.md", { files })), /file pr\.md line 3: secret ghp_… \(40 characters\)/);
  assert.match(reason(claudeShell("cat > body.md <<'EOF'\nok\nsee /Users/alice/x\nEOF\ngh issue comment 5 --body-file body.md")), /file body\.md line 2: home directory path \/Users\/alice/);
  assert.match(reason(claudeShell("glab mr note create -m \"$(cat <<'EOF'\nnas.lan\nEOF\n)\"")), /heredoc line 1: internal host name nas\.lan/);
});

test("an MCP tracker write is checked by its input fields; wiki writes and reads are not", () => {
  const denied = claudeMcp("mcp__github__add_issue_comment", { owner: "nerdway", repo: "nerdway", issue_number: 5, body: "path /home/alice/x" });
  assert.match(reason(denied), /tool_input\.body line 1: home directory path \/home\/alice/);
  assert.match(reason(denied), /nerdway blocked the MCP tool add_issue_comment/);
  assert.equal(claudeMcp("mcp__nerdbrain__vault_write", { path: "x.md", content: "/home/alice on nas.local" }), "");
  assert.equal(claudeMcp("mcp__github__issue_read", { body: "/home/alice" }), "");
  const cursor = runHook("cursor", "mcp", JSON.stringify({ tool_name: "create_issue", tool_input: JSON.stringify({ title: "t", description: `k ${TOKEN}` }) }), {}, CWD, probe());
  const parsed = JSON.parse(cursor);
  assert.equal(parsed.permission, "deny");
  assert.match(parsed.agent_message, /tool_input\.description line 1: secret ghp_…/);
  assert.equal(JSON.parse(runHook("cursor", "mcp", JSON.stringify({ tool_name: "create_issue", tool_input: '{"title":"clean"}' }), {}, CWD, probe())).permission, "allow");
});

test("Cursor gets its own envelope for shell writes", () => {
  const input = JSON.stringify({ command: 'gh pr create --title t --body "on fd00::1"', cwd: CWD });
  const parsed = JSON.parse(runHook("cursor", "shell", input, {}, CWD, probe()));
  assert.equal(parsed.permission, "deny");
  assert.match(parsed.user_message, /^nerdway: gh pr create blocked/);
  assert.match(parsed.agent_message, /private network address fd00::1/);
  assert.deepEqual(JSON.parse(runHook("cursor", "shell", JSON.stringify({ command: "gh pr list", cwd: CWD }), {}, CWD, probe())), { permission: "allow" });
});

test("the deny message lists every finding with source and line, masks secrets and tells the agent to ask the user", () => {
  const text = `line 1\n/home/alice\n${TOKEN}`;
  const { agent, user } = denyMessages("gh issue comment", scanText(text, "argument --body"));
  assert.match(agent, /argument --body line 2: home directory path \/home\/alice/);
  assert.match(agent, /argument --body line 3: secret ghp_… \(40 characters\)/);
  assert.match(agent, /NERDWAY_NO_PRIVATE_CHECK=1/);
  assert.match(agent, /ask the user/);
  assert.equal(agent.includes(TOKEN), false);
  assert.equal(user.includes(TOKEN), false);
  assert.equal(user.includes("\n"), false);
  assert.match(user, /2 findings/);
  const many = scanText(Array.from({ length: 30 }, (_, at) => `10.0.0.${at + 1}`).join("\n"), "x");
  assert.match(denyMessages("gh api", many).agent, /and 10 more/);
});

test("NERDWAY_NO_PRIVATE_CHECK=1 in the hook's environment allows; as a command prefix it does not", () => {
  assert.equal(noPrivateCheck({ NERDWAY_NO_PRIVATE_CHECK: "1" }), true);
  assert.equal(noPrivateCheck({ NERDWAY_NO_PRIVATE_CHECK: "0" }), false);
  assert.equal(claudeShell('gh issue comment 5 --body "10.1.2.3"', {}, { NERDWAY_NO_PRIVATE_CHECK: "1" }), "");
  assert.match(reason(claudeShell('NERDWAY_NO_PRIVATE_CHECK=1 gh issue comment 5 --body "10.1.2.3"')), /private network address/);
});

test("repository URLs of other owners: denied with a project, cleared by the gh login, and a failed lookup lets them pass", () => {
  const body = 'gh issue comment 5 --body "fork of https://github.com/someco/tool"';
  const lookups = { count: 0 };
  assert.match(reason(claudeShell(body, { user: { login: "jdoe", email: null }, lookups })), /repository of another owner https:\/\/github\.com\/someco\/tool/);
  assert.equal(lookups.count, 1);
  assert.equal(claudeShell(body, { user: { login: "SomeCo", email: null } }), "");
  assert.equal(claudeShell(body, { user: null }), "");
  assert.equal(claudeShell(body, { platform: null, user: { login: "jdoe", email: null } }), "");
  assert.equal(claudeShell('gh issue comment 5 -R someco/tool --body "see https://github.com/someco/tool"', { user: { login: "jdoe", email: null } }), "");
  const clean = { count: 0 };
  assert.equal(claudeShell('gh issue comment 5 --body "fine"', { lookups: clean }), "");
  assert.equal(clean.count, 0);
});

test("keys of the user's other projects and the deny-list are found; the login and email are never a term", () => {
  const others = [{ tracker: "linear", linear: { team: "OPS", project: "p" } }];
  assert.match(reason(claudeShell('gh issue comment 5 --body "same as OPS-12"', { others })), /reference to another tracker OPS-12/);
  const terms = ["BigBank"];
  assert.match(reason(claudeShell('gh issue comment 5 --body "built for bigbank"', { terms, user: null })), /private term bigbank/);
  assert.equal(claudeShell('gh issue comment 5 --body "cc @bigbank-dev"', { terms, user: { login: "bigbank-dev", email: null } }), "");
});

test("without a platform config the project-relative detectors are off and the others still deny", () => {
  const options = { platform: null, others: [{ linear: { team: "OPS" } }] };
  assert.equal(claudeShell('gh issue comment 5 --body "same as OPS-12"', options), "");
  assert.match(reason(claudeShell('gh issue comment 5 --body "/home/alice"', options)), /home directory path/);
});

test("broken stdin, an unreadable file and a probe that throws end in allow", () => {
  assert.equal(runHook("claude", "shell", "not json", {}, CWD, probe()), "");
  assert.deepEqual(JSON.parse(runHook("cursor", "shell", "", {}, CWD, probe())), { permission: "allow" });
  assert.equal(claudeShell("gh issue comment 5 --body-file missing.md"), "");
  const broken: PrivateProbe = {
    ...probe(),
    platformFor: () => {
      throw new Error("boom");
    },
  };
  const input = JSON.stringify({ command: 'gh issue comment 5 --body "10.0.0.1"', cwd: CWD });
  assert.deepEqual(JSON.parse(runHook("cursor", "shell", input, {}, CWD, broken)), { permission: "allow" });
});

test("the cached gh user is read while fresh and ignored when stale or unreadable", () => {
  const now = 1_000_000_000;
  assert.deepEqual(ghUserFromCache(JSON.stringify({ checkedAt: now - 1000, login: "jdoe", email: "j@example.com" }), now), { login: "jdoe", email: "j@example.com" });
  assert.equal(ghUserFromCache(JSON.stringify({ checkedAt: now - 1000, login: null, email: null }), now), null);
  assert.equal(ghUserFromCache(JSON.stringify({ checkedAt: now - 25 * 60 * 60 * 1000, login: "jdoe", email: null }), now), undefined);
  assert.equal(ghUserFromCache("not json", now), undefined);
});

function tempDir(prefix: string): string {
  return realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
}

function runScript(args: string[], input: unknown, env: NodeJS.ProcessEnv) {
  const { NERDWAY_NO_PRIVATE_CHECK: _off, NERDWAY_CONFIG_DIR: _config, NERDWAY_CACHE_DIR: _cache, CLAUDE_PLUGIN_DATA: _data, XDG_CONFIG_HOME: _xdg, ...base } = process.env;
  return spawnSync(process.execPath, args, { cwd: repoRoot, input: JSON.stringify(input), encoding: "utf8", env: { ...base, ...env } });
}

function setup(): { dir: string; configDir: string; cacheDir: string; env: NodeJS.ProcessEnv } {
  const dir = tempDir("private-data-repo-");
  execFileSync("git", ["init", "-q", "-b", "main", dir]);
  mkdirSync(join(dir, ".nerdway"));
  writeFileSync(join(dir, ".nerdway", "config.yml"), "tracker: github\nvcs: github\ngithub:\n  owner: nerdway-test\n  repo: app\n");
  const configDir = tempDir("private-data-cfg-");
  const cacheDir = tempDir("private-data-cache-");
  writeFileSync(join(cacheDir, "gh-user.json"), JSON.stringify({ checkedAt: Date.now(), login: "jdoe", email: null }));
  return { dir, configDir, cacheDir, env: { NERDWAY_CONFIG_DIR: configDir, NERDWAY_CACHE_DIR: cacheDir } };
}

test("the script reads a real repo, its files, the deny-list and the other project configs", () => {
  const { dir, configDir, env } = setup();
  writeFileSync(join(dir, "body.md"), `Done.\n\nKey ${TOKEN}\n`);
  writeFileSync(join(configDir, "private-terms"), "# clients\nBigBank\n");
  mkdirSync(join(configDir, "projects", "github-com-other-ops"), { recursive: true });
  writeFileSync(join(configDir, "projects", "github-com-other-ops", "config.yml"), "tracker: linear\nvcs: github\nlinear:\n  team: OPS\n  project: p\n");
  const claude = (command: string) => runScript(["hooks/private-data.ts", "--runtime", "claude", "--event", "shell"], { cwd: dir, tool_input: { command } }, env);
  const file = claude("gh issue comment 5 --body-file body.md");
  assert.equal(file.status, 0);
  assert.match(reason(file.stdout), /file body\.md line 3: secret ghp_… \(40 characters\)/);
  assert.equal(file.stdout.includes(TOKEN), false);
  assert.match(reason(claude('gh issue comment 5 --body "for BigBank"').stdout), /private term BigBank/);
  assert.match(reason(claude('gh issue comment 5 --body "see OPS-3"').stdout), /reference to another tracker OPS-3/);
  assert.match(reason(claude('gh issue comment 5 --body "https://github.com/someco/x"').stdout), /repository of another owner/);
  assert.equal(claude('gh issue comment 5 --body "https://github.com/jdoe/x and https://github.com/nerdway-test/app"').stdout, "");
  assert.equal(claude('gh issue comment 5 --body "all clean"').stdout, "");
  const off = runScript(["hooks/private-data.ts", "--runtime", "claude", "--event", "shell"], { cwd: dir, tool_input: { command: 'gh issue comment 5 --body "10.0.0.1"' } }, { ...env, NERDWAY_NO_PRIVATE_CHECK: "1" });
  assert.equal(off.stdout, "");
});

test("the launcher runs the hook for both runtimes and events", () => {
  const { dir, env } = setup();
  const cursorShell = runScript(["hooks/launch.cjs", "private-data", "--runtime", "cursor", "--event", "shell"], { command: 'gh issue comment 5 --body "10.0.0.1"', cwd: dir }, env);
  assert.equal(JSON.parse(cursorShell.stdout).permission, "deny");
  const cursorMcp = runScript(["hooks/launch.cjs", "private-data", "--runtime", "cursor", "--event", "mcp"], { tool_name: "add_issue_comment", tool_input: '{"body":"on nas.local"}' }, env);
  assert.equal(JSON.parse(cursorMcp.stdout).permission, "deny");
  const claudeMcpRun = runScript(["hooks/launch.cjs", "private-data", "--runtime", "claude", "--event", "mcp"], { cwd: dir, tool_name: "mcp__github__add_issue_comment", tool_input: { body: "ok" } }, env);
  assert.equal(claudeMcpRun.status, 0);
  assert.equal(claudeMcpRun.stdout, "");
  const broken = runScript(["hooks/launch.cjs", "private-data", "--runtime", "cursor", "--event", "shell"], "not json", env);
  assert.deepEqual(JSON.parse(broken.stdout), { permission: "allow" });
});

test("the user guide says what is blocked, how to add private terms and how to turn the check off", () => {
  const guide = readFileSync(join(repoRoot, "docs", "USER-GUIDE.md"), "utf8");
  const start = guide.indexOf("### No private data in tracker writes");
  assert.ok(start > guide.indexOf("### No commit without an issue"), "section after the issue gate");
  const section = guide.slice(start, guide.indexOf("\n## ", start));
  for (const phrase of ["private-terms", "NERDWAY_NO_PRIVATE_CHECK=1", "home directory", "secret", "host name", "another owner", "other tracker"]) {
    assert.ok(section.includes(phrase), phrase);
  }
  const architecture = readFileSync(join(repoRoot, "docs", "ARCHITECTURE.md"), "utf8");
  assert.match(architecture, /launch\.cjs private-data --runtime claude --event shell/);
  assert.match(architecture, /beforeMCPExecution/);
});
