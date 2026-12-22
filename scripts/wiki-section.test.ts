import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { findWikiSection } from "./lib/wiki-section.ts";

const cli = join(dirname(fileURLToPath(import.meta.url)), "wiki-section.ts");
const page = (...lines: string[]) => `${lines.join("\n")}\n`;

test("a section runs from its heading to the line before the next ## heading", () => {
  const text = page("# demo", "", "## Gotchas", "", "- see `## Checkpoints`", "## Checkpoints ", "", "- newest", "### Older", "- old", "## References", "- r");
  assert.deepEqual(findWikiSection(text, "Checkpoints"), {
    found: true,
    firstLine: 6,
    lastLine: 10,
    lines: ["## Checkpoints ", "", "- newest", "### Older", "- old"],
    duplicates: [],
  });
});

test("only the exact heading at column 0 matches", () => {
  const text = page("### Checkpoints", " ## Checkpoints", "## Checkpoints old", "## checkpoints");
  assert.deepEqual(findWikiSection(text, "Checkpoints"), { found: false });
});

test("headings inside a fence neither match nor end a section", () => {
  const text = page("```md", "## Checkpoints", "- sample", "```", "## Checkpoints", "~~~", "## References", "~~~", "- real", "## References");
  const section = findWikiSection(text, "Checkpoints");
  assert.ok(section.found);
  assert.deepEqual([section.firstLine, section.lastLine], [5, 9]);
});

for (const [name, open, inner, close] of [
  ["a shorter fence", "````md", "```", "````"],
  ["the other fence character", "~~~", "```", "~~~"],
  ["a fence with text after it", "```", "```js", "```"],
  ["a fence indented four spaces", "```", "    ```", "```"],
]) {
  test(`${name} does not close the open one`, () => {
    const text = page("## Notes", open, inner, "## Checkpoints", close, "- end", "## Next");
    assert.deepEqual(findWikiSection(text, "Checkpoints"), { found: false });
    const notes = findWikiSection(text, "Notes");
    assert.ok(notes.found);
    assert.equal(notes.lastLine, 6);
  });
}

test("a longer closing fence, indented up to three spaces, closes the open one", () => {
  const section = findWikiSection(page("  ```", "x", "   ````  ", "## Checkpoints", "- a"), "Checkpoints");
  assert.ok(section.found);
  assert.equal(section.firstLine, 4);
});

test("inline code that starts a line with three backticks opens no fence", () => {
  const section = findWikiSection(page("```npm test``` runs it", "## Checkpoints", "- a"), "Checkpoints");
  assert.ok(section.found);
});

test("a fence that never closes hides the rest of the page and is named", () => {
  assert.deepEqual(findWikiSection(page("# demo", "```bash", "x", "## Checkpoints", "- a"), "Checkpoints"), { found: false, openFenceLine: 2 });
});

test("a fence that never closes inside the section leaves its end unknown", () => {
  const text = page("## Gotchas", "```bash", "x", "## Checkpoints", "- c", "## References", "- r");
  assert.deepEqual(findWikiSection(text, "Gotchas"), { found: false, headingLine: 1, openFenceLine: 2 });
});

test("a fence that never closes in a later section leaves the section before it readable", () => {
  const section = findWikiSection(page("## Gotchas", "- g", "## Checkpoints", "```bash", "x", "## References"), "Gotchas");
  assert.ok(section.found);
  assert.deepEqual(section.lines, ["## Gotchas", "- g"]);
});

test("a duplicate heading gives the first section and the lines of the others", () => {
  const section = findWikiSection(page("## Notes", "- first", "## Other", "## Notes", "- second", "## Notes"), "Notes");
  assert.ok(section.found);
  assert.deepEqual(section.lines, ["## Notes", "- first"]);
  assert.deepEqual(section.duplicates, [4, 6]);
});

test("a heading at the end of the file is an empty section, with or without a final newline", () => {
  for (const text of ["# demo\n## Checkpoints", "# demo\n## Checkpoints\n"]) {
    const section = findWikiSection(text, "Checkpoints");
    assert.ok(section.found);
    assert.deepEqual([section.firstLine, section.lastLine, section.lines], [2, 2, ["## Checkpoints"]]);
  }
});

test("a page with CRLF line endings reads the same", () => {
  const section = findWikiSection("```\r\n## Notes\r\n```\r\n## Notes\r\n- a\r\n## Next\r\n", "Notes");
  assert.ok(section.found);
  assert.deepEqual([section.firstLine, section.lines], [4, ["## Notes", "- a"]]);
});

function withPage(text: string, run: (path: string, section: (...args: string[]) => ReturnType<typeof spawnSync>) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "wiki-section-"));
  try {
    const path = join(directory, "demo page.md");
    writeFileSync(path, text);
    run(path, (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" }));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("the command prints the path, the heading and the line range, then the section", () => {
  withPage(page("# demo", "## Active context", "- a", "## Next"), (path, section) => {
    const result = section(path, "Active context");
    assert.equal(result.status, 0);
    assert.equal(result.stdout, `<!-- ${path} · ## Active context · lines 2-3 -->\n## Active context\n- a\n`);
    assert.equal(result.stderr, "");
  });
});

test("the command names the other lines of a duplicate heading on stderr", () => {
  withPage(page("## Notes", "- a", "## Notes", "- b"), (path, section) => {
    const result = section(path, "Notes");
    assert.equal(result.status, 0);
    assert.match(String(result.stderr), /## Notes also starts at line 3\b/);
  });
});

test("the command exits 1 without the section, 2 on wrong arguments and 3 when the page cannot be read", () => {
  withPage(page("# demo", "~~~", "## Notes"), (path, section) => {
    const missing = section(path, "Notes");
    assert.equal(missing.status, 1);
    assert.equal(missing.stdout, "");
    assert.match(String(missing.stderr), /no ## Notes section.*fence opened at line 2 never closes/s);
    for (const args of [[], [path], [path, " "], [path, "Notes", "extra"]]) assert.equal(section(...args).status, 2, args.join(" "));
    assert.equal(section(join(path, "..", "absent.md"), "Notes").status, 3);
    assert.equal(section(dirname(path), "Notes").status, 3);
  });
});

test("the command exits 1 and prints no section when a fence inside it never closes", () => {
  withPage(page("# demo", "## Gotchas", "```bash", "x", "## Checkpoints", "- c"), (path, section) => {
    const result = section(path, "Gotchas");
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(String(result.stderr), /## Gotchas starts at line 2.*fence opened at line 3 never closes/);
    assert.doesNotMatch(String(result.stderr), /has no ## Gotchas/);
  });
});

test("the command prints a section larger than a pipe buffer whole", () => {
  const bullets = Array.from({ length: 20000 }, (_, index) => `- bullet ${index}`);
  withPage(page("## Notes", ...bullets), (path, section) => {
    assert.match(String(section(path, "Notes").stdout), /- bullet 19999\n$/);
  });
});
