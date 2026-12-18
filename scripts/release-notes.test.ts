import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = join(dirname(fileURLToPath(import.meta.url)), "release-notes.ts");
const run = (root: string, ...args: string[]) => spawnSync(process.execPath, [cli, "--root", root, ...args], { encoding: "utf8" });

function scratch(version: string): string {
  const root = mkdtempSync(join(tmpdir(), "release-notes-"));
  mkdirSync(join(root, ".claude-plugin"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), JSON.stringify({ name: "nerdway", version }));
  writeFileSync(
    join(root, "CHANGELOG.md"),
    "# Changelog\n\n## 0.3.0\n\nThird.\n\n## 0.2.0\n\nSecond.\n\n## 0.1.0\n\nFirst.\n",
  );
  return root;
}

test("prints every changelog entry after the previous release, up to the manifest version", () => {
  const result = run(scratch("0.3.0"), "--after", "v0.1.0");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "## 0.3.0\n\nThird.\n\n## 0.2.0\n\nSecond.\n");
});

test("prints every entry up to the manifest version when there is no previous release", () => {
  const result = run(scratch("0.2.0"), "--after", "");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "## 0.2.0\n\nSecond.\n\n## 0.1.0\n\nFirst.\n");
});

test("fails when the manifest version has no changelog entry", () => {
  const result = run(scratch("0.4.0"), "--after", "0.3.0");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no entry for the manifest version 0\.4\.0/);
  assert.equal(result.stdout, "");
});

test("fails when the manifest version is not newer than the previous release", () => {
  const result = run(scratch("0.3.0"), "--after", "v0.3.0");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /0\.3\.0 is not newer than the previous release 0\.3\.0/);
});
