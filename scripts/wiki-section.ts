import { readFileSync } from "node:fs";

import { findWikiSection } from "./lib/wiki-section.ts";

const USAGE = `usage: node scripts/wiki-section.ts <page> "<heading>"

Prints one "## <heading>" section of a wiki page, after a line with the path, the heading
and the line range of the section in the page. A heading inside a code fence is not a heading.
Exit 0: printed; a section with no text is still a section.
Exit 1: the page has no such section, or a code fence inside it never closes, so its end is unknown.
Exit 2: wrong arguments.
Exit 3: the page cannot be read.`;

function fail(code: number, message: string): never {
  console.error(`error: ${message}`);
  process.exit(code);
}

function readPage(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    fail(3, `cannot read ${path}: ${(error as Error).message}`);
  }
}

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log(USAGE);
  process.exit(0);
}
const [path, heading] = args;
if (args.length !== 2 || path.trim() === "" || heading.trim() === "") fail(2, `expected <page> "<heading>"\n\n${USAGE}`);

const section = findWikiSection(readPage(path), heading);
if (!section.found) {
  if (section.headingLine !== undefined) {
    fail(1, `${path}: ## ${heading} starts at line ${section.headingLine}, but its end is unknown; the code fence opened at line ${section.openFenceLine} never closes and hides the rest of the page`);
  }
  const openFence = section.openFenceLine === undefined ? "" : `; the code fence opened at line ${section.openFenceLine} never closes and hides the rest of the page`;
  fail(1, `${path} has no ## ${heading} section${openFence}`);
}
if (section.duplicates.length > 0) {
  console.error(`warning: ## ${heading} also starts at line ${section.duplicates.join(", ")}; printed the first one`);
}
process.stdout.write(`<!-- ${path} · ## ${heading} · lines ${section.firstLine}-${section.lastLine} -->\n${section.lines.join("\n")}\n`);
