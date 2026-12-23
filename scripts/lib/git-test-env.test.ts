import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { GIT_TEST_ENV } from "./git-test-env.ts";

test("commits and tags of a test repository are never signed, whatever its git config demands", () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "nerdway-git-env-")));
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { env: GIT_TEST_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  try {
    git("init", "-q", "-b", "main");
    git("config", "commit.gpgSign", "true");
    git("config", "tag.gpgSign", "true");
    git("config", "gpg.program", "no-such-signing-program");
    git("commit", "-q", "--allow-empty", "-m", "x");
    git("tag", "v1.2.3");
    assert.equal(git("tag", "--list").trim(), "v1.2.3");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
