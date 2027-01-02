import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

type Handler = { type: string; command: string; if?: string; timeout?: number };
type Group = { matcher?: string; hooks: Handler[] };

const config = JSON.parse(readFileSync("hooks/hooks.json", "utf8")) as { hooks: Record<string, Group[]> };

const { TARGETS } = createRequire(import.meta.url)("./launch.cjs") as { TARGETS: Record<string, string> };

const LAUNCH = 'node "${CLAUDE_PLUGIN_ROOT}/hooks/launch.cjs"';
const GATE = `${LAUNCH} require-issue --runtime claude --event gate`;
const REMINDER = `${LAUNCH} require-issue --runtime claude --event reminder`;

function handlers(): Handler[] {
  return Object.values(config.hooks).flatMap((groups) => groups.flatMap((group) => group.hooks));
}

test("SessionStart runs the install check, the platform migration and the nerdbrain inject on startup, resume and clear", () => {
  assert.deepEqual(config.hooks.SessionStart, [
    {
      matcher: "startup|resume|clear",
      hooks: [
        { type: "command", command: `${LAUNCH} check-install --runtime claude`, timeout: 10 },
        { type: "command", command: `${LAUNCH} migrate-platform --runtime claude`, timeout: 5 },
        { type: "command", command: `${LAUNCH} session-start --runtime claude`, timeout: 5 },
      ],
    },
  ]);
});

test("UserPromptSubmit runs the issue reminder through the launcher with a short timeout", () => {
  assert.deepEqual(config.hooks.UserPromptSubmit, [{ hooks: [{ type: "command", command: REMINDER, timeout: 5 }] }]);
});

const PRIVATE_SHELL = `${LAUNCH} private-data --runtime claude --event shell`;
const PRIVATE_MCP = `${LAUNCH} private-data --runtime claude --event mcp`;
const MERGE_SHELL = `${LAUNCH} merge-method --runtime claude --event shell`;
const MERGE_MCP = `${LAUNCH} merge-method --runtime claude --event mcp`;
const WRITE_CLIS = ["gh", "glab", "linearis", "acli", "az"];

const MERGE_CLIS = ["gh", "glab", "az", "env"];

test("PreToolUse gates Bash git commit and git push, checks the tracker CLIs and MCP writes for private data, and checks merges for their method, through the launcher", () => {
  assert.deepEqual(config.hooks.PreToolUse, [
    {
      matcher: "Bash",
      hooks: [
        { type: "command", if: "Bash(git commit *)", command: GATE, timeout: 5 },
        { type: "command", if: "Bash(git push *)", command: GATE, timeout: 5 },
        ...WRITE_CLIS.map((cli) => ({ type: "command", if: `Bash(${cli} *)`, command: PRIVATE_SHELL, timeout: 5 })),
        ...MERGE_CLIS.map((cli) => ({ type: "command", if: `Bash(${cli} *)`, command: MERGE_SHELL, timeout: 5 })),
      ],
    },
    {
      matcher: "mcp__.*([Cc]reate|[Uu]pdate|[Ee]dit|[Aa]dd|[Pp]ost|[Ww]rite|[Rr]eply|[Ss]ubmit|[Ss]ave).*",
      hooks: [{ type: "command", command: PRIVATE_MCP, timeout: 5 }],
    },
    {
      matcher: "mcp__.*([Mm]erge|[Cc]omplete|[Uu]pdate|[Ee]dit|[Ww]rite).*",
      hooks: [{ type: "command", command: MERGE_MCP, timeout: 5 }],
    },
  ]);
});

test("the MCP matcher takes tracker writes under any server name and leaves reads and other tools alone", () => {
  const matcher = new RegExp(`^(?:${config.hooks.PreToolUse[1].matcher})$`);
  for (const tool of ["mcp__github__add_issue_comment", "mcp__Linear__PostComment", "mcp__any_server__create_pull_request", "mcp__atlassian__editJiraIssue"]) {
    assert.equal(matcher.test(tool), true, tool);
  }
  for (const tool of ["mcp__github__issue_read", "mcp__Linear__ListIssues", "Bash", "Edit", "Write"]) {
    assert.equal(matcher.test(tool), false, tool);
  }
});

test("the merge matcher takes tools that merge or update under any server name and leaves other tools alone", () => {
  const matcher = new RegExp(`^(?:${config.hooks.PreToolUse[2].matcher})$`);
  for (const tool of ["mcp__github__merge_pull_request", "mcp__Linear__MergePullRequest", "mcp__any_server__accept_merge_request", "mcp__Linear__EnablePullRequestAutoMerge", "mcp__ado__repo_update_pull_request", "mcp__ado__repo_pull_request_write", "mcp__ado__complete_pull_request"]) {
    assert.equal(matcher.test(tool), true, tool);
  }
  for (const tool of ["mcp__github__create_pull_request", "mcp__github__issue_read", "Bash"]) {
    assert.equal(matcher.test(tool), false, tool);
  }
});

test("the private-data hook's write table and the Bash filters name the same CLIs", async () => {
  const { WRITE_CLIS: table } = await import("../scripts/lib/tracker-write.ts");
  assert.deepEqual([...table].sort(), [...WRITE_CLIS].sort());
});

test("no Claude Code hook sets onFailure, so a broken issue, private-data or merge hook lets the action through", () => {
  assert.equal(handlers().some((handler) => "onFailure" in handler), false);
});

test("every Claude Code hook command starts the launcher with a hook name whose file exists", () => {
  for (const { command } of handlers()) {
    const match = /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/launch\.cjs" ([a-z-]+)( |$)/.exec(command);
    assert.ok(match, command);
    const target = TARGETS[match[1]];
    assert.ok(target !== undefined, command);
    assert.equal(existsSync(target), true, target);
  }
});

test("no Claude Code hook command needs bash, and the shell wrapper of the install check is gone", () => {
  for (const { command } of handlers()) {
    assert.equal(/\.sh\b|\bbash\b/.test(command), false, command);
  }
  assert.equal(existsSync("hooks/check-install.sh"), false);
});
