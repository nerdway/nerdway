import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { mergePlatformConfigs, migrateLegacyPlatform, moveProjectConfig, readPlatformConfig, resolveConfigDir, resolveSlug, resolveVault, writePlatformConfig } from "./nerdway-config.ts";
import { prCollapseDetails, type PlatformVocabulary } from "../types/platform-config.ts";
import { parseConfig } from "./yaml.ts";

test("slug comes from the slug file, else the remote, else the directory name", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-slug-"));
  try {
    const project = join(root, "My Project");
    mkdirSync(project);
    writeFileSync(join(project, ".nerdbrain-slug"), "Git Hub/Slug!!!\nsecond\n");
    assert.equal(resolveSlug(project), "itublug");

    rmSync(join(project, ".nerdbrain-slug"));
    writeFileSync(join(root, "aliases"), "github.com=gh\n");
    assert.equal(
      resolveSlug(project, { aliasesPath: join(root, "aliases"), gitRemote: () => "git@github.com:nerdway/Plugin.git" }),
      "gh-nerdway-plugin",
    );

    assert.equal(resolveSlug(project, { gitRemote: () => "" }), "myproject");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("session-start and the config share one slug function", async () => {
  const session = await import("../../hooks/session-start.ts");
  const root = mkdtempSync(join(tmpdir(), "nerdway-shared-slug-"));
  try {
    const project = join(root, "demo");
    mkdirSync(project);
    writeFileSync(join(project, ".nerdbrain-slug"), "shared-slug\n");
    const slug = resolveSlug(project);
    assert.equal(slug, "shared-slug");
    const output = session.renderSession({
      vault: join(root, "vault"),
      aliasesPath: join(root, "aliases"),
      killSwitchPath: join(root, "kill"),
      budget: 8192,
      projectDir: project,
      gitRemote: () => "should-not-run",
    });
    assert.equal(output.includes("slug: `shared-slug`"), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("session-start and the config share one slug for a remote with a token", async () => {
  const session = await import("../../hooks/session-start.ts");
  const root = mkdtempSync(join(tmpdir(), "nerdway-shared-remote-slug-"));
  try {
    const project = join(root, "demo");
    mkdirSync(project);
    const gitRemote = () => "https://x-access-token:fakesecret123@github.com/acme/app.git";
    assert.equal(resolveSlug(project, { gitRemote }), "github-com-acme-app");
    const output = session.renderSession({
      vault: join(root, "vault"),
      aliasesPath: join(root, "aliases"),
      killSwitchPath: join(root, "kill"),
      budget: 8192,
      projectDir: project,
      gitRemote,
    });
    assert.equal(output.includes("slug: `github-com-acme-app`"), true);
    assert.equal(output.includes("fakesecret123"), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveConfigDir prefers NERDWAY_CONFIG_DIR over every other source", () => {
  const override = join("/custom", "nerdway-config");
  assert.equal(
    resolveConfigDir({ NERDWAY_CONFIG_DIR: override, XDG_CONFIG_HOME: "/xdg", APPDATA: "C:\\AppData" }, "linux", "/home/dev"),
    override,
  );
  assert.equal(
    resolveConfigDir({ NERDWAY_CONFIG_DIR: override, XDG_CONFIG_HOME: "/xdg", APPDATA: "C:\\AppData" }, "win32", "C:\\Users\\dev"),
    override,
  );
  assert.equal(
    resolveConfigDir({ NERDWAY_CONFIG_DIR: "  /tmp/nerdway  ", XDG_CONFIG_HOME: "/xdg" }, "darwin", "/Users/dev"),
    "/tmp/nerdway",
  );
});

test("resolveConfigDir uses XDG_CONFIG_HOME/nerdway when the override is unset", () => {
  assert.equal(
    resolveConfigDir({ XDG_CONFIG_HOME: "/xdg/config", APPDATA: "C:\\AppData" }, "linux", "/home/dev"),
    join("/xdg/config", "nerdway"),
  );
  assert.equal(
    resolveConfigDir({ XDG_CONFIG_HOME: "/xdg/config", APPDATA: "C:\\AppData" }, "win32", "C:\\Users\\dev"),
    join("/xdg/config", "nerdway"),
  );
});

test("resolveConfigDir uses ~/.config/nerdway on Linux and macOS without XDG", () => {
  assert.equal(resolveConfigDir({}, "linux", "/home/dev"), join("/home/dev", ".config", "nerdway"));
  assert.equal(resolveConfigDir({}, "darwin", "/Users/dev"), join("/Users/dev", ".config", "nerdway"));
});

test("resolveConfigDir uses %APPDATA%\\nerdway on Windows without XDG", () => {
  assert.equal(
    resolveConfigDir({ APPDATA: "C:\\Users\\dev\\AppData\\Roaming" }, "win32", "C:\\Users\\dev"),
    join("C:\\Users\\dev\\AppData\\Roaming", "nerdway"),
  );
});

test("resolveConfigDir ignores an empty NERDWAY_CONFIG_DIR and an empty XDG_CONFIG_HOME", () => {
  assert.equal(
    resolveConfigDir({ NERDWAY_CONFIG_DIR: "   ", XDG_CONFIG_HOME: "", APPDATA: "C:\\AppData" }, "win32", "C:\\Users\\dev"),
    join("C:\\AppData", "nerdway"),
  );
  assert.equal(resolveConfigDir({ NERDWAY_CONFIG_DIR: "", XDG_CONFIG_HOME: "  " }, "linux", "/home/dev"), join("/home/dev", ".config", "nerdway"));
});

const vocabulary: PlatformVocabulary = {
  trackers: ["linear", "github", "none"],
  vcs: ["github", "gitlab"],
  strategies: ["native", "label", "comment"],
  phases: ["backlog", "todo", "in-progress", "in-review", "done"],
};

const adapters = new Map<string, string>();

function configEnv(root: string): { env: NodeJS.ProcessEnv; repo: string; configDir: string } {
  const repo = join(root, "repo");
  mkdirSync(repo);
  const configDir = join(root, "config");
  mkdirSync(configDir);
  return { env: { NERDWAY_CONFIG_DIR: configDir }, repo, configDir };
}

function optionsOf(repo: string, extra: { gitRemote?: (dir: string) => string } = {}) {
  return {
    vocabulary,
    trackerAdapters: adapters,
    gitRemote: extra.gitRemote ?? (() => ""),
    home: repo,
    platform: "linux" as const,
  };
}

function readOf(repo: string, env: NodeJS.ProcessEnv, extra: { gitRemote?: (dir: string) => string } = {}) {
  return readPlatformConfig(repo, env, optionsOf(repo, extra));
}

function writeOf(
  repo: string,
  env: NodeJS.ProcessEnv,
  input: Record<string, unknown>,
  extra: { defaults?: boolean; keys?: string[] } = {},
) {
  return writePlatformConfig(repo, env, input, { ...optionsOf(repo), ...extra });
}

const LEGACY = "## Platform\n\n```yaml\ntracker: github\nvcs: github\ngithub:\n  owner: nerdway\n  repo: nerdway\n```\n";

test("mergePlatformConfigs: a project key replaces the default key whole; missing keys come from defaults", () => {
  const defaults = {
    tracker: "linear",
    vcs: "github",
    linear: { team: "DEMO", project: "uuid" },
    github: { owner: "acme", repo: "app" },
  };
  const project = {
    tracker: "github",
    github: { owner: "nerdway", repo: "nerdway" },
    statuses: { strategy: "label", map: { todo: "status::todo" } },
  };
  assert.deepEqual(mergePlatformConfigs(defaults, project), {
    tracker: "github",
    vcs: "github",
    linear: { team: "DEMO", project: "uuid" },
    github: { owner: "nerdway", repo: "nerdway" },
    statuses: { strategy: "label", map: { todo: "status::todo" } },
  });
});

test("mergePlatformConfigs: skill_extensions merges entry by entry, as readSection does", () => {
  assert.deepEqual(
    mergePlatformConfigs({ tracker: "github", skill_extensions: { "house-rules": false, extra: true } }, { skill_extensions: { "house-rules": true } }),
    { tracker: "github", skill_extensions: { "house-rules": true, extra: true } },
  );
});

test("resolves from user config", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-read-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "config.yml"), "tracker: linear\nvcs: github\nlinear:\n  team: DEMO\n");
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), "tracker: github\nvcs: github\ngithub:\n  owner: nerdway\n  repo: nerdway\n");
    const read = readOf(repo, env);
    assert.equal(read.status, "found");
    if (read.status !== "found") return;
    assert.deepEqual(read.value, {
      tracker: "github",
      vcs: "github",
      linear: { team: "DEMO" },
      github: { owner: "nerdway", repo: "nerdway" },
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("readPlatformConfig: no config files is absent", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-absent-"));
  try {
    const { env, repo } = configEnv(root);
    const read = readOf(repo, env);
    assert.equal(read.status, "absent");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("readPlatformConfig: a broken project file is invalid", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-invalid-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), "tracker: basecamp\nvcs: github\n");
    const read = readOf(repo, env);
    assert.equal(read.status, "invalid");
    assert.match(read.errors[0], /basecamp/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function resolvedSidecar(configDir: string, slug = "repo"): string {
  return join(configDir, "projects", slug, "legacy-platform.resolved");
}

test("clear-case migration writes, reads back, and leaves CLAUDE.md byte-identical", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-migrate-clear-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    const original = `# Repo\n\nKeep this.\n\n${LEGACY}\n## Other\n\nbody\n`;
    writeFileSync(join(repo, "CLAUDE.md"), original);
    const result = migrateLegacyPlatform(repo, env, optionsOf(repo));
    assert.equal(result.status, "migrated");
    if (result.status !== "migrated") return;
    assert.equal(existsSync(join(configDir, "projects", "repo", "config.yml")), true);
    assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), original);
    const read = readOf(repo, env);
    assert.equal(read.status, "found");
    if (read.status !== "found") return;
    assert.deepEqual(read.value, { tracker: "github", vcs: "github", github: { owner: "nerdway", repo: "nerdway" } });
    const second = migrateLegacyPlatform(repo, env, optionsOf(repo));
    assert.equal(second.status, "stale");
    if (second.status !== "stale") return;
    assert.equal(second.path, result.path);
    assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), original);
    assert.equal(existsSync(resolvedSidecar(configDir)), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("clear-case migration leaves a section-only CLAUDE.md byte-identical", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-migrate-keep-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(repo, "CLAUDE.md"), LEGACY);
    const result = migrateLegacyPlatform(repo, env, optionsOf(repo));
    assert.equal(result.status, "migrated");
    assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), LEGACY);
    assert.equal(existsSync(join(configDir, "projects", "repo", "config.yml")), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("conflict when the project config differs writes nothing and reports", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-migrate-conflict-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), "tracker: github\nvcs: github\ngithub:\n  owner: acme\n  repo: app\n");
    writeFileSync(join(repo, "CLAUDE.md"), LEGACY);
    const result = migrateLegacyPlatform(repo, env, optionsOf(repo));
    assert.equal(result.status, "conflict");
    assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), LEGACY);
    assert.equal(existsSync(resolvedSidecar(configDir)), false);
    const read = readOf(repo, env);
    assert.equal(read.status, "migration-needed");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an unreadable legacy section that names tracker writes nothing and reports", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-migrate-bad-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    const broken = "## Platform\n\n```yaml\ntracker: basecamp\nvcs: github\n```\n";
    writeFileSync(join(repo, "CLAUDE.md"), broken);
    const result = migrateLegacyPlatform(repo, env, optionsOf(repo));
    assert.equal(result.status, "conflict");
    if (result.status !== "conflict") return;
    assert.match(result.errors[0], /basecamp/);
    assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), broken);
    assert.equal(existsSync(join(configDir, "projects")), false);
    assert.equal(readOf(repo, env).status, "migration-needed");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const FOREIGN_SECTIONS: Record<string, string> = {
  "prose only": "# App\n\n## Platform\n\nWe target iOS 17+ and Android 14+.\n",
  "a yaml block without tracker or vcs": "# App\n\n## Platform\n\n```yaml\nios: 17\nandroid: 14\n```\n",
};

test("a ## Platform section that is not a nerdway config is left alone: nothing migrates, nothing is written", () => {
  for (const [name, markdown] of Object.entries(FOREIGN_SECTIONS)) {
    const root = mkdtempSync(join(tmpdir(), "nerdway-migrate-foreign-"));
    try {
      const { env, repo, configDir } = configEnv(root);
      writeFileSync(join(repo, "CLAUDE.md"), markdown);
      assert.deepEqual(migrateLegacyPlatform(repo, env, optionsOf(repo)), { status: "unchanged" }, name);
      assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), markdown, name);
      assert.equal(existsSync(join(configDir, "projects")), false, name);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("readPlatformConfig: a ## Platform section that is not a nerdway config never hides the store", () => {
  for (const [name, markdown] of Object.entries(FOREIGN_SECTIONS)) {
    const root = mkdtempSync(join(tmpdir(), "nerdway-read-foreign-"));
    try {
      const { env, repo, configDir } = configEnv(root);
      writeFileSync(join(repo, "CLAUDE.md"), markdown);
      assert.deepEqual(readOf(repo, env), { status: "absent", errors: ["no platform config"], notices: [] }, name);
      mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
      writeFileSync(join(configDir, "projects", "repo", "config.yml"), "tracker: github\nvcs: github\ngithub:\n  owner: acme\n  repo: app\n");
      assert.deepEqual(
        readOf(repo, env),
        { status: "found", value: { tracker: "github", vcs: "github", github: { owner: "acme", repo: "app" } }, errors: [], notices: [] },
        name,
      );
      assert.equal(existsSync(resolvedSidecar(configDir)), false, name);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("an ambiguous slug writes nothing and reports", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-migrate-slug-"));
  try {
    const { env, repo } = configEnv(root);
    writeFileSync(join(repo, ".nerdbrain-slug"), "!!!\n");
    writeFileSync(join(repo, "CLAUDE.md"), LEGACY);
    const result = migrateLegacyPlatform(repo, env, optionsOf(repo));
    assert.equal(result.status, "conflict");
    assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), LEGACY);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--resolve keep-user, take-repo and merge write a fingerprint and leave CLAUDE.md untouched", () => {
  const cases = [
    {
      choice: "keep-user" as const,
      owner: "acme",
      next: "stale-differs" as const,
    },
    {
      choice: "take-repo" as const,
      owner: "nerdway",
      next: "stale" as const,
    },
    {
      choice: "merge" as const,
      owner: "acme",
      next: "stale-differs" as const,
    },
  ];
  for (const item of cases) {
    const root = mkdtempSync(join(tmpdir(), `nerdway-resolve-${item.choice}-`));
    try {
      const { env, repo, configDir } = configEnv(root);
      mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
      const userConfig = "tracker: github\nvcs: github\ngithub:\n  owner: acme\n  repo: app\n";
      writeFileSync(join(configDir, "projects", "repo", "config.yml"), userConfig);
      writeFileSync(join(repo, "CLAUDE.md"), LEGACY);
      const result = migrateLegacyPlatform(repo, env, { ...optionsOf(repo), resolve: item.choice });
      assert.equal(result.status, item.next, item.choice);
      assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), LEGACY, item.choice);
      const sidecar = readFileSync(resolvedSidecar(configDir), "utf8").trim();
      assert.match(sidecar, /^[0-9a-f]{64}$/, item.choice);
      const read = readOf(repo, env);
      assert.equal(read.status, "found", item.choice);
      if (read.status !== "found") return;
      assert.equal((read.value.github as { owner: string }).owner, item.owner, item.choice);
      const again = migrateLegacyPlatform(repo, env, optionsOf(repo));
      assert.equal(again.status, item.next, `${item.choice} next run`);
      assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), LEGACY, `${item.choice} next CLAUDE.md`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("editing the leftover section after --resolve asks again", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-resolve-reedit-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), "tracker: github\nvcs: github\ngithub:\n  owner: acme\n  repo: app\n");
    writeFileSync(join(repo, "CLAUDE.md"), LEGACY);
    const resolved = migrateLegacyPlatform(repo, env, { ...optionsOf(repo), resolve: "keep-user" });
    assert.equal(resolved.status, "stale-differs");
    const edited = "## Platform\n\n```yaml\ntracker: github\nvcs: github\ngithub:\n  owner: other\n  repo: nerdway\n```\n";
    writeFileSync(join(repo, "CLAUDE.md"), edited);
    const again = migrateLegacyPlatform(repo, env, optionsOf(repo));
    assert.equal(again.status, "conflict");
    assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), edited);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an unreadable resolution fingerprint treats a difference as unresolved", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-resolve-bad-fp-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), "tracker: github\nvcs: github\ngithub:\n  owner: acme\n  repo: app\n");
    writeFileSync(join(repo, "CLAUDE.md"), LEGACY);
    writeFileSync(resolvedSidecar(configDir), "not-a-fingerprint\n");
    const result = migrateLegacyPlatform(repo, env, optionsOf(repo));
    assert.equal(result.status, "conflict");
    assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), LEGACY);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("readPlatformConfig: defaults apply when the project file omits a key", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-defaults-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "config.yml"), "tracker: github\nvcs: github\ngithub:\n  owner: acme\n  repo: app\n");
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), "vcs: gitlab\n");
    const read = readOf(repo, env);
    assert.equal(read.status, "found");
    if (read.status !== "found") return;
    assert.equal(read.value.tracker, "github");
    assert.equal(read.value.vcs, "gitlab");
    assert.deepEqual(read.value.github, { owner: "acme", repo: "app" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function vaultOf(repo: string, env: NodeJS.ProcessEnv, extra: { home?: string; platform?: NodeJS.Platform; cwd?: string } = {}) {
  return resolveVault(repo, env, { home: extra.home ?? repo, platform: extra.platform ?? "linux", gitRemote: () => "", ...extra });
}

test("resolveVault: NERDWAY_WIKI wins over NERDBRAIN_VAULT, config and the default", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-env-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  path: /from-defaults\n");
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), "wiki:\n  path: /from-project\n");
    const wiki = join(root, "from-env");
    mkdirSync(wiki);
    const result = vaultOf(repo, { ...env, NERDWAY_WIKI: wiki, NERDBRAIN_VAULT: join(root, "legacy") });
    assert.equal(result.status, "ok");
    if (result.status !== "ok") return;
    assert.equal(result.path, wiki);
    assert.equal(result.source, "env");
    assert.equal(result.exists, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault: NERDBRAIN_VAULT is the legacy env after NERDWAY_WIKI", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-legacy-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  path: /from-defaults\n");
    const legacy = join(root, "legacy-vault");
    const result = vaultOf(repo, { ...env, NERDBRAIN_VAULT: legacy });
    assert.equal(result.status, "ok");
    if (result.status !== "ok") return;
    assert.equal(result.path, legacy);
    assert.equal(result.source, "env");
    assert.equal(result.exists, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault: project wiki.path wins over defaults and the implicit default", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-project-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  path: /from-defaults\n");
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), "wiki:\n  path: /from-project\n");
    const result = vaultOf(repo, env);
    assert.equal(result.status, "ok");
    if (result.status !== "ok") return;
    assert.equal(result.path, resolve("/from-project"));
    assert.equal(result.source, "project");
    assert.equal(result.exists, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault: defaults wiki.path wins over the implicit default", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-defaults-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  path: /from-defaults\n");
    const result = vaultOf(repo, env);
    assert.equal(result.status, "ok");
    if (result.status !== "ok") return;
    assert.equal(result.path, resolve("/from-defaults"));
    assert.equal(result.source, "defaults");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault: implicit default is <configDir>/wiki and is not created", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-default-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    const result = vaultOf(repo, env);
    assert.equal(result.status, "ok");
    if (result.status !== "ok") return;
    assert.equal(result.path, join(configDir, "wiki"));
    assert.equal(result.source, "default");
    assert.equal(result.exists, false);
    assert.equal(existsSync(join(configDir, "wiki")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault: expands ~ in wiki.path against home", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-tilde-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  path: ~/obsidian/custom\n");
    const home = join(root, "home");
    const result = vaultOf(repo, env, { home });
    assert.equal(result.status, "ok");
    if (result.status !== "ok") return;
    assert.equal(result.path, join(home, "obsidian", "custom"));
    assert.equal(result.source, "defaults");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault: a relative wiki.path is resolved against configDir", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-rel-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  path: notes/wiki\n");
    const result = vaultOf(repo, env);
    assert.equal(result.status, "ok");
    if (result.status !== "ok") return;
    assert.equal(result.path, join(configDir, "notes", "wiki"));
    assert.equal(result.source, "defaults");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault: a non-string wiki.path is invalid", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-type-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  path:\n    nested: x\n");
    const result = vaultOf(repo, env);
    assert.equal(result.status, "invalid");
    if (result.status !== "invalid") return;
    assert.match(result.errors[0], /wiki\.path: expected string/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault: wiki as a scalar is invalid", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-wiki-scalar-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "wiki: /tmp/wiki\n");
    const result = vaultOf(repo, env);
    assert.equal(result.status, "invalid");
    if (result.status !== "invalid") return;
    assert.match(result.errors[0], /wiki: expected object/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault: default on Windows is %APPDATA%\\nerdway\\wiki", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-win-"));
  try {
    const repo = join(root, "repo");
    mkdirSync(repo);
    const appdata = join(root, "AppData", "Roaming");
    const result = vaultOf(
      repo,
      { APPDATA: appdata },
      { platform: "win32", home: join(root, "Users", "dev") },
    );
    assert.equal(result.status, "ok");
    if (result.status !== "ok") return;
    assert.equal(result.path, join(appdata, "nerdway", "wiki"));
    assert.equal(result.source, "default");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault: empty NERDWAY_WIKI falls through to the next source", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-empty-env-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  path: /from-defaults\n");
    const result = vaultOf(repo, { ...env, NERDWAY_WIKI: "  ", NERDBRAIN_VAULT: "" });
    assert.equal(result.status, "ok");
    if (result.status !== "ok") return;
    assert.equal(result.path, resolve("/from-defaults"));
    assert.equal(result.source, "defaults");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const PLATFORM = {
  tracker: "github",
  vcs: "github",
  github: { owner: "nerdway", repo: "nerdway" },
};

test("readPlatformConfig: defaults with only wiki and no overlay are absent", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-wiki-only-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  path: /from-defaults\n");
    const read = readOf(repo, env);
    assert.equal(read.status, "absent");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("readPlatformConfig: defaults with only pr and no overlay are absent", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-pr-only-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "pr:\n  collapse_details: false\n");
    const read = readOf(repo, env);
    assert.equal(read.status, "absent");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("readPlatformConfig: wiki and pr defaults plus a valid overlay are found and still resolve", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-wiki-pr-overlay-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  path: /from-defaults\npr:\n  collapse_details: false\n");
    writeFileSync(
      join(configDir, "projects", "repo", "config.yml"),
      "tracker: github\nvcs: github\ngithub:\n  owner: nerdway\n  repo: nerdway\n",
    );
    const read = readOf(repo, env);
    assert.equal(read.status, "found");
    if (read.status !== "found") return;
    assert.deepEqual(read.value.wiki, { path: "/from-defaults" });
    assert.deepEqual(read.value.pr, { collapse_details: false });
    assert.equal(read.value.tracker, "github");
    assert.equal(prCollapseDetails(read.value), false);
    const vault = vaultOf(repo, env);
    assert.equal(vault.status, "ok");
    if (vault.status !== "ok") return;
    assert.equal(vault.path, resolve("/from-defaults"));
    assert.equal(vault.source, "defaults");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("readPlatformConfig: defaults with tracker and no vcs are still invalid", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-partial-platform-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "tracker: github\n");
    const read = readOf(repo, env);
    assert.equal(read.status, "invalid");
    assert.match(read.errors.join("\n"), /vcs/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("writePlatformConfig: a project slug that resolves to extensions is refused with every reserved name", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-write-reserved-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(repo, ".nerdbrain-slug"), "extensions\n");
    const written = writeOf(repo, env, PLATFORM, { keys: ["tracker", "vcs"] });
    assert.equal(written.status, "invalid");
    if (written.status === "invalid") {
      assert.match(written.errors.join("\n"), /project slug "extensions" is reserved \(wiki, projects, private-terms, extensions\)/);
    }
    assert.equal(existsSync(join(configDir, "projects", "extensions")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("writePlatformConfig: rewriting defaults keeps wiki.path", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-write-keep-wiki-defaults-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  path: /from-defaults\n");
    const written = writeOf(repo, env, PLATFORM, { defaults: true });
    assert.equal(written.status, "ok");
    const value = parseConfig(readFileSync(join(configDir, "config.yml"), "utf8")).value;
    assert.deepEqual(value?.wiki, { path: "/from-defaults" });
    assert.equal(value?.tracker, "github");
    assert.equal(value?.vcs, "github");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("writePlatformConfig: rewriting a project overlay keeps wiki.path", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-write-keep-wiki-project-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), "wiki:\n  path: /from-project\n");
    const written = writeOf(repo, env, PLATFORM);
    assert.equal(written.status, "ok");
    const value = parseConfig(readFileSync(join(configDir, "projects", "repo", "config.yml"), "utf8")).value;
    assert.deepEqual(value?.wiki, { path: "/from-project" });
    assert.equal(value?.tracker, "github");
    assert.equal(value?.vcs, "github");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("readPlatformConfig: a file with only an unknown section is absent and reports a notice", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-unknown-only-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "custom:\n  token: x\n");
    const read = readOf(repo, env);
    assert.equal(read.status, "absent");
    assert.ok(read.notices?.some((notice) => /unknown section custom/.test(notice)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("readPlatformConfig: unknown sections on a valid platform are notices, never errors", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-unknown-found-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(
      join(configDir, "projects", "repo", "config.yml"),
      "tracker: github\nvcs: github\ngithub:\n  owner: nerdway\n  repo: nerdway\ncustom:\n  token: x\n",
    );
    const read = readOf(repo, env);
    assert.equal(read.status, "found");
    if (read.status !== "found") return;
    assert.deepEqual(read.value.custom, { token: "x" });
    assert.equal(read.errors.length, 0);
    assert.ok(read.notices.some((notice) => /unknown section custom/.test(notice)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("readPlatformConfig: unregistered extensions.id is preserved with a notice", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-ext-unreg-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(
      join(configDir, "projects", "repo", "config.yml"),
      "tracker: github\nvcs: github\ngithub:\n  owner: nerdway\n  repo: nerdway\nextensions:\n  demo:\n    enabled: true\n",
    );
    const read = readOf(repo, env);
    assert.equal(read.status, "found");
    if (read.status !== "found") return;
    assert.deepEqual((read.value.extensions as { demo: unknown }).demo, { enabled: true });
    assert.equal(read.errors.length, 0);
    assert.ok(read.notices.some((notice) => /extensions\.demo: no section registered/.test(notice)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("readPlatformConfig: a non-map extensions value is an error", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-ext-scalar-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "tracker: github\nvcs: github\ngithub:\n  owner: nerdway\n  repo: nerdway\nextensions: yes\n");
    const read = readOf(repo, env);
    assert.equal(read.status, "invalid");
    assert.match(read.errors.join("\n"), /extensions must be a map/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("writePlatformConfig: a commented wiki.path-only defaults file keeps comments and wiki", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-write-commented-wiki-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "# vault lives here\nwiki:\n  path: /from-defaults # keep\n");
    const written = writeOf(repo, env, PLATFORM, { defaults: true });
    assert.equal(written.status, "ok");
    const text = readFileSync(join(configDir, "config.yml"), "utf8");
    assert.match(text, /# vault lives here/);
    assert.match(text, /path: \/from-defaults # keep/);
    const value = parseConfig(text).value;
    assert.deepEqual(value?.wiki, { path: "/from-defaults" });
    assert.equal(value?.tracker, "github");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("writePlatformConfig: rewriting platform keys keeps comments and unknown sections", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-write-keep-unknown-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    const original = "# keep me\ntracker: github\nvcs: github\ngithub:\n  owner: acme\n  repo: app\ncustom:\n  token: x\n";
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), original);
    const written = writeOf(repo, env, PLATFORM);
    assert.equal(written.status, "ok");
    const text = readFileSync(join(configDir, "projects", "repo", "config.yml"), "utf8");
    assert.match(text, /# keep me/);
    assert.match(text, /custom:\n  token: x/);
    const value = parseConfig(text).value;
    assert.deepEqual(value?.custom, { token: "x" });
    assert.deepEqual(value?.github, { owner: "nerdway", repo: "nerdway" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


test("resolveVault: an existing directory on a workstation is the live wiki, for every source and without .obsidian", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-live-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(configDir, "wiki"));
    const fromDefault = vaultOf(repo, { ...env, NERDWAY_MACHINE: "workstation" });
    assert.equal(fromDefault.status, "ok");
    if (fromDefault.status !== "ok") return;
    assert.equal(fromDefault.source, "default");
    assert.equal(fromDefault.live, true);
    assert.equal(fromDefault.machine, "workstation");
    assert.equal(fromDefault.reason, "workstation");
    const plain = join(root, "plain-wiki");
    mkdirSync(plain);
    const fromEnv = vaultOf(repo, { ...env, NERDWAY_MACHINE: "workstation", NERDWAY_WIKI: plain });
    assert.equal(fromEnv.status === "ok" && fromEnv.live, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault: a directory on a remote machine is never live, even as a full copy", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-remote-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(configDir, "wiki", ".obsidian"), { recursive: true });
    for (const extra of [{ NERDWAY_MACHINE: "remote" }, { CLAUDE_CODE_REMOTE: "true" }, { NERDWAY_HOST: "grok-bot" }]) {
      const result = vaultOf(repo, { ...env, ...extra });
      assert.equal(result.status, "ok");
      if (result.status !== "ok") return;
      assert.equal(result.exists, true);
      assert.equal(result.live, false, JSON.stringify(extra));
      assert.equal(result.machine, "remote");
      assert.equal(result.reason, "remote");
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault: a missing directory is not live; the host option feeds the machine probe", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-missing-"));
  try {
    const { env, repo } = configEnv(root);
    const missing = vaultOf(repo, { ...env, NERDWAY_MACHINE: "workstation" });
    assert.equal(missing.status === "ok" && missing.live, false);
    assert.equal(missing.status === "ok" && missing.reason, "missing");
    const chat = resolveVault(repo, env, { home: repo, platform: "linux", gitRemote: () => "", host: "grok-bot" });
    assert.equal(chat.status === "ok" && chat.machine, "remote");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault: the connector is null until env or wiki.connector names one, env first, then project, then defaults", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-connector-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    const unset = vaultOf(repo, env);
    assert.equal(unset.status === "ok" && unset.connector, null);
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  connector: notes\n");
    const fromDefaults = vaultOf(repo, env);
    assert.equal(fromDefaults.status === "ok" && fromDefaults.connector, "notes");
    assert.equal(fromDefaults.status === "ok" && fromDefaults.source, "default");
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), "wiki:\n  connector: team-vault\n");
    const fromProject = vaultOf(repo, env);
    assert.equal(fromProject.status === "ok" && fromProject.connector, "team-vault");
    const fromEnv = vaultOf(repo, { ...env, NERDWAY_WIKI_CONNECTOR: " second-brain " });
    assert.equal(fromEnv.status === "ok" && fromEnv.connector, "second-brain");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault: the wiki is off on a bare machine and each trigger alone turns it on", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-enabled-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    const bare = vaultOf(repo, env);
    assert.equal(bare.status === "ok" && bare.enabled, false);
    for (const extra of [{ NERDWAY_WIKI: join(root, "w") }, { NERDBRAIN_VAULT: join(root, "w") }, { NERDWAY_WIKI_CONNECTOR: "notes" }]) {
      const result = vaultOf(repo, { ...env, ...extra });
      assert.equal(result.status === "ok" && result.enabled, true, JSON.stringify(extra));
    }
    for (const text of ["wiki:\n  path: /somewhere\n", "wiki:\n  connector: notes\n", "wiki:\n  enabled: true\n"]) {
      writeFileSync(join(configDir, "config.yml"), text);
      const result = vaultOf(repo, env);
      assert.equal(result.status === "ok" && result.enabled, true, text);
    }
    rmSync(join(configDir, "config.yml"));
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), "wiki:\n  connector: team-vault\n");
    const fromProject = vaultOf(repo, env);
    assert.equal(fromProject.status === "ok" && fromProject.enabled, true);
    rmSync(join(configDir, "projects"), { recursive: true });
    mkdirSync(join(configDir, "wiki"));
    const fromDirectory = vaultOf(repo, env);
    assert.equal(fromDirectory.status === "ok" && fromDirectory.enabled, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault: a recorded wiki.enabled false wins over the directory and the config keys, not over the env", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-disabled-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(configDir, "wiki"));
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  enabled: false\n  path: /somewhere\n  connector: notes\n");
    const off = vaultOf(repo, env);
    assert.equal(off.status === "ok" && off.enabled, false);
    for (const extra of [{ NERDWAY_WIKI: join(configDir, "wiki") }, { NERDWAY_WIKI_CONNECTOR: "notes" }]) {
      const result = vaultOf(repo, { ...env, ...extra });
      assert.equal(result.status === "ok" && result.enabled, true, JSON.stringify(extra));
    }
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), "wiki:\n  enabled: true\n");
    const projectOn = vaultOf(repo, env);
    assert.equal(projectOn.status === "ok" && projectOn.enabled, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault: a non-boolean wiki.enabled is invalid", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-enabled-invalid-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  enabled: maybe\n");
    const result = vaultOf(repo, env);
    assert.equal(result.status, "invalid");
    assert.match(result.status === "invalid" ? result.errors.join("\n") : "", /wiki\.enabled: expected boolean/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault: a non-string wiki.connector is invalid", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-vault-connector-invalid-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  connector:\n    nested: x\n");
    const result = vaultOf(repo, env);
    assert.equal(result.status, "invalid");
    assert.match(result.status === "invalid" ? result.errors.join("\n") : "", /wiki\.connector: expected string/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function repoConfigured(repo: string, text: string): string {
  mkdirSync(join(repo, ".nerdway"), { recursive: true });
  const path = join(repo, ".nerdway", "config.yml");
  writeFileSync(path, text);
  return path;
}

const GITHUB_PROJECT = "tracker: github\nvcs: github\ngithub:\n  owner: nerdway\n  repo: nerdway\n";

test("a repo-located project config is read through the same loader and merged over defaults", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-repo-read-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "tracker: linear\nvcs: github\nlinear:\n  team: DEMO\n");
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), "tracker: linear\n");
    repoConfigured(repo, GITHUB_PROJECT);
    const read = readOf(repo, env);
    assert.equal(read.status, "found");
    if (read.status !== "found") return;
    assert.equal(read.value.tracker, "github");
    assert.deepEqual(read.value.linear, { team: "DEMO" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a broken repo-located project config is invalid and names the repo file", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-repo-invalid-"));
  try {
    const { env, repo } = configEnv(root);
    repoConfigured(repo, "tracker: [\n");
    const read = readOf(repo, env);
    assert.equal(read.status, "invalid");
    assert.match(read.errors.join("\n"), /\.nerdway\/config\.yml/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("writePlatformConfig writes into the repo-located file when that strategy is in use", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-repo-write-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    const path = repoConfigured(repo, "# team file\ntracker: none\n");
    const written = writeOf(repo, env, { tracker: "github", vcs: "github", github: { owner: "nerdway", repo: "nerdway" } });
    assert.equal(written.status, "ok");
    if (written.status !== "ok") return;
    assert.equal(written.path, path);
    assert.match(readFileSync(path, "utf8"), /# team file/);
    assert.equal(existsSync(join(configDir, "projects", "repo", "config.yml")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the legacy ## Platform migration writes nothing when the repo strategy is in use", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-repo-legacy-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    repoConfigured(repo, GITHUB_PROJECT);
    writeFileSync(join(repo, "CLAUDE.md"), LEGACY);
    assert.deepEqual(migrateLegacyPlatform(repo, env, optionsOf(repo)), { status: "unchanged" });
    assert.equal(existsSync(join(configDir, "repo")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveVault reads wiki.path from a repo-located project config", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-repo-vault-"));
  try {
    const { env, repo } = configEnv(root);
    const vault = join(root, "vault");
    mkdirSync(vault);
    repoConfigured(repo, `wiki:\n  path: ${vault}\n`);
    const result = resolveVault(repo, env, { home: repo, platform: "linux", gitRemote: () => "" });
    assert.equal(result.status, "ok");
    if (result.status !== "ok") return;
    assert.equal(result.path, vault);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("moveProjectConfig switches user to repo and back, keeping the text byte for byte", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-move-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    const userPath = join(configDir, "projects", "repo", "config.yml");
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    const text = `# mine\n${GITHUB_PROJECT}`;
    writeFileSync(userPath, text);
    const repoPath = join(repo, ".nerdway", "config.yml");
    const opts = { home: repo, platform: "linux" as const, gitRemote: () => "" };

    assert.deepEqual(moveProjectConfig(repo, env, "repo", opts), { status: "moved", from: userPath, to: repoPath });
    assert.equal(readFileSync(repoPath, "utf8"), text);
    assert.equal(existsSync(userPath), false);
    assert.deepEqual(moveProjectConfig(repo, env, "repo", opts), { status: "unchanged", path: repoPath });

    assert.deepEqual(moveProjectConfig(repo, env, "user", opts), { status: "moved", from: repoPath, to: userPath });
    assert.equal(readFileSync(userPath, "utf8"), text);
    assert.equal(existsSync(repoPath), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("moveProjectConfig refuses an existing target and a broken file", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-move-refuse-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    const opts = { home: repo, platform: "linux" as const, gitRemote: () => "" };

    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), "tracker: none\n");
    repoConfigured(repo, GITHUB_PROJECT);
    const clash = moveProjectConfig(repo, env, "user", opts);
    assert.equal(clash.status, "refused");
    assert.equal(readFileSync(join(configDir, "projects", "repo", "config.yml"), "utf8"), "tracker: none\n");
    assert.equal(readFileSync(join(repo, ".nerdway", "config.yml"), "utf8"), GITHUB_PROJECT);

    rmSync(join(configDir, "projects", "repo", "config.yml"));
    writeFileSync(join(repo, ".nerdway", "config.yml"), "tracker: [\n");
    assert.equal(moveProjectConfig(repo, env, "user", opts).status, "refused");
    assert.equal(existsSync(join(configDir, "projects", "repo", "config.yml")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("moveProjectConfig with no config yet: repo creates the repo-located file, user changes nothing", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-move-create-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    const opts = { home: repo, platform: "linux" as const, gitRemote: () => "" };
    assert.deepEqual(moveProjectConfig(repo, env, "user", opts), { status: "unchanged", path: join(configDir, "projects", "repo", "config.yml") });
    assert.equal(existsSync(join(configDir, "repo")), false);
    const repoPath = join(repo, ".nerdway", "config.yml");
    assert.deepEqual(moveProjectConfig(repo, env, "repo", opts), { status: "created", path: repoPath });
    const written = writeOf(repo, env, { tracker: "github", vcs: "github", github: { owner: "nerdway", repo: "nerdway" } });
    assert.equal(written.status === "ok" && written.path, repoPath);
    assert.match(readFileSync(repoPath, "utf8"), /^# nerdway project config/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a relative wiki.path resolves from the repo root under the repo strategy and from the config dir under user", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-relative-wiki-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    const opts = { home: join(root, "home"), platform: "linux" as const, gitRemote: () => "" };

    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), "wiki:\n  path: docs/wiki\n");
    const user = resolveVault(repo, env, opts);
    assert.equal(
      user.status === "ok" && user.path,
      join(configDir, "projects", "repo", "docs", "wiki"),
    );

    repoConfigured(repo, "wiki:\n  path: docs/wiki\n");
    const inRepo = resolveVault(repo, env, opts);
    assert.equal(inRepo.status === "ok" && inRepo.path, join(repo, "docs", "wiki"));
    assert.equal(inRepo.status === "ok" && inRepo.source, "project");

    writeFileSync(join(repo, ".nerdway", "config.yml"), "wiki:\n  path: ~/notes/wiki\n");
    const tilde = resolveVault(repo, env, opts);
    assert.equal(tilde.status === "ok" && tilde.path, join(root, "home", "notes", "wiki"));

    const absolute = join(root, "elsewhere", "wiki");
    writeFileSync(join(repo, ".nerdway", "config.yml"), `wiki:\n  path: ${absolute}\n`);
    const abs = resolveVault(repo, env, opts);
    assert.equal(abs.status === "ok" && abs.path, absolute);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("under the repo strategy a relative wiki.path in the global defaults still resolves against the config dir", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-relative-defaults-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    repoConfigured(repo, GITHUB_PROJECT);
    writeFileSync(join(configDir, "config.yml"), "wiki:\n  path: wiki-root\n");
    const result = resolveVault(repo, env, { home: repo, platform: "linux", gitRemote: () => "" });
    assert.equal(result.status === "ok" && result.path, join(configDir, "wiki-root"));
    assert.equal(result.status === "ok" && result.source, "defaults");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
