import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { installedExtensions, loadSkillExtensions, readSlot, renderLoad, switchOf } from "./skill-extensions.ts";

type Tree = Record<string, string>;

function withConfig(tree: Tree, check: (paths: { root: string; configDir: string; repo: string; env: NodeJS.ProcessEnv }) => void): void {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "nerdway-skill-ext-")));
  try {
    const configDir = join(root, "config");
    const repo = join(root, "repo");
    mkdirSync(configDir);
    mkdirSync(repo);
    for (const [path, text] of Object.entries(tree)) {
      const full = join(root, ...path.split("/"));
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, text);
    }
    check({ root, configDir, repo, env: { NERDWAY_CONFIG_DIR: configDir } });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const step = (when: string, body = "Do the extra step.\n") => `---\nwhen: ${when}\n---\n\n${body}`;
const load = (repo: string, env: NodeJS.ProcessEnv, skill: string, slot: "before" | "after") =>
  loadSkillExtensions({ repoRoot: repo, env, skill, slot, gitRemote: () => "" });

test("a file with when under a slot is returned for that skill and slot, with its frontmatter and body", () => {
  withConfig(
    {
      "config/extensions/house-rules/issue-close/before/check.md": "---\nwhen: the PR touches the API\nowner: platform team\n---\n\nRun the API review checklist.\n",
      "config/extensions/house-rules/issue-close/after/notify.md": step("always"),
      "config/extensions/house-rules/issue-start/before/other.md": step("always"),
    },
    ({ configDir }) => {
      const before = readSlot(configDir, "issue-close", "before");
      assert.deepEqual(before.skipped, []);
      assert.equal(before.files.length, 1);
      const [file] = before.files;
      assert.equal(file.extension, "house-rules");
      assert.equal(file.file, "house-rules/issue-close/before/check.md");
      assert.equal(file.when, "the PR touches the API");
      assert.deepEqual(file.frontmatter, { when: "the PR touches the API", owner: "platform team" });
      assert.equal(file.body, "Run the API review checklist.\n");
      assert.deepEqual(
        readSlot(configDir, "issue-close", "after").files.map((entry) => entry.file),
        ["house-rules/issue-close/after/notify.md"],
      );
    },
  );
});

test("a file with no frontmatter, no when, an empty when or broken YAML is skipped with a reason, and the others still load", () => {
  withConfig(
    {
      "config/extensions/a-ext/grill/before/plain.md": "No frontmatter here.\n",
      "config/extensions/a-ext/grill/before/no-when.md": "---\nowner: me\n---\nBody\n",
      "config/extensions/a-ext/grill/before/empty-when.md": "---\nwhen: '  '\n---\nBody\n",
      "config/extensions/a-ext/grill/before/broken.md": "---\nwhen: [unclosed\n---\nBody\n",
      "config/extensions/b-ext/grill/before/good.md": step("the user asks for a short interview"),
    },
    ({ configDir }) => {
      const result = readSlot(configDir, "grill", "before");
      assert.deepEqual(result.files.map((entry) => entry.file), ["b-ext/grill/before/good.md"]);
      const reasons = Object.fromEntries(result.skipped.map((entry) => [entry.file, entry.reason]));
      assert.deepEqual(Object.keys(reasons).sort(), [
        "a-ext/grill/before/broken.md",
        "a-ext/grill/before/empty-when.md",
        "a-ext/grill/before/no-when.md",
        "a-ext/grill/before/plain.md",
      ]);
      assert.match(reasons["a-ext/grill/before/plain.md"], /no YAML frontmatter/);
      assert.match(reasons["a-ext/grill/before/no-when.md"], /no when/);
      assert.match(reasons["a-ext/grill/before/empty-when.md"], /no when/);
      assert.ok(reasons["a-ext/grill/before/broken.md"].length > 0);
    },
  );
});

test("a symbolic link in a slot is skipped with a reason", { skip: process.platform === "win32" ? "symbolic links need extra rights on Windows" : false }, () => {
  withConfig(
    {
      "outside.md": step("always"),
      "config/extensions/linky/tdd/before/real.md": step("always"),
    },
    ({ root, configDir }) => {
      symlinkSync(join(root, "outside.md"), join(configDir, "extensions", "linky", "tdd", "before", "link.md"));
      const result = readSlot(configDir, "tdd", "before");
      assert.deepEqual(result.files.map((entry) => entry.file), ["linky/tdd/before/real.md"]);
      assert.deepEqual(result.skipped, [{ file: "linky/tdd/before/link.md", reason: "a symbolic link, not a regular file" }]);
    },
  );
});

test("a directory or a file that is not Markdown in a slot is skipped with a reason; dot names are ignored", () => {
  withConfig(
    {
      "config/extensions/odd/tdd/before/nested.md/inner.md": step("always"),
      "config/extensions/odd/tdd/before/notes.txt": "text",
      "config/extensions/odd/tdd/before/.hidden.md": step("always"),
      "config/extensions/.staging-odd/tdd/before/x.md": step("always"),
      "config/extensions/odd/.git/config": "[core]\n",
    },
    ({ configDir }) => {
      const result = readSlot(configDir, "tdd", "before");
      assert.deepEqual(result.files, []);
      assert.deepEqual(result.skipped, [
        { file: "odd/tdd/before/nested.md", reason: "not a regular file" },
        { file: "odd/tdd/before/notes.txt", reason: "not a Markdown (.md) file" },
      ]);
      assert.deepEqual(installedExtensions(configDir), ["odd"]);
    },
  );
});

test("several extensions on one skill and slot come back by extension name, then by file name", () => {
  withConfig(
    {
      "config/extensions/zeta/debug/after/a.md": step("always"),
      "config/extensions/alpha/debug/after/b.md": step("always"),
      "config/extensions/alpha/debug/after/Z.md": step("always"),
      "config/extensions/alpha/debug/after/a.md": step("always"),
      "config/extensions/alpha-2/debug/after/a.md": step("always"),
    },
    ({ configDir }) => {
      assert.deepEqual(
        readSlot(configDir, "debug", "after").files.map((entry) => entry.file),
        ["alpha/debug/after/Z.md", "alpha/debug/after/a.md", "alpha/debug/after/b.md", "alpha-2/debug/after/a.md", "zeta/debug/after/a.md"],
      );
    },
  );
});

test("an extension directory with a name that is not an extension name is skipped with a reason", () => {
  withConfig({ "config/extensions/Bad_Name/tdd/before/a.md": step("always") }, ({ configDir }) => {
    const result = readSlot(configDir, "tdd", "before");
    assert.deepEqual(result.files, []);
    assert.equal(result.skipped.length, 1);
    assert.equal(result.skipped[0].file, "Bad_Name");
    assert.match(result.skipped[0].reason, /not a valid extension name/);
  });
});

test("with no extensions directory the loader returns nothing and renders nothing", () => {
  withConfig({}, ({ configDir, repo, env }) => {
    assert.deepEqual(readSlot(configDir, "issue-close", "before"), { files: [], skipped: [] });
    assert.deepEqual(installedExtensions(configDir), []);
    const result = load(repo, env, "issue-close", "before");
    assert.deepEqual(result, { status: "ok", files: [], skipped: [], disabled: [] });
    assert.equal(renderLoad(result, "issue-close", "before", "/plugin"), "");
  });
});

test("a skill name that is not a skill directory name loads nothing", () => {
  withConfig({ "config/extensions/x/tdd/before/a.md": step("always") }, ({ configDir }) => {
    assert.throws(() => readSlot(configDir, "../x", "before"), /invalid skill name/);
  });
});

test("an installed extension with no config entry is enabled", () => {
  assert.deepEqual(switchOf("house-rules", {}, {}), { name: "house-rules", enabled: true, decidedBy: "default" });
  withConfig({ "config/extensions/house-rules/tdd/before/a.md": step("always") }, ({ repo, env }) => {
    const result = load(repo, env, "tdd", "before");
    assert.equal(result.status, "ok");
    if (result.status === "ok") assert.deepEqual(result.files.map((entry) => entry.extension), ["house-rules"]);
  });
});

test("global off and project on, global on and project off, and a name the project does not mention", () => {
  assert.deepEqual(switchOf("a", { a: false }, { a: true }), { name: "a", enabled: true, decidedBy: "project" });
  assert.deepEqual(switchOf("a", { a: true }, { a: false }), { name: "a", enabled: false, decidedBy: "project" });
  assert.deepEqual(switchOf("b", { b: false }, { a: true }), { name: "b", enabled: false, decidedBy: "defaults" });
  const tree = {
    "config/extensions/a/tdd/before/x.md": step("always"),
    "config/extensions/b/tdd/before/x.md": step("always"),
    "config/extensions/c/tdd/before/x.md": step("always"),
    "config/config.yml": "skill_extensions:\n  a: false\n  b: false\n  c: true\n",
    "repo/.nerdway/config.yml": "skill_extensions:\n  a: true\n  c: false\n",
  };
  withConfig(tree, ({ repo, env }) => {
    const result = load(repo, env, "tdd", "before");
    assert.equal(result.status, "ok");
    if (result.status !== "ok") return;
    assert.deepEqual(result.files.map((entry) => entry.extension), ["a"]);
    assert.deepEqual(result.disabled, ["b", "c"]);
  });
});

test("an unreadable config or an invalid skill_extensions applies nothing and reports the error", () => {
  for (const [path, text, error] of [
    ["config/config.yml", "skill_extensions:\n  a: [\n", /config\.yml/],
    ["config/config.yml", "skill_extensions:\n  a: off-ish\n", /skill_extensions\.a: expected boolean/],
    ["repo/.nerdway/config.yml", "skill_extensions: nope\n", /\.nerdway\/config\.yml: skill_extensions: expected object/],
  ] as [string, string, RegExp][]) {
    withConfig({ "config/extensions/a/tdd/before/x.md": step("always"), [path]: text }, ({ repo, env }) => {
      const result = load(repo, env, "tdd", "before");
      assert.equal(result.status, "invalid", text);
      if (result.status !== "invalid") return;
      assert.match(result.errors.join("\n"), error, text);
      const rendered = renderLoad(result, "tdd", "before", "/plugin");
      assert.match(rendered, /^Skill extensions not applied for tdd \(before\)/);
      assert.doesNotMatch(rendered, /Do the extra step/);
    });
  }
});

test("the rendered load names the recipe, each file with its when and body, and each skipped file", () => {
  withConfig(
    {
      "config/extensions/house-rules/issue-close/before/check.md": step("the PR touches the API", "Run the API checklist.\n"),
      "config/extensions/house-rules/issue-close/before/broken.md": "no frontmatter\n",
    },
    ({ repo, env }) => {
      const rendered = renderLoad(load(repo, env, "issue-close", "before"), "issue-close", "before", join("/plugin"));
      assert.match(rendered, /^Skill extensions for issue-close \(before\): follow .*skill-extensions\.md/);
      assert.match(rendered, /### house-rules\/issue-close\/before\/check\.md\nwhen: the PR touches the API\n\nRun the API checklist\./);
      assert.match(rendered, /Skipped: house-rules\/issue-close\/before\/broken\.md: no YAML frontmatter/);
    },
  );
});
