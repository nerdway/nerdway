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

test("PreToolUse gates only Bash git commit and git push through the launcher", () => {
  assert.deepEqual(config.hooks.PreToolUse, [
    {
      matcher: "Bash",
      hooks: [
        { type: "command", if: "Bash(git commit *)", command: GATE, timeout: 5 },
        { type: "command", if: "Bash(git push *)", command: GATE, timeout: 5 },
      ],
    },
  ]);
});

test("no Claude Code hook sets onFailure, so a broken issue hook lets the action through", () => {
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
