import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
    assert.equal(isReservedConfigSlug("private-terms"), true);
    assert.equal(isReservedConfigSlug("extensions"), true);
    assert.equal(isReservedConfigSlug("demo"), false);
    const location = projectConfigLocation(repo, env, { home: root });
    assert.equal(location.reserved, true);
    assert.equal(location.path, join(configDir, "projects", "wiki", "config.yml"));
    assert.equal(existsSync(legacyUserProjectConfigPath(configDir, "wiki")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the sweep never moves the extensions directory, even one that holds a config.yml", () => {
  const { root, configDir } = fixture("demo");
  try {
    mkdirSync(join(configDir, "extensions", "house-rules"), { recursive: true });
    writeFileSync(join(configDir, "extensions", "config.yml"), "tracker: linear\n");
    assert.deepEqual(migrateLegacyProjectConfigs(configDir), []);
    assert.equal(existsSync(join(configDir, "extensions", "house-rules")), true);
    assert.equal(existsSync(join(configDir, "projects", "extensions")), false);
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

const FAKE_TOKEN = "fakesecret123";
const TOKEN_REMOTE = `https://${FAKE_TOKEN}@github.com/acme/app.git`;
const LEGACY_SLUG = `${FAKE_TOKEN}@github-com-acme-app`;
const NEW_SLUG = "github-com-acme-app";

function remoteFixture(): { root: string; repo: string; configDir: string; env: NodeJS.ProcessEnv } {
  const root = mkdtempSync(join(tmpdir(), "nerdway-slug-move-"));
  const repo = join(root, "repo");
  const configDir = join(root, "config");
  mkdirSync(repo);
  return { root, repo, configDir, env: { NERDWAY_CONFIG_DIR: configDir } };
}

function writeConfig(dir: string, text: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "config.yml"), text);
}

test("a config under the old slug moves to the new slug on first contact, sidecar included", () => {
  const { root, repo, configDir, env } = remoteFixture();
  try {
    const legacyDir = join(configDir, "projects", LEGACY_SLUG);
    writeConfig(legacyDir, "tracker: github\n");
    writeFileSync(join(legacyDir, "legacy-platform.resolved"), "keep-user\n");
    const location = projectConfigLocation(repo, env, { home: root, gitRemote: () => TOKEN_REMOTE });
    assert.deepEqual(location, {
      strategy: "user",
      path: join(configDir, "projects", NEW_SLUG, "config.yml"),
      configDir,
      slug: NEW_SLUG,
    });
    assert.equal(readFileSync(location.path, "utf8"), "tracker: github\n");
    assert.equal(readFileSync(join(configDir, "projects", NEW_SLUG, "legacy-platform.resolved"), "utf8"), "keep-user\n");
    assert.equal(existsSync(legacyDir), false);
    assert.equal(JSON.stringify(location).includes(FAKE_TOKEN), false);
    // a second contact changes nothing
    assert.deepEqual(projectConfigLocation(repo, env, { home: root, gitRemote: () => TOKEN_REMOTE }), location);
    assert.deepEqual(readdirSync(join(configDir, "projects")), [NEW_SLUG]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a config under the old slug in the pre-0.90 place moves to the new slug", () => {
  const { root, repo, configDir, env } = remoteFixture();
  try {
    writeConfig(join(configDir, LEGACY_SLUG), "tracker: linear\n");
    const location = projectConfigLocation(repo, env, { home: root, gitRemote: () => TOKEN_REMOTE });
    assert.equal(location.path, join(configDir, "projects", NEW_SLUG, "config.yml"));
    assert.equal(readFileSync(location.path, "utf8"), "tracker: linear\n");
    assert.equal(existsSync(join(configDir, LEGACY_SLUG)), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an existing config under the new slug wins and the old directory is left alone", () => {
  const { root, repo, configDir, env } = remoteFixture();
  try {
    writeConfig(join(configDir, "projects", LEGACY_SLUG), "tracker: linear\n");
    writeConfig(join(configDir, "projects", NEW_SLUG), "tracker: github\n");
    const location = projectConfigLocation(repo, env, { home: root, gitRemote: () => TOKEN_REMOTE });
    assert.equal(readFileSync(location.path, "utf8"), "tracker: github\n");
    assert.equal(readFileSync(join(configDir, "projects", LEGACY_SLUG, "config.yml"), "utf8"), "tracker: linear\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a .nerdbrain-slug file keeps its slug and moves nothing", () => {
  const { root, repo, configDir, env } = remoteFixture();
  try {
    writeFileSync(join(repo, ".nerdbrain-slug"), "pinned\n");
    writeConfig(join(configDir, "projects", LEGACY_SLUG), "tracker: linear\n");
    const location = projectConfigLocation(repo, env, { home: root, gitRemote: () => TOKEN_REMOTE });
    assert.equal(location.slug, "pinned");
    assert.equal(existsSync(location.path), false);
    assert.equal(existsSync(join(configDir, "projects", LEGACY_SLUG, "config.yml")), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an old slug that is reserved or not a single path segment is never touched", () => {
  const { root, repo, configDir, env } = remoteFixture();
  try {
    // the old rule gave `wiki` for this remote, the new one `git-wiki`
    writeConfig(join(configDir, "wiki"), "tracker: linear\n");
    writeConfig(join(configDir, "projects", "wiki"), "tracker: linear\n");
    const reserved = projectConfigLocation(repo, env, { home: root, gitRemote: () => "git@wiki" });
    assert.equal(reserved.slug, "git-wiki");
    assert.equal(existsSync(reserved.path), false);
    assert.equal(existsSync(join(configDir, "wiki", "config.yml")), true);
    assert.equal(existsSync(join(configDir, "projects", "wiki", "config.yml")), true);

    // the old rule kept the backslashes of a Windows path: `c-\x\demo`
    const nested = join(configDir, "projects", "c-\\x\\demo");
    writeConfig(nested, "tracker: linear\n");
    const unsafe = projectConfigLocation(repo, env, { home: root, gitRemote: () => "C:\\x\\demo" });
    assert.equal(unsafe.slug, "c--x-demo");
    assert.equal(existsSync(unsafe.path), false);
    assert.equal(existsSync(join(nested, "config.yml")), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
