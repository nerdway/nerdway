import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

const { TARGETS } = createRequire(import.meta.url)("./launch.cjs") as { TARGETS: Record<string, string> };

const hooks = JSON.parse(readFileSync("hooks/cursor.hooks.json", "utf8")) as {
  hooks: Record<string, Array<{ command: string; failClosed?: boolean; matcher?: string; timeout?: number }>>;
};

function commands(event: string): string[] {
  return hooks.hooks[event].map((entry) => entry.command);
}

test("sessionStart runs the platform migration, the inject, the install check and the issue reminder through the launcher", () => {
  assert.deepEqual(commands("sessionStart"), [
    "node ./hooks/launch.cjs migrate-platform --runtime cursor",
    "node ./hooks/launch.cjs session-start --runtime cursor",
    "node ./hooks/launch.cjs check-install --runtime cursor",
    "node ./hooks/launch.cjs require-issue --runtime cursor --event reminder",
  ]);
});

test("the issue gate runs only on git commit and git push and fails open", () => {
  assert.deepEqual(hooks.hooks.beforeShellExecution[0], {
    command: "node ./hooks/launch.cjs require-issue --runtime cursor --event gate",
    matcher: "git (commit|push)",
    timeout: 5,
  });
  const matcher = new RegExp(hooks.hooks.beforeShellExecution[0].matcher ?? "");
  for (const command of ["git commit -m x", "git push", "npm test && git push origin HEAD"]) {
    assert.equal(matcher.test(command), true, command);
  }
  for (const command of ["git status", "git log", "git pull", "ls"]) {
    assert.equal(matcher.test(command), false, command);
  }
  const reminder = hooks.hooks.sessionStart.find((entry) => entry.command.includes("require-issue"));
  assert.equal(reminder?.failClosed, undefined);
  assert.equal(hooks.hooks.beforeShellExecution[0].failClosed, undefined);
});

test("the private-data check runs on the tracker CLIs and on every MCP call, and fails open", () => {
  assert.equal(hooks.hooks.beforeShellExecution.length, 3);
  assert.deepEqual(hooks.hooks.beforeShellExecution[1], {
    command: "node ./hooks/launch.cjs private-data --runtime cursor --event shell",
    matcher: "\\b(gh|glab|linearis|acli|az)\\b",
    timeout: 5,
  });
  const matcher = new RegExp(hooks.hooks.beforeShellExecution[1].matcher ?? "");
  for (const command of ["gh issue comment 5 --body-file b.md", "cat > b.md <<EOF\nx\nEOF\nglab mr note create -m x", "linearis issues discuss X-1 --body y", "acli jira workitem create", "az repos pr update --id 1"]) {
    assert.equal(matcher.test(command), true, command);
  }
  for (const command of ["git status", "ls", "npm test", "ghost --version"]) {
    assert.equal(matcher.test(command), false, command);
  }
  assert.deepEqual(hooks.hooks.beforeMCPExecution[0], { command: "node ./hooks/launch.cjs private-data --runtime cursor --event mcp", timeout: 5 });
  for (const entry of [...hooks.hooks.beforeShellExecution, ...hooks.hooks.beforeMCPExecution]) assert.equal(entry.failClosed, undefined);
  assert.equal("preToolUse" in hooks.hooks, false);
});

test("the merge check runs on the code host CLIs and on every MCP call, and fails open", () => {
  assert.deepEqual(hooks.hooks.beforeShellExecution[2], {
    command: "node ./hooks/launch.cjs merge-method --runtime cursor --event shell",
    matcher: "\\b(gh|glab|az)\\b",
    timeout: 5,
  });
  const matcher = new RegExp(hooks.hooks.beforeShellExecution[2].matcher ?? "");
  for (const command of ["gh pr merge --merge", "gh pr -R acme/app merge 5", "git push && glab mr merge --yes", "az repos pr update --status completed"]) {
    assert.equal(matcher.test(command), true, command);
  }
  for (const command of ["git merge topic", "npm test", "linearis issues list"]) {
    assert.equal(matcher.test(command), false, command);
  }
  assert.equal(hooks.hooks.beforeMCPExecution.length, 2);
  assert.deepEqual(hooks.hooks.beforeMCPExecution[1], { command: "node ./hooks/launch.cjs merge-method --runtime cursor --event mcp", timeout: 5 });
});

test("cursor hook commands do not start a shell script", () => {
  const all = Object.values(hooks.hooks).flat().map((entry) => entry.command);
  assert.equal(all.some((command) => command.includes(".sh")), false);
});

test("every cursor hook command starts the launcher with a hook name whose file exists", () => {
  const all = Object.values(hooks.hooks).flat().map((entry) => entry.command);
  for (const command of all) {
    const match = /^node \.\/hooks\/launch\.cjs ([a-z-]+)( |$)/.exec(command);
    assert.ok(match, command);
    const target = TARGETS[match[1]];
    assert.ok(target !== undefined, command);
    assert.equal(existsSync(target), true, target);
  }
});

test("the shell wrappers of the install check and the session start are gone", () => {
  assert.equal(existsSync("hooks/check-install.sh"), false);
  assert.equal(existsSync("hooks/session-start.sh"), false);
});
