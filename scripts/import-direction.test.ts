import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const CORE = ["scripts/lib", "scripts/types"];
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'`])([^"'`]+)\1/g;

function importsFromHooks(file: string, source: string): string[] {
  return [...source.matchAll(IMPORT)]
    .map((match) => match[2])
    .filter((specifier) => specifier.startsWith("."))
    .map((specifier) => relative(root, resolve(root, dirname(file), specifier)).replaceAll("\\", "/"))
    .filter((target) => target === "hooks" || target.startsWith("hooks/"));
}

function coreFiles(): string[] {
  return CORE.flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts"))
      .map((file) => `${dir}/${file.replaceAll("\\", "/")}`),
  );
}

test("static, side-effect, re-exporting and dynamic imports from hooks/ are all found", () => {
  for (const statement of [
    'import { a } from "../../hooks/x.ts";',
    'import {\n  a,\n  b,\n} from "../../hooks/x.ts";',
    'import type { A } from "../../hooks/x.ts";',
    'import "../../hooks/x.ts";',
    'export { a } from "../../hooks/x.ts";',
    'const x = await import("../../hooks/x.ts");',
    'const x = await import(\n  "../../hooks/x.ts"\n);',
    "const x = await import('../../hooks/x.ts');",
  ]) {
    assert.deepEqual(importsFromHooks("scripts/lib/a.ts", statement), ["hooks/x.ts"], statement);
  }
});

test("a sibling, a package and a path that only mentions hooks/ are no import from hooks/", () => {
  for (const statement of [
    'import { a } from "./hooks.ts";',
    'import { a } from "node:fs";',
    'const path = "hooks/hooks.json";',
    'import { a } from "../types/hooks/x.ts";',
  ]) {
    assert.deepEqual(importsFromHooks("scripts/lib/a.ts", statement), [], statement);
  }
});

test("nothing under scripts/lib/ or scripts/types/ imports from hooks/", () => {
  const files = coreFiles();
  assert.ok(files.includes("scripts/lib/tracker-write.ts") && files.includes("scripts/types/workflow-graph.ts"));
  const offenders = files.flatMap((file) =>
    importsFromHooks(file, readFileSync(join(root, file), "utf8")).map((target) => `${file} imports ${target}`),
  );
  assert.deepEqual(offenders, []);
});
