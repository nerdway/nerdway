import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { classifyPrBody } from "./lib/pr-body.ts";
import { sectionBody } from "./types/workflow-graph.ts";

const ROOT = join(import.meta.dirname, "..");
const VCS_DIR = join(ROOT, "adapters", "vcs");
const PLACEHOLDERS: Record<string, string> = {
  "<ID>": "DEMO-7",
  "<n>": "7",
  "<issue URL>": "https://linear.app/team/issue/DEMO-7",
  "<one-paragraph summary>": "Adds the thing for the people who need it.",
};

function read(path: string): string {
  return readFileSync(path, "utf8").replace(/\r\n/g, "\n");
}

function startTemplates(adapter: string): string[] {
  const section = sectionBody(read(join(VCS_DIR, adapter)), "Magic words") ?? "";
  return [...section.matchAll(/^```\n(.*?)\n```$/gms)].map((match) => match[1]);
}

test("step 3 of issue-start adds the issue URL only where the adapter's Magic words section shows it", () => {
  const step = sectionBody(read(join(ROOT, "skills", "issue-start", "SKILL.md")), "Step 3 — Open the draft PR/MR");
  assert.ok(step !== undefined);
  const text = step.replace(/\s+/g, " ");
  assert.doesNotMatch(text, /without a tracker integration/);
  assert.match(text, /body exactly as `vcs --section "Magic words"` prescribes/);
  assert.match(text, /`<url>` [^.]*only when that section shows a URL line, in the position it shows/);
});

for (const adapter of readdirSync(VCS_DIR).filter((name) => name.endsWith(".md"))) {
  test(`every start description ${adapter} prescribes is recognised as the start draft`, () => {
    const templates = startTemplates(adapter);
    assert.notEqual(templates.length, 0);
    for (const template of templates) {
      const body = template.replace(/<[^>\n]+>/g, (placeholder) => PLACEHOLDERS[placeholder] ?? placeholder);
      assert.doesNotMatch(body, /<[^>\n]+>/);
      assert.equal(classifyPrBody(body), "draft", body);
    }
  });
}
