import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { exportedSymbols, formatCandidates, isTestFile } from "./lib/reuse-candidates.ts";

const cli = join(import.meta.dirname, "reuse-candidates.ts");

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "reuse-candidates-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["add", "."], { cwd: root });
  return root;
}

const run = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });

test("TypeScript and JavaScript exports are listed in order, without duplicates or private names", () => {
  const text = [
    "export function parse() {}",
    "export async function load() {}",
    "export const LIMIT = 1;",
    "export default class Store {}",
    "export type Row = {};",
    "export interface Shape {}",
    "export enum Mode {}",
    "function hidden() {}",
    "  export const indented = 1;",
    "export function parse() {}",
  ].join("\n");
  assert.deepEqual(exportedSymbols("a.ts", text), ["parse", "load", "LIMIT", "Store", "Row", "Shape", "Mode"]);
  assert.deepEqual(exportedSymbols("a.mjs", "export function go() {}"), ["go"]);
});

test("Python top-level def and class, and Go exported names are listed", () => {
  assert.deepEqual(exportedSymbols("m.py", "def load():\n  def inner(): pass\nclass Store:\n  pass\nasync def fetch(): pass\ndef _private(): pass\n"), ["load", "Store", "fetch"]);
  assert.deepEqual(exportedSymbols("m.go", "func Parse() {}\nfunc (s *S) Load() {}\nfunc helper() {}\ntype Store struct{}\n"), ["Parse", "Load", "Store"]);
  assert.deepEqual(exportedSymbols("README.md", "export function no() {}"), []);
});

test("test files are recognised", () => {
  for (const path of ["a.test.ts", "lib/x.test.mjs", "pkg/x_test.go", "tests/test_x.py", "scripts/fixtures/a.ts"]) assert.equal(isTestFile(path), true, path);
  for (const path of ["a.ts", "testing.ts", "lib/contest.py"]) assert.equal(isTestFile(path), false, path);
});

test("lines are sorted by path and capped by whole lines, with a note inside the cap", () => {
  const files = [
    { path: "b.ts", symbols: ["two"] },
    { path: "a.ts", symbols: ["one"] },
    { path: "c.ts", symbols: [] },
  ];
  assert.deepEqual(formatCandidates(files, 2000), ["a.ts: one", "b.ts: two"]);
  const many = Array.from({ length: 50 }, (_, i) => ({ path: `src/f${String(i).padStart(2, "0")}.ts`, symbols: ["alpha", "beta"] }));
  const capped = formatCandidates(many, 120);
  assert.ok(capped.join("\n").length <= 120, `within the cap: ${capped.join("\n").length}`);
  assert.match(capped[capped.length - 1], /^\+\d+ more file\(s\) not listed \(cap 120 characters\)$/);
  assert.equal(capped[0], "src/f00.ts: alpha, beta");
});

test("the CLI lists tracked files under the given paths, skips tests and never fails", () => {
  const root = repo({
    "src/a.ts": "export function a() {}\n",
    "src/a.test.ts": "export function notListed() {}\n",
    "src/util.py": "def helper():\n  pass\n",
    "other/b.ts": "export const b = 1;\n",
  });
  writeFileSync(join(root, "src/untracked.ts"), "export const u = 1;\n");
  const result = run(root, "src");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "src/a.ts: a\nsrc/util.py: helper\n");
  assert.equal(run(root, "--include-tests", "src").stdout, "src/a.test.ts: notListed\nsrc/a.ts: a\nsrc/util.py: helper\n");
  const outside = run(mkdtempSync(join(tmpdir(), "not-a-repo-")), "src");
  assert.equal(outside.status, 0);
  assert.match(outside.stderr, /git ls-files failed/);
  assert.equal(run(root).status, 0);
});
