import { test } from "node:test";
import assert from "node:assert/strict";

import { changelogErrors, changelogSections, changelogVersions } from "./changelog.ts";

const CHANGELOG = [
  "# Changelog",
  "",
  "Intro line.",
  "",
  "## 0.93.0",
  "",
  "Third change.",
  "",
  "## 0.92.10",
  "",
  "Second change.",
  "",
  "### Upgrade note",
  "",
  "A sub-heading stays inside its version.",
  "",
  "## 0.92.2",
  "",
  "First change.",
  "",
].join("\n");

test("changelogVersions lists the version headings in file order", () => {
  assert.deepEqual(changelogVersions(CHANGELOG), ["0.93.0", "0.92.10", "0.92.2"]);
});

test("changelogVersions ignores headings that are not a bare version", () => {
  assert.deepEqual(changelogVersions("## Unreleased\n\n## 0.1.0 beta\n\n### 0.0.9\n\n## 0.1.0\n"), ["0.1.0"]);
});

test("changelogSections returns every entry newer than after, up to and including upTo", () => {
  const notes = changelogSections(CHANGELOG, { after: "0.92.2", upTo: "0.93.0" });
  assert.equal(notes, "## 0.93.0\n\nThird change.\n\n## 0.92.10\n\nSecond change.\n\n### Upgrade note\n\nA sub-heading stays inside its version.\n");
});

test("changelogSections compares versions numerically, not as text", () => {
  const notes = changelogSections(CHANGELOG, { after: "0.92.9", upTo: "0.92.10" });
  assert.match(notes, /^## 0\.92\.10\n/);
  assert.doesNotMatch(notes, /0\.93\.0|0\.92\.2/);
});

test("changelogSections with no previous release returns every entry up to upTo", () => {
  const notes = changelogSections(CHANGELOG, { after: null, upTo: "0.92.10" });
  assert.match(notes, /^## 0\.92\.10\n/);
  assert.match(notes, /## 0\.92\.2\n\nFirst change\.\n$/);
  assert.doesNotMatch(notes, /0\.93\.0/);
});

test("changelogSections is empty when no entry falls in the range", () => {
  assert.equal(changelogSections(CHANGELOG, { after: "0.93.0", upTo: "0.93.0" }), "");
});

test("changelogErrors accepts a changelog with an entry for the version", () => {
  assert.deepEqual(changelogErrors(CHANGELOG, "0.92.10"), []);
});

test("changelogErrors names the missing entry of the manifest version", () => {
  assert.deepEqual(changelogErrors(CHANGELOG, "0.94.0"), [
    "CHANGELOG.md: no entry for the manifest version 0.94.0; add a `## 0.94.0` section",
  ]);
});

test("changelogErrors reports a missing changelog", () => {
  assert.deepEqual(changelogErrors(null, "0.94.0"), [
    "CHANGELOG.md is missing; add it with a `## 0.94.0` section",
  ]);
});
