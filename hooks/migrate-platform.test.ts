import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const LEGACY = "## Platform\n\n```yaml\ntracker: github\nvcs: github\ngithub:\n  owner: nerdway\n  repo: nerdway\n```\n";
const VALID = "tracker: github\nvcs: github\ngithub:\n  owner: acme\n  repo: app\n";

function run(runtime: string, repo: string, env: NodeJS.ProcessEnv) {
  const { NERDWAY_CONFIG_DIR: _ignored, ...base } = process.env;
  return spawnSync(process.execPath, ["hooks/migrate-platform.ts", "--runtime", runtime], {
    encoding: "utf8",
    input: JSON.stringify({ cwd: repo }),
    env: { ...base, ...env },
  });
}

test("the migration hook copies a clear-case legacy section and prints one line", () => {
  const root = mkdtempSync(join(tmpdir(), "migrate-hook-clear-"));
  try {
    const repo = join(root, "repo");
    mkdirSync(repo);
    writeFileSync(join(repo, "CLAUDE.md"), LEGACY);
    const configDir = join(root, "config");
    const result = run("cursor", repo, { NERDWAY_CONFIG_DIR: configDir });
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout) as { additional_context: string };
    const path = join(configDir, "projects", "repo", "config.yml");
    assert.equal(
      output.additional_context,
      `nerdway: copied ## Platform from CLAUDE.md to ${path}. CLAUDE.md was not changed; the section is no longer read and you can remove it.`,
    );
    assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), LEGACY);
    assert.equal(existsSync(join(configDir, "projects", "repo", "config.yml")), true);
    const second = run("cursor", repo, { NERDWAY_CONFIG_DIR: configDir });
    assert.equal(second.status, 0, second.stderr);
    const again = JSON.parse(second.stdout) as { additional_context: string };
    assert.equal(
      again.additional_context,
      `nerdway: ## Platform in CLAUDE.md matches ${path} and is no longer read; you can remove it.`,
    );
    assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), LEGACY);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the migration hook reports a conflict and leaves CLAUDE.md in place", () => {
  const root = mkdtempSync(join(tmpdir(), "migrate-hook-conflict-"));
  try {
    const repo = join(root, "repo");
    mkdirSync(repo);
    writeFileSync(join(repo, "CLAUDE.md"), LEGACY);
    const configDir = join(root, "config");
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), VALID);
    const result = run("claude", repo, { NERDWAY_CONFIG_DIR: configDir });
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout) as { hookSpecificOutput: { additionalContext: string } };
    assert.match(output.hookSpecificOutput.additionalContext, /keep the user config/);
    assert.match(output.hookSpecificOutput.additionalContext, /--resolve/);
    assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), LEGACY);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the migration hook prints one stale-differs line after a resolved conflict", () => {
  const root = mkdtempSync(join(tmpdir(), "migrate-hook-stale-differs-"));
  try {
    const repo = join(root, "repo");
    mkdirSync(repo);
    writeFileSync(join(repo, "CLAUDE.md"), LEGACY);
    const configDir = join(root, "config");
    mkdirSync(join(configDir, "projects", "repo"), { recursive: true });
    writeFileSync(join(configDir, "projects", "repo", "config.yml"), VALID);
    const { NERDWAY_CONFIG_DIR: _ignored, ...base } = process.env;
    const resolved = spawnSync(process.execPath, ["scripts/validate-platform-config.ts", "--resolve", "keep-user", repo], {
      encoding: "utf8",
      env: { ...base, NERDWAY_CONFIG_DIR: configDir },
    });
    assert.equal(resolved.status, 0, resolved.stderr);
    const result = run("claude", repo, { NERDWAY_CONFIG_DIR: configDir });
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout) as { hookSpecificOutput: { additionalContext: string } };
    const path = join(configDir, "projects", "repo", "config.yml");
    assert.equal(
      output.hookSpecificOutput.additionalContext,
      `nerdway: ## Platform in CLAUDE.md differs from ${path} and is ignored (resolved earlier); you can remove it.`,
    );
    assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), LEGACY);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the migration hook prints nothing when there is no legacy section", () => {
  const root = mkdtempSync(join(tmpdir(), "migrate-hook-none-"));
  try {
    const repo = join(root, "repo");
    mkdirSync(repo);
    const result = run("cursor", repo, { NERDWAY_CONFIG_DIR: join(root, "config") });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const FOREIGN_SECTIONS: Record<string, string> = {
  "prose only": "# App\n\n## Platform\n\nWe target iOS 17+ and Android 14+.\n",
  "a yaml block without tracker or vcs": "# App\n\n## Platform\n\n```yaml\nios: 17\nandroid: 14\n```\n",
};

test("the migration hook prints nothing for a ## Platform section that is not a nerdway config", () => {
  for (const [name, markdown] of Object.entries(FOREIGN_SECTIONS)) {
    for (const runtime of ["claude", "cursor"]) {
      const root = mkdtempSync(join(tmpdir(), "migrate-hook-foreign-"));
      try {
        const repo = join(root, "repo");
        mkdirSync(repo);
        writeFileSync(join(repo, "CLAUDE.md"), markdown);
        const configDir = join(root, "config");
        const result = run(runtime, repo, { NERDWAY_CONFIG_DIR: configDir });
        assert.equal(result.status, 0, `${name}, ${runtime}: ${result.stderr}`);
        assert.equal(result.stdout, "", `${name}, ${runtime}`);
        assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), markdown, `${name}, ${runtime}`);
        assert.equal(existsSync(configDir), false, `${name}, ${runtime}`);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});

test("the migration hook still reports a broken section whose yaml block names tracker", () => {
  const broken = "## Platform\n\n```yaml\ntracker: basecamp\nvcs: github\n```\n";
  const root = mkdtempSync(join(tmpdir(), "migrate-hook-broken-"));
  try {
    const repo = join(root, "repo");
    mkdirSync(repo);
    writeFileSync(join(repo, "CLAUDE.md"), broken);
    const configDir = join(root, "config");
    const claude = run("claude", repo, { NERDWAY_CONFIG_DIR: configDir });
    assert.equal(claude.status, 0, claude.stderr);
    const claudeContext = (JSON.parse(claude.stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;
    assert.match(claudeContext, /^nerdway: a legacy ## Platform section in CLAUDE\.md could not be migrated\./);
    assert.match(claudeContext, /tracker basecamp is not one of/);
    const cursor = run("cursor", repo, { NERDWAY_CONFIG_DIR: configDir });
    assert.equal(cursor.status, 0, cursor.stderr);
    const cursorContext = (JSON.parse(cursor.stdout) as { additional_context: string }).additional_context;
    assert.equal(cursorContext, claudeContext);
    assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), broken);
    assert.equal(existsSync(join(configDir, "projects")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
