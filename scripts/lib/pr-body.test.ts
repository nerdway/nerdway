import { test } from "node:test";
import assert from "node:assert/strict";

import { READINESS_MARKER, classifyPrBody, magicWord, prBodyFromInput, withRefs } from "./pr-body.ts";

test("the start draft is the Fixes line and one paragraph", () => {
  assert.equal(classifyPrBody("Fixes DEMO-1\n\nAdds the thing for the people who need it."), "draft");
});

test("a start draft with one Fixes line per issue and a wrapped paragraph is still a draft", () => {
  assert.equal(classifyPrBody("Fixes DEMO-1\nFixes DEMO-2\n\nAdds the thing\nfor the people who need it.\n"), "draft");
});

test("the Azure DevOps start draft keeps the issue URL under the Fixes line", () => {
  assert.equal(classifyPrBody("Fixes DEMO-1\nhttps://linear.app/team/issue/DEMO-1\n\nAdds the thing."), "draft");
});

test("a draft with Windows line endings is still a draft", () => {
  assert.equal(classifyPrBody("Fixes #12\r\n\r\nAdds the thing.\r\n"), "draft");
});

test("an empty description counts as the start draft", () => {
  assert.equal(classifyPrBody(""), "draft");
  assert.equal(classifyPrBody("   \n"), "draft");
});

test("the Fixes line alone counts as the start draft", () => {
  assert.equal(classifyPrBody("Fixes DEMO-1"), "draft");
});

test("a description carrying the marker is a readiness description, whatever else it holds", () => {
  assert.equal(classifyPrBody(`Fixes DEMO-1\n\nWhy.\n\nWhat changed.\n\n${READINESS_MARKER}\n`), "readiness");
  assert.equal(classifyPrBody(`Fixes DEMO-1\n\nOne paragraph.\n${READINESS_MARKER}`), "readiness");
});

test("a collapsed readiness description with the marker is still readiness", () => {
  const body = [
    "Fixes DEMO-1",
    "",
    "## Summary",
    "",
    "Short intro.",
    "",
    "<details>",
    "<summary>Details</summary>",
    "",
    "## Why",
    "",
    "The problem.",
    "",
    "</details>",
    "",
    READINESS_MARKER,
  ].join("\n");
  assert.equal(classifyPrBody(body), "readiness");
});

test("a magic-line block followed by a Summary heading is not the start draft", () => {
  assert.equal(classifyPrBody("Fixes DEMO-1\n\n## Summary\nShort intro.\n"), "manual");
  assert.equal(classifyPrBody("Fixes DEMO-1\n\n## Summary\n\nShort intro.\n"), "manual");
});

test("a second paragraph without the marker is a description someone changed by hand", () => {
  assert.equal(classifyPrBody("Fixes DEMO-1\n\nAdds the thing.\n\nAlso note the migration."), "manual");
});

test("a last paragraph that holds only the issue URL keeps the start draft", () => {
  assert.equal(classifyPrBody("Fixes #118\n\nOne paragraph.\n\nhttps://github.com/acme/app/issues/118"), "draft");
});

test("the issue URL at the end is recognised in the form each tracker gives it", () => {
  const drafts = [
    ["Fixes #7", "https://gitlab.com/group/sub/app/-/issues/7"],
    ["Fixes #7", "https://gitlab.example.com/group/app/-/work_items/7"],
    ["Fixes #7", "https://dev.azure.com/acme/My%20App/_workitems/edit/7"],
    ["Fixes AB#7", "https://dev.azure.com/acme/app/_workitems/edit/7"],
    ["Fixes acme/app#7", "https://github.com/Acme/app/issues/7"],
    ["Fixes group/sub/app#7", "https://gitlab.com/group/sub/app/-/issues/7"],
    ["Fixes DEMO-7", "https://linear.app/team/issue/DEMO-7"],
    ["Fixes DEMO-7", "https://linear.app/team/issue/demo-7/add-the-thing"],
    ["Refs DEMO-7", "https://acme.atlassian.net/browse/DEMO-7"],
    ["Fixes DEMO-7", "https://jira.example.com/jira/browse/DEMO-7/"],
    ["Fixes #7\nRefs #8", "https://github.com/acme/app/issues/7\nhttps://github.com/acme/app/issues/8"],
  ];
  for (const [magic, ending] of drafts) assert.equal(classifyPrBody(`${magic}\n\nOne paragraph.\n\n${ending}\n`), "draft", ending);
});

test("a last paragraph with a lone link that is not the issue is a description someone changed by hand", () => {
  const endings = [
    "https://github.com/acme/app/issues/119",
    "https://github.com/acme/app/pull/118",
    "https://github.com/acme/app/issues/118#issuecomment-1",
    "https://github.com/acme/app/issues/118?plain=1",
    "https://github.com/acme/app/blob/main/issues/118",
    "https://example.com/design",
    "https://linear.app/team/issue/DEMO-118",
  ];
  for (const ending of endings) assert.equal(classifyPrBody(`Fixes #118\n\nOne paragraph.\n\n${ending}`), "manual", ending);
});

test("the URL of another project's issue or another tracker key is not the issue URL", () => {
  const manual = [
    ["Fixes acme/app#7", "https://github.com/acme/other/issues/7"],
    ["Fixes acme/app#7", "https://github.com/not-acme/app/issues/7"],
    ["Fixes group/app#7", "https://gitlab.com/group/app/-/merge_requests/7"],
    ["Fixes DEMO-7", "https://linear.app/team/issue/DEMO-77"],
    ["Fixes DEMO-7", "https://linear.app/team/project/DEMO-7"],
    ["Fixes DEMO-7", "https://jira.example.com/browse/OTHER-7"],
    ["Fixes DEMO-7", "https://github.com/acme/app/issues/7"],
    ["Fixes #7", "https://github.com/acme/app/issues/7\nhttps://example.com/design"],
  ];
  for (const [magic, ending] of manual) assert.equal(classifyPrBody(`${magic}\n\nOne paragraph.\n\n${ending}`), "manual", ending);
});

test("text beside, under or after the issue URL is a description someone changed by hand", () => {
  const url = "https://github.com/acme/app/issues/118";
  const endings = [`See ${url}`, `${url} has the details`, `[the issue](${url})`, `${url}\nAlso note the migration.`, `${url}\n\nAlso note the migration.`, `Also note the migration.\n\n${url}`];
  for (const ending of endings) assert.equal(classifyPrBody(`Fixes #118\n\nOne paragraph.\n\n${ending}`), "manual", ending);
});

test("the issue URL at the end does not turn a heading or a body without a magic line into a draft", () => {
  const url = "https://github.com/acme/app/issues/118";
  assert.equal(classifyPrBody(`Fixes #118\n\n## Summary\n\n${url}`), "manual");
  assert.equal(classifyPrBody(`Adds the thing.\n\n${url}`), "manual");
});

test("a paragraph without the Fixes line is a description someone changed by hand", () => {
  assert.equal(classifyPrBody("Adds the thing."), "manual");
});

test("a Fixes line in the middle of the text does not make it a draft", () => {
  assert.equal(classifyPrBody("Adds the thing.\n\nFixes DEMO-1"), "manual");
});

test("the marker is a hidden HTML comment", () => {
  assert.match(READINESS_MARKER, /^<!-- .+ -->$/);
});

test("the input is the raw description or the JSON a pr.view command prints", () => {
  assert.equal(prBodyFromInput("Fixes DEMO-1\n\nText."), "Fixes DEMO-1\n\nText.");
  assert.equal(prBodyFromInput(JSON.stringify({ title: "t", body: "Fixes DEMO-1" })), "Fixes DEMO-1");
  assert.equal(prBodyFromInput(JSON.stringify({ title: "t", description: "Fixes #3" })), "Fixes #3");
  assert.equal(prBodyFromInput(JSON.stringify({ title: "t", description: null })), "");
  assert.equal(prBodyFromInput(JSON.stringify("Fixes DEMO-1")), "Fixes DEMO-1");
});

test("a start draft whose magic line is Refs is still a draft", () => {
  assert.equal(classifyPrBody("Refs DEMO-1\n\nAdds the thing."), "draft");
  assert.equal(classifyPrBody("Refs DEMO-1\nhttps://linear.app/team/issue/DEMO-1\n\nAdds the thing."), "draft");
  assert.equal(classifyPrBody("Fixes DEMO-1\nRefs DEMO-2\n\nAdds the thing."), "draft");
});

test("withRefs switches every leading Fixes line to Refs and keeps the rest byte for byte", () => {
  const body = `Fixes #31\nFixes acme/app#2\n\n## Summary\n\nFixes the thing.\n\n${READINESS_MARKER}\n`;
  assert.equal(withRefs(body), `Refs #31\nRefs acme/app#2\n\n## Summary\n\nFixes the thing.\n\n${READINESS_MARKER}\n`);
  assert.equal(withRefs("Refs #31\n\nx"), "Refs #31\n\nx");
  assert.equal(withRefs("Fixes DEMO-1\r\nhttps://example.com/DEMO-1\r\n\r\nx"), "Refs DEMO-1\nhttps://example.com/DEMO-1\n\nx");
});

test("magicWord reads the first block: fixes, refs, mixed or none", () => {
  assert.equal(magicWord("Fixes #1\n\nx"), "fixes");
  assert.equal(magicWord("Refs #1\n\nx"), "refs");
  assert.equal(magicWord("Fixes #1\nRefs #2\n\nx"), "mixed");
  assert.equal(magicWord("## Summary\n\nFixes #1"), "none");
  assert.equal(magicWord(""), "none");
});
