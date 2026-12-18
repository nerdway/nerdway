import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseDocument } from "./lib/yaml.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(repoRoot, path), "utf8");

const COMMUNITY_FILES = [
  "docs/SECURITY.md",
  "docs/CODE_OF_CONDUCT.md",
  "docs/CONTRIBUTING.md",
  "docs/SUPPORT.md",
  ".github/ISSUE_TEMPLATE/bug-report.yml",
  ".github/ISSUE_TEMPLATE/config.yml",
  ".github/pull_request_template.md",
] as const;

for (const path of COMMUNITY_FILES) {
  test(`${path} exists and is not empty`, () => {
    assert.ok(existsSync(join(repoRoot, path)), `${path} is missing`);
    assert.ok(read(path).trim().length > 0, `${path} is empty`);
  });
}

const FIELD_TYPES = new Set(["markdown", "input", "textarea", "dropdown", "checkboxes"]);

test("the issue form parses and has the shape GitHub needs, since GitHub drops a malformed form without a word", () => {
  const { value, errors } = parseDocument(read(".github/ISSUE_TEMPLATE/bug-report.yml"));
  assert.deepEqual(errors, []);
  const form = value as { name?: unknown; description?: unknown; body?: unknown };
  assert.equal(typeof form.name, "string");
  assert.equal(typeof form.description, "string");
  assert.ok(Array.isArray(form.body) && form.body.length > 0);
  const ids = new Set<string>();
  for (const field of form.body as { type?: unknown; id?: unknown; attributes?: Record<string, unknown> }[]) {
    assert.ok(FIELD_TYPES.has(String(field.type)), `unknown field type ${String(field.type)}`);
    if (field.type === "markdown") {
      assert.equal(typeof field.attributes?.value, "string");
      continue;
    }
    assert.equal(typeof field.id, "string");
    assert.ok(!ids.has(field.id as string), `duplicate id ${String(field.id)}`);
    ids.add(field.id as string);
    assert.equal(typeof field.attributes?.label, "string", `field ${String(field.id)} has no label`);
    if (field.type === "dropdown") assert.ok(Array.isArray(field.attributes?.options));
  }
});

test("the issue template config parses and every contact link has a name, a URL and an about line", () => {
  const { value, errors } = parseDocument(read(".github/ISSUE_TEMPLATE/config.yml"));
  assert.deepEqual(errors, []);
  const config = value as { blank_issues_enabled?: unknown; contact_links?: unknown };
  assert.equal(typeof config.blank_issues_enabled, "boolean");
  for (const link of config.contact_links as Record<string, unknown>[]) {
    assert.equal(typeof link.name, "string");
    assert.match(String(link.url), /^https:\/\//);
    assert.equal(typeof link.about, "string");
  }
});

test("the security policy asks for private reports", () => {
  assert.match(read("docs/SECURITY.md"), /Report a vulnerability privately/);
});

test("README links the security policy and the code of conduct", () => {
  const readme = read("README.md");
  assert.ok(readme.includes("(docs/SECURITY.md)"));
  assert.ok(readme.includes("(docs/CODE_OF_CONDUCT.md)"));
});
