import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { BUILTIN_ISSUE_GATE, readIssueGate } from "./issue-gate.ts";

type Layers = { defaults?: string; project?: string };

function withConfig(layers: Layers, check: (repo: string, env: NodeJS.ProcessEnv) => void): void {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "nerdway-issue-gate-")));
  try {
    const repo = join(root, "repo");
    const configDir = join(root, "config");
    mkdirSync(join(repo, ".nerdway"), { recursive: true });
    mkdirSync(configDir);
    if (layers.defaults !== undefined) writeFileSync(join(configDir, "config.yml"), layers.defaults);
    if (layers.project !== undefined) writeFileSync(join(repo, ".nerdway", "config.yml"), layers.project);
    check(repo, { NERDWAY_CONFIG_DIR: configDir });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const read = (repo: string, env: NodeJS.ProcessEnv) => readIssueGate(repo, env, { gitRemote: () => "" });

test("the built-in values are the gate on and the feature/ and hotfix/ prefixes", () => {
  assert.deepEqual(BUILTIN_ISSUE_GATE, { enabled: true, exemptPrefixes: ["feature/", "hotfix/"] });
});

test("neither file sets the section: the built-in values", () => {
  withConfig({}, (repo, env) => {
    assert.deepEqual(read(repo, env), { status: "ok", value: { enabled: true, exemptPrefixes: ["feature/", "hotfix/"] } });
  });
});

test("the defaults file alone applies to the project", () => {
  withConfig({ defaults: "issue_gate:\n  enabled: false\n  exempt_prefixes: [dependabot/]\n" }, (repo, env) => {
    assert.deepEqual(read(repo, env), { status: "ok", value: { enabled: false, exemptPrefixes: ["dependabot/"] } });
  });
});

test("the project file alone applies to the project", () => {
  withConfig({ project: "issue_gate:\n  exempt_prefixes: [main, renovate/]\n" }, (repo, env) => {
    assert.deepEqual(read(repo, env), { status: "ok", value: { enabled: true, exemptPrefixes: ["main", "renovate/"] } });
  });
});

test("both files merge key by key, the project over the defaults", () => {
  withConfig(
    { defaults: "issue_gate:\n  enabled: false\n  exempt_prefixes: [dependabot/]\n", project: "issue_gate:\n  exempt_prefixes: [claude/]\n" },
    (repo, env) => {
      assert.deepEqual(read(repo, env), { status: "ok", value: { enabled: false, exemptPrefixes: ["claude/"] } });
    },
  );
  withConfig(
    { defaults: "issue_gate:\n  enabled: false\n", project: "issue_gate:\n  enabled: true\n" },
    (repo, env) => {
      assert.deepEqual(read(repo, env), { status: "ok", value: { enabled: true, exemptPrefixes: ["feature/", "hotfix/"] } });
    },
  );
});

test("a project list replaces the defaults list, and an empty list exempts nothing", () => {
  withConfig({ defaults: "issue_gate:\n  exempt_prefixes: [dependabot/, renovate/]\n", project: "issue_gate:\n  exempt_prefixes: []\n" }, (repo, env) => {
    assert.deepEqual(read(repo, env), { status: "ok", value: { enabled: true, exemptPrefixes: [] } });
  });
});

test("an invalid section in either file is invalid, with the file named", () => {
  withConfig({ defaults: "issue_gate:\n  enabled: no\n" }, (repo, env) => {
    const result = read(repo, env);
    assert.equal(result.status, "invalid");
    if (result.status === "invalid") assert.match(result.errors.join("\n"), /config\.yml: issue_gate\.enabled: expected boolean/);
  });
  withConfig({ project: "issue_gate:\n  exempt_prefixes: feature/\n" }, (repo, env) => {
    const result = read(repo, env);
    assert.equal(result.status, "invalid");
    if (result.status === "invalid") assert.match(result.errors.join("\n"), /\.nerdway\/config\.yml: issue_gate\.exempt_prefixes: expected array/);
  });
});
