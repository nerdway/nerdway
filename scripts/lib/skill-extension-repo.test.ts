import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import {
  confirmInstall,
  confirmUpdate,
  extensionNameFromUrl,
  prepareInstall,
  prepareUpdate,
  removeExtension,
} from "./skill-extension-repo.ts";

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function writeTree(dir: string, tree: Record<string, string>): void {
  for (const [path, text] of Object.entries(tree)) {
    const full = join(dir, ...path.split("/"));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
}

function commitAll(dir: string, message: string): string {
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
  return git(dir, "rev-parse", "HEAD");
}

const step = (when: string) => `---\nwhen: ${when}\n---\n\nDo it.\n`;

const SKILLS = new Set(["issue-close", "issue-start", "tdd"]);

type Fixture = { root: string; source: string; configDir: string; extensions: string };

function withSource(tree: Record<string, string>, check: (fixture: Fixture) => void, name = "house-rules"): void {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "nerdway-ext-repo-")));
  try {
    const source = join(root, name);
    mkdirSync(source);
    git(source, "init", "-q", "-b", "main");
    writeTree(source, tree);
    commitAll(source, "first");
    const configDir = join(root, "config");
    mkdirSync(configDir);
    check({ root, source, configDir, extensions: join(configDir, "extensions") });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const TREE = {
  "README.md": "# House rules\n",
  "issue-close/before/check.md": step("the PR touches the public API"),
  "issue-start/after/label.md": step("the issue is a bug"),
  "made-up-skill/before/x.md": step("always"),
};

test("the extension name is the last segment of the URL without .git, and an invalid one is refused", () => {
  assert.equal(extensionNameFromUrl("https://example.com/acme/house-rules.git"), "house-rules");
  assert.equal(extensionNameFromUrl("git@example.com:acme/review-extra"), "review-extra");
  assert.equal(extensionNameFromUrl(join("C:", "ext", "local-rules")), "local-rules");
  assert.equal(extensionNameFromUrl("https://example.com/acme/House_Rules.git"), undefined);
});

test("install prints the commit, each skill, slot and when, names a directory that matches no skill, and installs nothing", () => {
  withSource(TREE, ({ source, configDir, extensions }) => {
    const commit = git(source, "rev-parse", "HEAD");
    const prepared = prepareInstall({ configDir, url: source, skills: SKILLS });
    assert.equal(prepared.status, "ok");
    if (prepared.status !== "ok") return;
    assert.equal(prepared.name, "house-rules");
    assert.equal(prepared.commit, commit);
    assert.deepEqual(
      prepared.summary.files.map((file) => [file.file, file.when]),
      [
        ["issue-close/before/check.md", "the PR touches the public API"],
        ["issue-start/after/label.md", "the issue is a bug"],
        ["made-up-skill/before/x.md", "always"],
      ],
    );
    assert.deepEqual(prepared.summary.unknownSkills, ["made-up-skill"]);
    assert.equal(existsSync(join(extensions, "house-rules")), false);
    assert.deepEqual(existsSync(extensions) ? readdirSync(extensions) : [], []);
  });
});

test("confirm installs the commit that was shown into the extensions directory and leaves no staging directory", () => {
  withSource(TREE, ({ source, configDir, extensions }) => {
    const commit = git(source, "rev-parse", "HEAD");
    const done = confirmInstall({ configDir, url: source, commit, skills: SKILLS });
    assert.equal(done.status, "ok");
    assert.equal(readFileSync(join(extensions, "house-rules", "issue-close", "before", "check.md"), "utf8").replace(/\r\n/g, "\n"), step("the PR touches the public API"));
    assert.equal(git(join(extensions, "house-rules"), "rev-parse", "HEAD"), commit);
    assert.deepEqual(readdirSync(extensions), ["house-rules"]);
  });
});

test("confirm refuses when the repository moved past the commit that was shown", () => {
  withSource(TREE, ({ source, configDir, extensions }) => {
    const shown = git(source, "rev-parse", "HEAD");
    writeTree(source, { "tdd/before/new.md": step("always") });
    commitAll(source, "second");
    const done = confirmInstall({ configDir, url: source, commit: shown, skills: SKILLS });
    assert.equal(done.status, "refused");
    if (done.status === "refused") assert.match(done.errors.join("\n"), /moved/);
    assert.deepEqual(existsSync(extensions) ? readdirSync(extensions) : [], []);
  });
});

test("install refuses a name that is already installed or that is not a valid extension name", () => {
  withSource(TREE, ({ source, configDir }) => {
    const commit = git(source, "rev-parse", "HEAD");
    assert.equal(confirmInstall({ configDir, url: source, commit, skills: SKILLS }).status, "ok");
    const again = prepareInstall({ configDir, url: source, skills: SKILLS });
    assert.equal(again.status, "refused");
    if (again.status === "refused") assert.match(again.errors.join("\n"), /already installed/);
    const againConfirm = confirmInstall({ configDir, url: source, commit, skills: SKILLS });
    assert.equal(againConfirm.status, "refused");
    const bad = prepareInstall({ configDir, url: source, name: "Bad_Name", skills: SKILLS });
    assert.equal(bad.status, "refused");
    if (bad.status === "refused") assert.match(bad.errors.join("\n"), /not a valid extension name/);
  });
  withSource(TREE, ({ source, configDir }) => {
    const refused = prepareInstall({ configDir, url: source, skills: SKILLS });
    assert.equal(refused.status, "refused");
    if (refused.status === "refused") assert.match(refused.errors.join("\n"), /--name/);
  }, "Odd_Repo");
});

test("install with --name installs under that name", () => {
  withSource(TREE, ({ source, configDir, extensions }) => {
    const prepared = prepareInstall({ configDir, url: source, name: "team-rules", skills: SKILLS });
    assert.equal(prepared.status, "ok");
    if (prepared.status !== "ok") return;
    assert.equal(confirmInstall({ configDir, url: source, name: "team-rules", commit: prepared.commit, skills: SKILLS }).status, "ok");
    assert.equal(existsSync(join(extensions, "team-rules", "issue-close", "before", "check.md")), true);
  });
});

test("update prints what changed and waits; confirm moves to the commit shown", () => {
  withSource(TREE, ({ source, configDir, extensions }) => {
    const first = git(source, "rev-parse", "HEAD");
    assert.equal(confirmInstall({ configDir, url: source, commit: first, skills: SKILLS }).status, "ok");
    const current = prepareUpdate({ configDir, name: "house-rules", skills: SKILLS });
    assert.equal(current.status, "up-to-date");

    writeTree(source, { "tdd/before/new.md": step("the change is a bug fix"), "issue-close/before/check.md": step("the PR touches any API") });
    rmSync(join(source, "issue-start"), { recursive: true });
    const second = commitAll(source, "second");

    const prepared = prepareUpdate({ configDir, name: "house-rules", skills: SKILLS });
    assert.equal(prepared.status, "ok");
    if (prepared.status !== "ok") return;
    assert.equal(prepared.from, first);
    assert.equal(prepared.commit, second);
    assert.deepEqual(
      prepared.changes.map((change) => [change.change, change.file, change.when]),
      [
        ["changed", "issue-close/before/check.md", "the PR touches any API"],
        ["removed", "issue-start/after/label.md", "the issue is a bug"],
        ["added", "tdd/before/new.md", "the change is a bug fix"],
      ],
    );
    assert.equal(git(join(extensions, "house-rules"), "rev-parse", "HEAD"), first, "nothing moves before the confirmation");
    assert.equal(existsSync(join(extensions, "house-rules", "tdd")), false);

    const done = confirmUpdate({ configDir, name: "house-rules", commit: second, skills: SKILLS });
    assert.equal(done.status, "ok");
    assert.equal(git(join(extensions, "house-rules"), "rev-parse", "HEAD"), second);
    assert.equal(existsSync(join(extensions, "house-rules", "tdd", "before", "new.md")), true);
    assert.equal(existsSync(join(extensions, "house-rules", "issue-start")), false);
  });
});

test("update confirm refuses a commit other than the one the summary showed", () => {
  withSource(TREE, ({ source, configDir }) => {
    const first = git(source, "rev-parse", "HEAD");
    assert.equal(confirmInstall({ configDir, url: source, commit: first, skills: SKILLS }).status, "ok");
    writeTree(source, { "tdd/before/new.md": step("always") });
    const second = commitAll(source, "second");
    assert.equal(prepareUpdate({ configDir, name: "house-rules", skills: SKILLS }).status, "ok");
    writeTree(source, { "tdd/before/later.md": step("always") });
    commitAll(source, "third");
    const done = confirmUpdate({ configDir, name: "house-rules", commit: second, skills: SKILLS });
    assert.equal(done.status, "refused");
    if (done.status === "refused") assert.match(done.errors.join("\n"), /moved/);
  });
});

test("update refuses an extension with local changes and one that is not installed", () => {
  withSource(TREE, ({ source, configDir, extensions }) => {
    const first = git(source, "rev-parse", "HEAD");
    assert.equal(confirmInstall({ configDir, url: source, commit: first, skills: SKILLS }).status, "ok");
    writeFileSync(join(extensions, "house-rules", "issue-close", "before", "check.md"), step("edited by hand"));
    const refused = prepareUpdate({ configDir, name: "house-rules", skills: SKILLS });
    assert.equal(refused.status, "refused");
    if (refused.status === "refused") assert.match(refused.errors.join("\n"), /local changes/);
    const missing = prepareUpdate({ configDir, name: "other", skills: SKILLS });
    assert.equal(missing.status, "refused");
    if (missing.status === "refused") assert.match(missing.errors.join("\n"), /not installed/);
  });
});

test("remove deletes the extension directory and refuses a name that is not installed", () => {
  withSource(TREE, ({ source, configDir, extensions }) => {
    const first = git(source, "rev-parse", "HEAD");
    assert.equal(confirmInstall({ configDir, url: source, commit: first, skills: SKILLS }).status, "ok");
    assert.equal(removeExtension({ configDir, name: "house-rules" }).status, "ok");
    assert.equal(existsSync(join(extensions, "house-rules")), false);
    assert.equal(removeExtension({ configDir, name: "house-rules" }).status, "refused");
    assert.equal(removeExtension({ configDir, name: "../config" }).status, "refused");
  });
});
