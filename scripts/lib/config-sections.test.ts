import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  createSectionRegistry,
  defineSection,
  extractSection,
  getSection,
  hasSection,
  listSections,
  mergeConfigLayers,
  readSection,
  registerSection,
  unknownSectionNotices,
  validateKnownSections,
  writeSection,
} from "./config-sections.ts";
import type { PlatformVocabulary } from "../types/platform-config.ts";
import { parseConfig } from "./yaml.ts";

const vocabulary: PlatformVocabulary = {
  trackers: ["linear", "github", "none"],
  vcs: ["github", "gitlab"],
  strategies: ["native", "label", "comment"],
  phases: ["backlog", "todo", "in-progress", "in-review", "done"],
};

const context = { vocabulary, trackerAdapter: undefined };

const demoSection = () =>
  defineSection({
    id: "demo",
    scope: "extension",
    description: "Test-only extension section",
    schema: {
      type: "object",
      properties: { enabled: { type: "boolean" } },
      required: ["enabled"],
      additionalProperties: false,
    },
  });

function configEnv(root: string): { env: NodeJS.ProcessEnv; repo: string; configDir: string } {
  const repo = join(root, "repo");
  mkdirSync(repo);
  const configDir = join(root, "config");
  mkdirSync(configDir);
  return { env: { NERDWAY_CONFIG_DIR: configDir }, repo, configDir };
}

test("platform presence is any platform key, not wiki or pr or an unknown section", () => {
  assert.equal(hasSection("platform", { wiki: { path: "/v" } }), false);
  assert.equal(hasSection("platform", { pr: { collapse_details: false } }), false);
  assert.equal(hasSection("platform", { custom: { a: 1 } }), false);
  assert.equal(hasSection("platform", { tracker: "github" }), true);
  assert.equal(hasSection("platform", { github: { owner: "x" } }), true);
});

test("extractSection keeps only registered platform keys", () => {
  assert.deepEqual(extractSection("platform", { tracker: "github", wiki: { path: "/v" }, custom: 1 }), { tracker: "github" });
});

test("unknown sections are notices, never errors, and suggest extensions:", () => {
  const raw = {
    tracker: "github",
    vcs: "github",
    custom: { token: "x" },
  };
  const { errors, notices } = validateKnownSections(raw, context);
  assert.deepEqual(errors, []);
  assert.deepEqual(notices, ["unknown section custom; use extensions: for third-party settings"]);
});

test("unknownSectionNotices can name the file", () => {
  assert.deepEqual(unknownSectionNotices({ extra: 1 }, "config.yml"), [
    "config.yml: unknown section extra; use extensions: for third-party settings",
  ]);
});

test("unregistered extensions.id is a notice and a non-map extensions is an error", () => {
  const notices = validateKnownSections(
    { tracker: "github", vcs: "github", extensions: { demo: { enabled: true } } },
    context,
  );
  assert.deepEqual(notices.errors, []);
  assert.deepEqual(notices.notices, ["extensions.demo: no section registered"]);
  const bad = validateKnownSections({ tracker: "github", vcs: "github", extensions: "nope" }, context);
  assert.deepEqual(bad.errors, ["extensions must be a map"]);
});

test("the built-in registry lists platform, wiki, pr, issue_gate and skill_extensions and is frozen", () => {
  assert.deepEqual(
    listSections().map((section) => section.id),
    ["platform", "wiki", "pr", "issue_gate", "skill_extensions"],
  );
  assert.equal(getSection("wiki")?.scope, "core");
  assert.throws(() => registerSection(demoSection()), /frozen/);
});

test("registration rejects duplicate ids, key collisions, extensions on core, bad extension ids and validate on an extension", () => {
  const registry = createSectionRegistry();
  assert.throws(() => registry.registerSection(defineSection({ id: "wiki", scope: "core", keys: ["other"], schema: { type: "object" }, description: "dup" })), /already registered/);
  assert.throws(
    () => registry.registerSection(defineSection({ id: "extra", scope: "core", keys: ["wiki"], schema: { type: "object" }, description: "collision" })),
    /collides on key wiki/,
  );
  assert.throws(
    () => registry.registerSection(defineSection({ id: "exts", scope: "core", keys: ["extensions"], schema: { type: "object" }, description: "reserved" })),
    /reserved key extensions/,
  );
  assert.throws(() => defineSection({ id: "Demo", scope: "extension", schema: { type: "object" }, description: "bad id" }), /must match/);
  assert.throws(
    () => defineSection({ id: "demo", scope: "extension", schema: { type: "object" }, description: "fn", validate: () => [] }),
    /may not have a validate function/,
  );
  assert.throws(
    () => defineSection({ id: "demo", scope: "extension", schema: { oneOf: [] } as never, description: "bad schema" }),
    /unsupported keyword oneOf/,
  );
});

test("createSectionRegistry starts from built-ins and stays mutable", () => {
  const registry = createSectionRegistry();
  registry.registerSection(demoSection());
  assert.equal(registry.getSection("demo")?.scope, "extension");
  assert.equal(getSection("demo"), undefined);
});

test("read/write isolation: writing extensions.demo keeps comments, wiki, platform and other extensions", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-section-iso-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    const original = [
      "# keep me",
      "wiki:",
      "  path: /vault # vault",
      "tracker: github",
      "vcs: github",
      "github:",
      "  owner: acme",
      "  repo: app",
      "extensions:",
      "  other:",
      "    n: 1",
      "  demo:",
      "    enabled: false",
      "",
    ].join("\n");
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), original);
    const registry = createSectionRegistry();
    registry.registerSection(demoSection());
    const written = writeSection("demo", { enabled: true }, {
      repoRoot: repo,
      env,
      target: "project",
      registry,
      gitRemote: () => "",
      vocabulary,
      trackerAdapters: new Map(),
    });
    assert.equal(written.status, "ok");
    const text = readFileSync(join(configDir, "projects", "repo", "config.yml"), "utf8");
    assert.match(text, /# keep me/);
    assert.match(text, /path: \/vault # vault/);
    assert.match(text, /tracker: github/);
    assert.match(text, /owner: acme/);
    assert.match(text, /other:\n    n: 1/);
    const value = parseConfig(text).value;
    assert.deepEqual(value?.wiki, { path: "/vault" });
    assert.deepEqual((value?.extensions as { demo: unknown }).demo, { enabled: true });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a test-only extension section registered in a fresh registry round-trips", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-section-rt-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    const registry = createSectionRegistry();
    registry.registerSection(demoSection());
    const written = writeSection("demo", { enabled: true }, { repoRoot: repo, env, target: "defaults", registry, gitRemote: () => "" });
    assert.equal(written.status, "ok");
    const read = readSection("demo", { repoRoot: repo, env, registry, gitRemote: () => "" });
    assert.equal(read.status, "found");
    assert.deepEqual(read.value, { enabled: true });
    const onDisk = parseConfig(readFileSync(join(configDir, "config.yml"), "utf8")).value;
    assert.deepEqual(onDisk, { extensions: { demo: { enabled: true } } });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("readSection applies schema defaults and scopes errors to the section", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-section-defaults-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "pr: {}\n");
    const found = readSection("pr", { repoRoot: repo, env, gitRemote: () => "" });
    assert.equal(found.status, "found");
    assert.deepEqual(found.value, { collapse_details: true, merge_method: "merge" });
    writeFileSync(join(configDir, "config.yml"), "pr:\n  collapse_details: yes\n");
    const invalid = readSection("pr", { repoRoot: repo, env, gitRemote: () => "" });
    assert.equal(invalid.status, "invalid");
    assert.match(invalid.errors[0], /pr\.collapse_details: expected boolean/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("issue_gate is a core section of one key with enabled and exempt_prefixes and no schema defaults", () => {
  const section = getSection("issue_gate");
  assert.ok(section);
  assert.equal(section.scope, "core");
  assert.deepEqual(section.scope === "core" ? section.keys : [], ["issue_gate"]);
  const root = mkdtempSync(join(tmpdir(), "nerdway-section-gate-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "issue_gate: {}\n");
    const empty = readSection("issue_gate", { repoRoot: repo, env, gitRemote: () => "" });
    assert.equal(empty.status, "found");
    assert.deepEqual(empty.value, {});
    writeFileSync(join(configDir, "config.yml"), "issue_gate:\n  enabled: false\n  exempt_prefixes: [feature/, main]\n");
    const found = readSection("issue_gate", { repoRoot: repo, env, gitRemote: () => "" });
    assert.deepEqual(found.value, { enabled: false, exempt_prefixes: ["feature/", "main"] });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("issue_gate rejects a non-boolean enabled, a prefix that is not a non-empty string and an unknown key", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-section-gate-bad-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    const cases: [string, RegExp][] = [
      ["issue_gate:\n  enabled: no\n", /issue_gate\.enabled: expected boolean/],
      ["issue_gate:\n  exempt_prefixes: feature/\n", /issue_gate\.exempt_prefixes: expected array/],
      ["issue_gate:\n  exempt_prefixes: ['']\n", /issue_gate\.exempt_prefixes\.0/],
      ["issue_gate:\n  exempt_prefixes: [{a: b}]\n", /issue_gate\.exempt_prefixes\.0: expected string/],
      ["issue_gate:\n  enable: false\n", /issue_gate\.enable/],
    ];
    for (const [text, error] of cases) {
      writeFileSync(join(configDir, "config.yml"), text);
      const read = readSection("issue_gate", { repoRoot: repo, env, gitRemote: () => "" });
      assert.equal(read.status, "invalid", text);
      assert.match(read.errors.join("\n"), error, text);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("issue_gate round-trips through writeSection and keeps the other sections and comments beside it", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-section-gate-rt-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    writeFileSync(join(configDir, "config.yml"), "# mine\nwiki:\n  path: /v\n");
    const written = writeSection("issue_gate", { exempt_prefixes: ["dependabot/"] }, { repoRoot: repo, env, target: "defaults", gitRemote: () => "" });
    assert.equal(written.status, "ok");
    const text = readFileSync(join(configDir, "config.yml"), "utf8");
    assert.match(text, /# mine/);
    assert.deepEqual(parseConfig(text).value, { wiki: { path: "/v" }, issue_gate: { exempt_prefixes: ["dependabot/"] } });
    assert.deepEqual(readSection("issue_gate", { repoRoot: repo, env, gitRemote: () => "" }).value, { exempt_prefixes: ["dependabot/"] });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("writeSection validates before writing", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-section-validate-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    const registry = createSectionRegistry();
    registry.registerSection(demoSection());
    const written = writeSection("demo", { enabled: "yes" }, { repoRoot: repo, env, target: "defaults", registry, gitRemote: () => "" });
    assert.equal(written.status, "invalid");
    assert.match(written.errors[0], /extensions\.demo\.enabled: expected boolean/);
    assert.equal(existsSync(join(configDir, "config.yml")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("sections read and write the repo-located project file when it exists", () => {
  const root = mkdtempSync(join(tmpdir(), "nerdway-section-repo-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    mkdirSync(join(repo, ".nerdway"));
    const path = join(repo, ".nerdway", "config.yml");
    writeFileSync(path, "# repo file\npr:\n  collapseDetails: true\n");
    const registry = createSectionRegistry();
    registry.registerSection(demoSection());
    const written = writeSection("demo", { enabled: true }, { repoRoot: repo, env, target: "project", registry, gitRemote: () => "" });
    assert.equal(written.status, "ok");
    assert.match(readFileSync(path, "utf8"), /# repo file/);
    assert.deepEqual(readSection("demo", { repoRoot: repo, env, registry, layer: "project", gitRemote: () => "" }).value, { enabled: true });
    assert.equal(existsSync(join(configDir, "repo")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wiki.enabled is a boolean key of the wiki section", () => {
  assert.deepEqual(validateKnownSections({ wiki: { enabled: false } }, context).errors, []);
  assert.match(validateKnownSections({ wiki: { enabled: "no" } }, context).errors.join("\n"), /wiki\.enabled: expected boolean/);
});

function withLayers(layers: { defaults?: string; project?: string }, check: (repo: string, env: NodeJS.ProcessEnv) => void): void {
  const root = mkdtempSync(join(tmpdir(), "nerdway-section-skill-ext-"));
  try {
    const { env, repo, configDir } = configEnv(root);
    if (layers.defaults !== undefined) writeFileSync(join(configDir, "config.yml"), layers.defaults);
    if (layers.project !== undefined) {
      mkdirSync(join(repo, ".nerdway"));
      writeFileSync(join(repo, ".nerdway", "config.yml"), layers.project);
    }
    check(repo, env);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const readSwitches = (repo: string, env: NodeJS.ProcessEnv) => readSection("skill_extensions", { repoRoot: repo, env, gitRemote: () => "" });

test("skill_extensions is a core section of one key, merged entry by entry, and extensions keeps its meaning", () => {
  const section = getSection("skill_extensions");
  assert.ok(section);
  assert.equal(section.scope, "core");
  if (section.scope !== "core") return;
  assert.deepEqual(section.keys, ["skill_extensions"]);
  assert.equal(section.merge, "entries");
  assert.equal(getSection("platform")?.scope === "core" ? (getSection("platform") as { merge?: string }).merge : "", undefined);
  const notices = validateKnownSections({ skill_extensions: { "house-rules": false }, extensions: { demo: { enabled: true } } }, context);
  assert.deepEqual(notices.errors, []);
  assert.deepEqual(notices.notices, ["extensions.demo: no section registered"]);
});

test("skill_extensions: global off and project on, global on and project off, and a name the project does not mention", () => {
  withLayers({ defaults: "skill_extensions:\n  house-rules: false\n  review-extra: true\n", project: "skill_extensions:\n  house-rules: true\n" }, (repo, env) => {
    assert.deepEqual(readSwitches(repo, env).value, { "house-rules": true, "review-extra": true });
  });
  withLayers({ defaults: "skill_extensions:\n  house-rules: true\n  review-extra: false\n", project: "skill_extensions:\n  house-rules: false\n" }, (repo, env) => {
    assert.deepEqual(readSwitches(repo, env).value, { "house-rules": false, "review-extra": false });
  });
  withLayers({ defaults: "skill_extensions:\n  house-rules: false\n" }, (repo, env) => {
    assert.deepEqual(readSwitches(repo, env).value, { "house-rules": false });
  });
});

test("skill_extensions rejects a value that is not a boolean and a name that is not an extension name", () => {
  for (const [text, error] of [
    ["skill_extensions:\n  house-rules: no\n", /skill_extensions\.house-rules: expected boolean/],
    ["skill_extensions:\n  House_Rules: false\n", /skill_extensions: House_Rules is not a valid extension name/],
    ["skill_extensions: [house-rules]\n", /skill_extensions: expected object/],
  ] as [string, RegExp][]) {
    withLayers({ defaults: text }, (repo, env) => {
      const read = readSwitches(repo, env);
      assert.equal(read.status, "invalid", text);
      assert.match(read.errors.join("\n"), error, text);
    });
  }
});

test("mergeConfigLayers replaces a key whole except for a section merged entry by entry", () => {
  const defaults = { tracker: "linear", pr: { collapse_details: false }, skill_extensions: { a: false, b: true }, issue_gate: { enabled: false } };
  const project = { tracker: "github", pr: {}, skill_extensions: { a: true }, issue_gate: { exempt_prefixes: ["main"] } };
  assert.deepEqual(mergeConfigLayers(defaults, project), {
    tracker: "github",
    pr: {},
    skill_extensions: { a: true, b: true },
    issue_gate: { enabled: false, exempt_prefixes: ["main"] },
  });
  assert.deepEqual(mergeConfigLayers({ skill_extensions: { a: false } }, {}), { skill_extensions: { a: false } });
  assert.deepEqual(mergeConfigLayers({}, { skill_extensions: { a: false } }), { skill_extensions: { a: false } });
  assert.deepEqual(mergeConfigLayers({ skill_extensions: { a: false } }, { skill_extensions: "bad" }), { skill_extensions: "bad" });
});

test("a core section of several keys may not ask for the entry-by-entry merge", () => {
  assert.throws(
    () => defineSection({ id: "multi", scope: "core", keys: ["one", "two"], merge: "entries", schema: { type: "object" }, description: "multi" }),
    /merge entries needs a section of one key/,
  );
});

test("pr.merge_method is merge, squash or rebase, default merge", () => {
  for (const method of ["merge", "squash", "rebase"]) {
    assert.deepEqual(validateKnownSections({ pr: { merge_method: method } }, context).errors, []);
  }
  assert.match(
    validateKnownSections({ pr: { merge_method: "fast-forward" } }, context).errors.join("\n"),
    /pr\.merge_method: expected one of "merge", "squash", "rebase"/,
  );
  const section = getSection("pr");
  assert.equal(section?.schema.properties?.merge_method?.default, "merge");
});

test("pr.base_branch takes a branch name and rejects a quote, $, backtick, backslash, space or leading dash", () => {
  for (const branch of ["develop", "release/2.x", "trunk", "dev_1", "feature+x"]) {
    assert.deepEqual(validateKnownSections({ pr: { base_branch: branch } }, context).errors, [], branch);
  }
  for (const branch of ["dev'elop", 'dev"elop', "dev$x", "dev`x`", "dev\\x", "dev elop", "-x", "", "a\nb"]) {
    assert.match(validateKnownSections({ pr: { base_branch: branch } }, context).errors.join("\n"), /pr\.base_branch/, JSON.stringify(branch));
  }
  assert.equal(getSection("pr")?.schema.properties?.base_branch?.default, undefined);
});

test("docs/CONFIG-SECTIONS.md names every key of the pr section", () => {
  const doc = readFileSync(join(import.meta.dirname, "..", "..", "docs", "CONFIG-SECTIONS.md"), "utf8");
  for (const key of Object.keys(getSection("pr")?.schema.properties ?? {})) {
    assert.match(doc, new RegExp(`\`pr\\.${key}\``), `CONFIG-SECTIONS.md does not name pr.${key}`);
  }
});
