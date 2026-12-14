import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  isReservedConfigSlug,
  legacyUserProjectConfigPath,
  migrateLegacyProjectConfigs,
  projectConfigLocation,
  userProjectConfigPath,
} from "./config-location.ts";

function fixture(slug: string): { root: string; repo: string; configDir: string; env: NodeJS.ProcessEnv } {
  const root = mkdtempSync(join(tmpdir(), "nerdway-projects-"));
  const repo = join(root, "repo");
  const configDir = join(root, "config");
  mkdirSync(repo);
  writeFileSync(join(repo, ".nerdbrain-slug"), slug + "\n");
  return { root, repo, configDir, env: { NERDWAY_CONFIG_DIR: configDir } };
}

test("the user path lives under the projects directory", () => {
  const { root, repo, configDir, env } = fixture("demo");
  try {
    const location = projectConfigLocation(repo, env, { home: root });
    assert.equal(location.path, join(configDir, "projects", "demo", "config.yml"));
    assert.equal(location.reserved, undefined);
    assert.equal(userProjectConfigPath(configDir, "demo"), location.path);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a reserved slug is flagged and never mapped onto a nerdway directory", () => {
  const { root, repo, configDir, env } = fixture("wiki");
  try {
    assert.equal(isReservedConfigSlug("wiki"), true);
    assert.equal(isReservedConfigSlug("projects"), true);
    assert.equal(isReservedConfigSlug("demo"), false);
    const location = projectConfigLocation(repo, env, { home: root });
    assert.equal(location.reserved, true);
    assert.equal(location.path, join(configDir, "projects", "wiki", "config.yml"));
    assert.equal(existsSync(legacyUserProjectConfigPath(configDir, "wiki")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a legacy layout migrates on contact and leaves the wiki directory alone", () => {
  const { root, repo, configDir, env } = fixture("demo");
  try {
    mkdirSync(configDir, { recursive: true });
    mkdirSync(join(configDir, "wiki"));
    writeFileSync(join(configDir, "wiki", "note.md"), "obsidian");
    mkdirSync(join(configDir, "demo"));
    writeFileSync(join(configDir, "demo", "config.yml"), "tracker: linear\n");
    const location = projectConfigLocation(repo, env, { home: root });
    assert.equal(location.path, join(configDir, "projects", "demo", "config.yml"));
    assert.equal(
      readFileSync(join(configDir, "projects", "demo", "config.yml"), "utf8"),
      "tracker: linear\n",
    );
    assert.equal(existsSync(join(configDir, "demo")), false);
    assert.equal(readFileSync(join(configDir, "wiki", "note.md"), "utf8"), "obsidian");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the legacy sweep migrates every project directory and reports the moves", () => {
  const { root, configDir, env } = fixture("demo");
  try {
    mkdirSync(configDir, { recursive: true });
    mkdirSync(join(configDir, "one"));
    writeFileSync(join(configDir, "one", "config.yml"), "tracker: github\n");
    mkdirSync(join(configDir, "two"));
    writeFileSync(join(configDir, "two", "config.yml"), "tracker: github\n");
    mkdirSync(join(configDir, "wiki"));
    writeFileSync(join(configDir, "wiki", "note.md"), "obsidian");
    mkdirSync(join(configDir, "no-config"));
    const moved = migrateLegacyProjectConfigs(configDir);
    assert.equal(moved.length, 2);
    assert.equal(existsSync(join(configDir, "projects", "one", "config.yml")), true);
    assert.equal(existsSync(join(configDir, "projects", "two", "config.yml")), true);
    assert.equal(existsSync(join(configDir, "wiki", "note.md")), true);
    assert.equal(existsSync(join(configDir, "no-config")), true);
    // idempotent
    assert.equal(migrateLegacyProjectConfigs(configDir).length, 0);
    void env;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
