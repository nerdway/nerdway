import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "validate-platform-config.ts");

function run(args: string[], env: NodeJS.ProcessEnv) {
  const { NERDWAY_CONFIG_DIR: _ignored, ...base } = process.env;
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: { ...base, ...env } });
}

function repoWithConfig(yaml: string | null, claudeMd?: string) {
  const root = mkdtempSync(join(tmpdir(), "platform-cli-"));
  const repo = join(root, "repo");
  mkdirSync(repo);
  const configDir = join(root, "config");
  mkdirSync(configDir);
  if (yaml !== null) {
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), yaml);
  }
  if (claudeMd !== undefined) writeFileSync(join(repo, "CLAUDE.md"), claudeMd);
  return { root, repo, configDir, env: { NERDWAY_CONFIG_DIR: configDir } as NodeJS.ProcessEnv };
}

const VALID = "tracker: github\nvcs: github\ngithub:\n  owner: acme\n  repo: app\n";
const LEGACY = "## Platform\n\n```yaml\ntracker: github\nvcs: github\ngithub:\n  owner: nerdway\n  repo: nerdway\n```\n";

test("--print: a valid user config exits 0 with the config as JSON on stdout", () => {
  const { root, repo, env } = repoWithConfig(VALID);
  try {
    const result = run(["--print", repo], env);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { tracker: "github", vcs: "github", github: { owner: "acme", repo: "app" } });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--print: no config exits 3, so the skill moves on to its next source", () => {
  const { root, repo, env } = repoWithConfig(null);
  try {
    assert.equal(run(["--print", repo], env).status, 3);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--print: a broken project file exits 4, never 1, which stays Node's own failure", () => {
  const { root, repo, env } = repoWithConfig("tracker: basecamp\nvcs: github\n");
  try {
    const result = run(["--print", repo], env);
    assert.equal(result.status, 4);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /basecamp/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--print: tracker jira with site and project exits 0", () => {
  const yaml = "tracker: jira\nvcs: github\njira:\n  site: acme.atlassian.net\n  project: PROJ\ngithub:\n  owner: acme\n  repo: app\n";
  const { root, repo, env } = repoWithConfig(yaml);
  try {
    const result = run(["--print", repo], env);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      tracker: "jira",
      vcs: "github",
      jira: { site: "acme.atlassian.net", project: "PROJ" },
      github: { owner: "acme", repo: "app" },
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--print: a conflicting legacy section exits 5", () => {
  const { root, repo, env } = repoWithConfig(VALID, LEGACY);
  try {
    const result = run(["--print", repo], env);
    assert.equal(result.status, 5);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /legacy|differ|conflict/i);
    assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), LEGACY);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const FOREIGN_SECTIONS: Record<string, string> = {
  "prose only": "# App\n\n## Platform\n\nWe target iOS 17+ and Android 14+.\n",
  "a yaml block without tracker or vcs": "# App\n\n## Platform\n\n```yaml\nios: 17\nandroid: 14\n```\n",
};

test("--print: a ## Platform section that is not a nerdway config exits 3 without a user config and 0 with one", () => {
  for (const [name, markdown] of Object.entries(FOREIGN_SECTIONS)) {
    const missing = repoWithConfig(null, markdown);
    const present = repoWithConfig(VALID, markdown);
    try {
      const withoutConfig = run(["--print", missing.repo], missing.env);
      assert.equal(withoutConfig.status, 3, `${name}: ${withoutConfig.stderr}`);
      assert.equal(withoutConfig.stdout, "", name);
      const withConfig = run(["--print", present.repo], present.env);
      assert.equal(withConfig.status, 0, `${name}: ${withConfig.stderr}`);
      assert.deepEqual(JSON.parse(withConfig.stdout), { tracker: "github", vcs: "github", github: { owner: "acme", repo: "app" } }, name);
      assert.equal(readFileSync(join(present.repo, "CLAUDE.md"), "utf8"), markdown, name);
    } finally {
      rmSync(missing.root, { recursive: true, force: true });
      rmSync(present.root, { recursive: true, force: true });
    }
  }
});

test("--print: clear-case migration writes the user config then prints it", () => {
  const { root, repo, env } = repoWithConfig(null, LEGACY);
  try {
    const result = run(["--print", repo], env);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { tracker: "github", vcs: "github", github: { owner: "nerdway", repo: "nerdway" } });
    assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), LEGACY);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--resolve keep-user|take-repo|merge finishes a conflict and leaves CLAUDE.md untouched", () => {
  for (const choice of ["keep-user", "take-repo", "merge"] as const) {
    const { root, repo, configDir, env } = repoWithConfig(VALID, LEGACY);
    try {
      const result = run(["--print", "--resolve", choice, repo], env);
      assert.equal(result.status, 0, `${choice}: ${result.stderr}`);
      assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), LEGACY, choice);
      assert.equal(existsSync(join(configDir, "projects", "repo", "legacy-platform.resolved")), true, choice);
      const value = JSON.parse(result.stdout) as { github: { owner: string } };
      assert.equal(value.github.owner, choice === "take-repo" ? "nerdway" : "acme", choice);
      if (choice === "keep-user") {
        assert.match(result.stderr, /ignored \(resolved earlier\)/);
      } else if (choice === "take-repo") {
        assert.match(result.stderr, /matches .* and is no longer read/);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("--resolve without --print prints the same wording as the hook", () => {
  const { root, repo, env } = repoWithConfig(VALID, LEGACY);
  try {
    const result = run(["--resolve", "keep-user", repo], env);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /nerdway: ## Platform in CLAUDE.md differs from .* and is ignored \(resolved earlier\); you can remove it\./);
    assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), LEGACY);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--print pr.collapse_details: absent key and absent config are true", () => {
  const present = repoWithConfig(VALID);
  const missing = repoWithConfig(null);
  try {
    const withConfig = run(["--print", "pr.collapse_details", present.repo], present.env);
    assert.equal(withConfig.status, 0, withConfig.stderr);
    assert.equal(withConfig.stdout.trim(), "true");
    const withoutConfig = run(["--print", "pr.collapse_details", missing.repo], missing.env);
    assert.equal(withoutConfig.status, 0, withoutConfig.stderr);
    assert.equal(withoutConfig.stdout.trim(), "true");
  } finally {
    rmSync(present.root, { recursive: true, force: true });
    rmSync(missing.root, { recursive: true, force: true });
  }
});

test("--print pr.collapse_details: false is printed as false", () => {
  const { root, repo, env } = repoWithConfig(`${VALID}pr:\n  collapse_details: false\n`);
  try {
    const result = run(["--print", "pr.collapse_details", repo], env);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), "false");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--print pr.collapse_details: a pr-only file prints the stored value", () => {
  const { root, repo, env } = repoWithConfig("pr:\n  collapse_details: false\n");
  try {
    const result = run(["--print", "pr.collapse_details", repo], env);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), "false");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--print: a non-boolean pr.collapse_details exits 4 with a clear error", () => {
  const { root, repo, env } = repoWithConfig(`${VALID}pr:\n  collapse_details: yes\n`);
  try {
    const result = run(["--print", repo], env);
    assert.equal(result.status, 4);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /pr\.collapse_details: expected boolean/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--print pr.merge_method: absent key and absent config print merge", () => {
  const present = repoWithConfig(VALID);
  const missing = repoWithConfig(null);
  const collapseOnly = repoWithConfig(`${VALID}pr:\n  collapse_details: false\n`);
  try {
    for (const { repo, env } of [present, missing, collapseOnly]) {
      const result = run(["--print", "pr.merge_method", repo], env);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.trim(), '"merge"');
    }
  } finally {
    for (const { root } of [present, missing, collapseOnly]) rmSync(root, { recursive: true, force: true });
  }
});

test("--print pr.merge_method: a stored squash is printed", () => {
  const { root, repo, env } = repoWithConfig(`${VALID}pr:\n  merge_method: squash\n`);
  try {
    const result = run(["--print", "pr.merge_method", repo], env);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '"squash"');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--print pr.base_branch: absent prints null, a stored name prints it", () => {
  const absent = repoWithConfig(VALID);
  const stored = repoWithConfig("pr:\n  base_branch: develop\n");
  try {
    const none = run(["--print", "pr.base_branch", absent.repo], absent.env);
    assert.equal(none.status, 0, none.stderr);
    assert.equal(none.stdout.trim(), "null");
    const named = run(["--print", "pr.base_branch", stored.repo], stored.env);
    assert.equal(named.status, 0, named.stderr);
    assert.equal(named.stdout.trim(), '"develop"');
  } finally {
    rmSync(absent.root, { recursive: true, force: true });
    rmSync(stored.root, { recursive: true, force: true });
  }
});

test("--print pr.<key>: an unknown merge method or a shell-unsafe base branch exits 4", () => {
  const cases: [string, RegExp][] = [
    ["pr:\n  merge_method: fast-forward\n", /pr\.merge_method: expected one of/],
    ["pr:\n  base_branch: \"dev$(x)\"\n", /pr\.base_branch: does not match pattern/],
    ["pr:\n  base_branch: \"it's\"\n", /pr\.base_branch: does not match pattern/],
    ["pr:\n  base_branch: \"a`b`\"\n", /pr\.base_branch: does not match pattern/],
  ];
  for (const [yaml, message] of cases) {
    const { root, repo, env } = repoWithConfig(`${VALID}${yaml}`);
    try {
      for (const key of ["pr.merge_method", "pr.base_branch"]) {
        const result = run(["--print", key, repo], env);
        assert.equal(result.status, 4, `${key} ${yaml}`);
        assert.equal(result.stdout, "");
        assert.match(result.stderr, message);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
