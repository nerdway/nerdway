import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import { GIT_TEST_ENV } from "./lib/git-test-env.ts";

const cli = join(dirname(fileURLToPath(import.meta.url)), "release-due.ts");

function repository(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "release-due-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "repo");
  mkdirSync(join(root, ".claude-plugin"), { recursive: true });
  let seconds = 1_800_000_000;
  const git = (...args: string[]) => {
    seconds += 1;
    const env = { ...GIT_TEST_ENV, GIT_COMMITTER_DATE: `${seconds} +0000` };
    return execFileSync("git", ["-C", root, ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  };
  git("init", "-q", "-b", "main");

  const commitManifest = (text: string) => {
    writeFileSync(join(root, ".claude-plugin/plugin.json"), text);
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", "x");
    return git("rev-parse", "HEAD");
  };
  const commit = (version: string) => commitManifest(JSON.stringify({ name: "nerdway", version }));
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, "--root", root, ...args], { encoding: "utf8" });
  const due = (after: string, passed: string[]) => {
    const file = join(dir, "passed.txt");
    writeFileSync(file, passed.map((sha) => `${sha}\n`).join(""));
    return run("--after", after, "--passed", file);
  };
  return { dir, root, git, commit, commitManifest, run, due };
}

function assertAnswer(result: ReturnType<typeof spawnSync>, answer: string, reason: RegExp) {
  assert.equal(result.status, 0, String(result.stderr));
  assert.equal(result.stdout, `${answer}\n`);
  assert.match(String(result.stderr), reason);
}

function assertRefused(result: ReturnType<typeof spawnSync>, reason: RegExp) {
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, "");
  assert.match(String(result.stderr), reason);
}

test("a raised version is due", (t) => {
  const repo = repository(t);
  const before = repo.commit("0.9.0");
  const head = repo.commit("0.10.0");
  assertAnswer(repo.due("v0.9.0", [head, before]), "due=true", /0\.10\.0 is raised/);
});

test("an unchanged version is not due and exits 0", (t) => {
  const repo = repository(t);
  const before = repo.commit("0.10.0");
  const head = repo.commit("0.10.0");
  assertAnswer(repo.due("v0.9.0", [head, before]), "due=false", /0\.10\.0 is not higher than 0\.10\.0 at/);
});

test("a bump whose checks failed is due with the commit that repairs them", (t) => {
  const repo = repository(t);
  const before = repo.commit("0.9.0");
  repo.commit("0.10.0");
  const repair = repo.commit("0.10.0");
  assertAnswer(repo.due("v0.9.0", [repair, before]), "due=true", /0\.10\.0 is raised/);
});

test("a version not higher than the newest release is not due", (t) => {
  const repo = repository(t);
  const before = repo.commit("0.9.0");
  const late = repo.commit("0.10.0");
  const newest = repo.commit("0.11.0");
  repo.git("checkout", "-q", late);
  assertAnswer(repo.due("v0.11.0", [newest, late, before]), "due=false", /not higher than the newest release 0\.11\.0/);
});

test("without an earlier passed commit a version above the newest release is due", (t) => {
  const repo = repository(t);
  repo.commit("0.10.0");
  const head = repo.commit("0.10.0");
  assertAnswer(repo.due("v0.9.0", [head]), "due=true", /0\.10\.0 is raised/);
});

test("a passed commit on a merged branch is not the base", (t) => {
  const repo = repository(t);
  const before = repo.commit("0.9.0");
  repo.git("checkout", "-q", "-b", "side");
  const side = repo.commit("0.10.0");
  repo.git("checkout", "-q", "main");
  repo.git("merge", "-q", "--no-ff", "-m", "x", "side");
  const merge = repo.git("rev-parse", "HEAD");
  assertAnswer(repo.due("v0.9.0", [merge, side, before]), "due=true", /0\.10\.0 is raised/);
});

test("without any release only the earlier commit counts", (t) => {
  const repo = repository(t);
  const before = repo.commit("0.9.0");
  const head = repo.commit("0.10.0");
  assertAnswer(repo.due("", [head, before]), "due=true", /0\.10\.0 is raised/);
});

test("an empty list of passed commits is refused", (t) => {
  const repo = repository(t);
  repo.commit("0.10.0");
  assertRefused(repo.due("v0.9.0", []), /no passed commit/);
});

test("a missing list of passed commits is refused", (t) => {
  const repo = repository(t);
  repo.commit("0.10.0");
  assertRefused(repo.run("--after", "v0.9.0"), /--passed/);
  assertRefused(repo.run("--after", "v0.9.0", "--passed", join(repo.dir, "absent.txt")), /absent\.txt/);
});

test("a manifest without a readable version is refused", (t) => {
  for (const text of ["not json", '{"name":"nerdway"}', '{"name":"nerdway","version":"next"}']) {
    const repo = repository(t);
    const before = repo.commit("0.9.0");
    const head = repo.commitManifest(text);
    assertRefused(repo.due("v0.9.0", [head, before]), /plugin\.json/);
  }
});

test("a newest release that is not a version is refused", (t) => {
  const repo = repository(t);
  const head = repo.commit("0.10.0");
  assertRefused(repo.due("nightly", [head]), /nightly/);
});

test("a failing git is refused", (t) => {
  const repo = repository(t);
  const head = repo.commit("0.10.0");
  rmSync(join(repo.root, ".git"), { recursive: true, force: true });
  assertRefused(repo.due("v0.9.0", [head]), /git/);
});
