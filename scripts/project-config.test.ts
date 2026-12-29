import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "project-config.ts");

function run(args: string[], configDir: string) {
  const env = { ...process.env, NERDWAY_CONFIG_DIR: configDir };
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env });
}

function fixture(): { root: string; repo: string; configDir: string } {
  const root = mkdtempSync(join(tmpdir(), "nerdway-project-config-"));
  const repo = join(root, "repo");
  mkdirSync(repo);
  writeFileSync(join(repo, ".nerdbrain-slug"), "demo\n");
  return { root, repo, configDir: join(root, "config") };
}

function configPath(configDir: string, layer: "defaults" | "project"): string {
  return layer === "defaults" ? join(configDir, "config.yml") : join(configDir, "projects", "demo", "config.yml");
}

test("where reports the strategy, the path and whether the file exists", () => {
  const { root, repo, configDir } = fixture();
  try {
    const result = run(["where", repo], configDir);
    assert.equal(result.status, 0);
    assert.deepEqual(JSON.parse(result.stdout), { strategy: "user", path: join(configDir, "projects", "demo", "config.yml"), exists: false });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("move prints before and after, and refuses with exit 4 instead of overwriting", () => {
  const { root, repo, configDir } = fixture();
  try {
    mkdirSync(join(configDir, "projects", "demo"), { recursive: true });
    writeFileSync(join(configDir, "projects", "demo", "config.yml"), "tracker: none\n");
    const moved = run(["move", "--to", "repo", repo], configDir);
    assert.equal(moved.status, 0);
    assert.deepEqual(JSON.parse(moved.stdout), {
      status: "moved",
      strategy: "repo",
      before: join(configDir, "projects", "demo", "config.yml"),
      after: join(repo, ".nerdway", "config.yml"),
    });
    assert.equal(existsSync(join(repo, ".nerdway", "config.yml")), true);
    writeFileSync(join(configDir, "projects", "demo", "config.yml"), "tracker: none\n");
    assert.equal(run(["move", "--to", "user", repo], configDir).status, 4);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an unknown command or target is a usage error", () => {
  const { root, repo, configDir } = fixture();
  try {
    assert.equal(run(["move", "--to", "elsewhere", repo], configDir).status, 2);
    assert.equal(run([], configDir).status, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("move --to repo with no config yet creates the repo-located file", () => {
  const { root, repo, configDir } = fixture();
  try {
    const created = run(["move", "--to", "repo", repo], configDir);
    assert.equal(created.status, 0, created.stderr);
    assert.deepEqual(JSON.parse(created.stdout), { status: "created", strategy: "repo", path: join(repo, ".nerdway", "config.yml") });
    assert.equal(JSON.parse(run(["where", repo], configDir).stdout).strategy, "repo");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("set wiki.path edits only that key, keeps comments and other keys, and prints before and after", () => {
  const { root, repo, configDir } = fixture();
  try {
    mkdirSync(configDir, { recursive: true });
    const original = "# my defaults\nwiki:\n  path: ~/vault # old\npr:\n  collapse_details: true\n";
    writeFileSync(join(configDir, "config.yml"), original);
    const result = run(["set", "wiki.path", "~/vault/wiki", "--layer", "defaults", repo], configDir);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      status: "set",
      key: "wiki.path",
      layer: "defaults",
      path: join(configDir, "config.yml"),
      before: "~/vault",
      after: "~/vault/wiki",
    });
    const text = readFileSync(join(configDir, "config.yml"), "utf8");
    assert.match(text, /# my defaults/);
    assert.match(text, /path: ~\/vault\/wiki/);
    assert.match(text, /collapse_details: true/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("set wiki.enabled writes a boolean and set wiki.connector a name, each keeping the other wiki keys", () => {
  const { root, repo, configDir } = fixture();
  try {
    mkdirSync(configDir, { recursive: true });
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  path: ~/vault\n");
    const off = run(["set", "wiki.enabled", "false", "--layer", "defaults", repo], configDir);
    assert.equal(off.status, 0, off.stderr);
    assert.deepEqual(JSON.parse(off.stdout), { status: "set", key: "wiki.enabled", layer: "defaults", path: join(configDir, "config.yml"), before: null, after: false });
    const named = run(["set", "wiki.connector", "team-notes", "--layer", "defaults", repo], configDir);
    assert.equal(named.status, 0, named.stderr);
    assert.equal(JSON.parse(named.stdout).after, "team-notes");
    const text = readFileSync(join(configDir, "config.yml"), "utf8");
    assert.match(text, /path: ~\/vault/);
    assert.match(text, /enabled: false/);
    assert.match(text, /connector: team-notes/);
    const on = run(["set", "wiki.enabled", "true", "--layer", "defaults", repo], configDir);
    assert.deepEqual([JSON.parse(on.stdout).before, JSON.parse(on.stdout).after], [false, true]);
    assert.equal(run(["set", "wiki.enabled", "maybe", "--layer", "defaults", repo], configDir).status, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const CONFIG_WITH_PLATFORM = `# team settings
tracker: github # issues live here
vcs: github
github:
  owner: example
  repo: demo
  project: "1"
statuses:
  strategy: native
  map:
    backlog: Backlog
    todo: Todo
    in-progress: In Progress
    in-review: In Review
    done: Done
wiki:
  path: ~/vault
  connector: old-notes
  enabled: true
`;

test("set changes only the named wiki key in a config that names a tracker and a VCS host", () => {
  const changes = [
    { key: "wiki.enabled", value: "false", from: "  enabled: true\n", to: "  enabled: false\n" },
    { key: "wiki.path", value: "~/vault/wiki", from: "  path: ~/vault\n", to: "  path: ~/vault/wiki\n" },
    { key: "wiki.connector", value: "team-notes", from: "  connector: old-notes\n", to: "  connector: team-notes\n" },
  ];
  for (const layer of ["defaults", "project"] as const) {
    for (const { key, value, from, to } of changes) {
      const { root, repo, configDir } = fixture();
      try {
        const path = configPath(configDir, layer);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, CONFIG_WITH_PLATFORM);
        const result = run(["set", key, value, "--layer", layer, repo], configDir);
        assert.equal(result.status, 0, `${key} in ${layer}: ${result.stderr}`);
        assert.equal(readFileSync(path, "utf8"), CONFIG_WITH_PLATFORM.replace(from, to), `${key} in ${layer}`);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});

test("set refuses a config with an unknown tracker, writes nothing and lists the allowed trackers", () => {
  const graph = JSON.parse(readFileSync(join(dirname(script), "..", "workflow-graph.json"), "utf8")) as {
    schemas: { id: string; schema: { properties: { tracker: { enum: string[] } } } }[];
  };
  const trackers = graph.schemas.find((entry) => entry.id === "PlatformConfig")?.schema.properties.tracker.enum ?? [];
  assert.ok(trackers.includes("github"));
  const original = "tracker: nope\nvcs: github\nwiki:\n  enabled: true\n";
  for (const layer of ["defaults", "project"] as const) {
    const { root, repo, configDir } = fixture();
    try {
      const path = configPath(configDir, layer);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, original);
      const result = run(["set", "wiki.enabled", "false", "--layer", layer, repo], configDir);
      assert.equal(result.status, 4, layer);
      assert.equal(readFileSync(path, "utf8"), original, layer);
      const listed = result.stderr.match(/tracker nope is not one of (.*)/)?.[1].split(", ");
      assert.deepEqual(listed, trackers, layer);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("set refuses a config whose wiki section is invalid, writes nothing and names the invalid key", () => {
  const original = "tracker: github\nvcs: github\nwiki:\n  path: ~/vault\n  connector: notes\n  enabled: \"yes\"\n";
  for (const layer of ["defaults", "project"] as const) {
    const { root, repo, configDir } = fixture();
    try {
      const path = configPath(configDir, layer);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, original);
      const result = run(["set", "wiki.connector", "team-notes", "--layer", layer, repo], configDir);
      assert.equal(readFileSync(path, "utf8"), original, layer);
      assert.equal(result.status, 4, layer);
      assert.match(result.stderr, /enabled/, layer);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("set needs a layer and a value", () => {
  const { root, repo, configDir } = fixture();
  try {
    assert.equal(run(["set", "wiki.path", "~/w", repo], configDir).status, 2);
    assert.equal(run(["set", "tracker", "github", "--layer", "project", repo], configDir).status, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
