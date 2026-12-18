import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "skill-extensions.ts");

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

const step = (when: string, body = "Do the extra step.") => `---\nwhen: ${when}\n---\n\n${body}\n`;

type Fixture = { root: string; repo: string; configDir: string; run: (...args: string[]) => { status: number | null; stdout: string; stderr: string } };

function withFixture(tree: Record<string, string>, check: (fixture: Fixture) => void): void {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "nerdway-skill-ext-cli-")));
  try {
    const repo = join(root, "repo");
    const configDir = join(root, "config");
    mkdirSync(repo);
    mkdirSync(configDir);
    writeTree(root, tree);
    const run = (...args: string[]) => {
      const result = spawnSync(process.execPath, [script, ...args], {
        cwd: repo,
        env: { ...GIT_ENV, NERDWAY_CONFIG_DIR: configDir },
        encoding: "utf8",
      });
      return { status: result.status, stdout: result.stdout, stderr: result.stderr };
    };
    check({ root, repo, configDir, run });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("load prints nothing with no extensions directory and nothing for a skill no extension covers", () => {
  withFixture({}, ({ run }) => {
    assert.deepEqual(run("load", "issue-close", "before"), { status: 0, stdout: "", stderr: "" });
  });
  withFixture({ "config/extensions/house-rules/tdd/before/a.md": step("always") }, ({ run }) => {
    assert.deepEqual(run("load", "issue-close", "after"), { status: 0, stdout: "", stderr: "" });
  });
});

test("load prints each enabled file with its when and body, and nothing for an extension switched off", () => {
  withFixture(
    {
      "config/extensions/house-rules/issue-close/before/check.md": step("the PR touches the API", "Run the API checklist."),
      "config/extensions/quiet/issue-close/before/x.md": step("always", "Never shown."),
      "repo/.nerdway/config.yml": "skill_extensions:\n  quiet: false\n",
    },
    ({ run }) => {
      const result = run("load", "issue-close", "before");
      assert.equal(result.status, 0);
      assert.match(result.stdout, /^Skill extensions for issue-close \(before\): follow .*adapters[\\/]skill-extensions\.md\./);
      assert.match(result.stdout, /### house-rules\/issue-close\/before\/check\.md\nwhen: the PR touches the API\n\nRun the API checklist\./);
      assert.doesNotMatch(result.stdout, /Never shown/);
    },
  );
});

test("load reports an invalid config and applies nothing", () => {
  withFixture(
    { "config/extensions/house-rules/tdd/before/a.md": step("always", "Hidden."), "config/config.yml": "skill_extensions:\n  house-rules: maybe\n" },
    ({ run }) => {
      const result = run("load", "tdd", "before");
      assert.equal(result.status, 0);
      assert.match(result.stdout, /Skill extensions not applied for tdd \(before\)/);
      assert.match(result.stdout, /skill_extensions\.house-rules: expected boolean/);
      assert.doesNotMatch(result.stdout, /Hidden/);
    },
  );
});

test("load refuses a bad skill name or slot with the usage", () => {
  withFixture({}, ({ run }) => {
    assert.equal(run("load", "tdd", "during").status, 2);
    assert.equal(run("load", "../tdd", "before").status, 2);
    assert.equal(run("load").status, 2);
    assert.equal(run("nope").status, 2);
  });
});

test("list prints every installed extension, on or off for the current project, and which layer decided", () => {
  withFixture(
    {
      "config/extensions/alpha/tdd/before/a.md": step("always"),
      "config/extensions/beta/tdd/before/a.md": step("always"),
      "config/extensions/gamma/tdd/before/a.md": step("always"),
      "config/config.yml": "skill_extensions:\n  beta: false\n  gamma: false\n",
      "repo/.nerdway/config.yml": "skill_extensions:\n  gamma: true\n",
    },
    ({ run }) => {
      const result = run("list");
      assert.equal(result.status, 0, result.stderr);
      const lines = result.stdout.trim().split("\n");
      assert.match(lines[0], /^alpha: on \(no config entry\)/);
      assert.match(lines[1], /^beta: off \(config\.yml\)/);
      assert.match(lines[2], /^gamma: on \(\.nerdway\/config\.yml\)/);
    },
  );
  withFixture({}, ({ run }) => {
    const result = run("list");
    assert.equal(result.status, 0);
    assert.match(result.stdout, /No skill extensions installed/);
  });
});

function sourceRepo(root: string, name: string, tree: Record<string, string>): string {
  const source = join(root, name);
  mkdirSync(source);
  git(source, "init", "-q", "-b", "main");
  writeTree(source, tree);
  git(source, "add", "-A");
  git(source, "commit", "-q", "-m", "first");
  return source;
}

test("install prints the summary and the confirming command and installs nothing; the confirmed install loads", () => {
  withFixture({}, ({ root, configDir, run }) => {
    const source = sourceRepo(root, "house-rules", {
      "issue-close/before/check.md": step("the PR touches the API", "Run the API checklist."),
      "no-such-skill/after/x.md": step("always"),
    });
    const commit = git(source, "rev-parse", "HEAD");
    const shown = run("install", source);
    assert.equal(shown.status, 0, shown.stderr);
    assert.match(shown.stdout, new RegExp(`house-rules .* at commit ${commit}`));
    assert.match(shown.stdout, /issue-close before check\.md, when: the PR touches the API/);
    assert.match(shown.stdout, /match no skill: no-such-skill/);
    assert.match(shown.stdout, new RegExp(`install .* --confirm ${commit}`));
    assert.equal(existsSync(join(configDir, "extensions")) ? readdirSync(join(configDir, "extensions")).length : 0, 0);

    const done = run("install", source, "--confirm", commit);
    assert.equal(done.status, 0, done.stderr);
    assert.match(done.stdout, /Installed house-rules/);
    assert.match(run("load", "issue-close", "before").stdout, /Run the API checklist\./);

    const again = run("install", source);
    assert.equal(again.status, 4);
    assert.match(again.stderr, /already installed/);
  });
});

test("update prints what changed and the confirming command, and remove deletes the directory and names a config entry left", () => {
  withFixture({ "config/config.yml": "skill_extensions:\n  house-rules: true\n" }, ({ root, configDir, run }) => {
    const source = sourceRepo(root, "house-rules", { "tdd/before/a.md": step("always") });
    assert.equal(run("install", source, "--confirm", git(source, "rev-parse", "HEAD")).status, 0);
    assert.match(run("update", "house-rules").stdout, /up to date/);

    writeTree(source, { "tdd/after/b.md": step("the tests are green") });
    git(source, "add", "-A");
    git(source, "commit", "-q", "-m", "second");
    const next = git(source, "rev-parse", "HEAD");
    const shown = run("update", "house-rules");
    assert.equal(shown.status, 0, shown.stderr);
    assert.match(shown.stdout, /added tdd\/after\/b\.md, when: the tests are green/);
    assert.match(shown.stdout, new RegExp(`update house-rules --confirm ${next}`));
    assert.equal(existsSync(join(configDir, "extensions", "house-rules", "tdd", "after")), false);
    assert.equal(run("update", "house-rules", "--confirm", next).status, 0);
    assert.equal(existsSync(join(configDir, "extensions", "house-rules", "tdd", "after", "b.md")), true);

    const removed = run("remove", "house-rules");
    assert.equal(removed.status, 0, removed.stderr);
    assert.equal(existsSync(join(configDir, "extensions", "house-rules")), false);
    assert.match(removed.stdout, /config\.yml still has skill_extensions\.house-rules/);
    assert.equal(run("remove", "house-rules").status, 4);
  });
});
