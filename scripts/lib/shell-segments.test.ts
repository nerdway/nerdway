import { test } from "node:test";
import assert from "node:assert/strict";

import { shellSegments } from "./shell-segments.ts";

test("separators, subshells and command substitution start a new segment", () => {
  assert.deepEqual(shellSegments("cd app && git push; echo ok | tee log"), [["cd", "app"], ["git", "push"], ["echo", "ok"], ["tee", "log"]]);
  assert.deepEqual(shellSegments("(git status)\ngit commit"), [["git", "status"], ["git", "commit"]]);
  assert.deepEqual(shellSegments("echo $(git rev-parse HEAD)"), [["echo"], ["git", "rev-parse", "HEAD"]]);
});

test("quotes keep separators and spaces inside one token", () => {
  assert.deepEqual(shellSegments(`git commit -m "a; b && c" --author 'x | y'`), [["git", "commit", "-m", "a; b && c", "--author", "x | y"]]);
  assert.deepEqual(shellSegments('git commit -m ""'), [["git", "commit", "-m", ""]]);
});

test("a backslash escapes the next character and joins a continued line", () => {
  assert.deepEqual(shellSegments("echo a\\;b"), [["echo", "a;b"]]);
  assert.deepEqual(shellSegments('echo "say \\"hi\\""'), [["echo", 'say "hi"']]);
  assert.deepEqual(shellSegments("git \\\npush"), [["git", "push"]]);
});
