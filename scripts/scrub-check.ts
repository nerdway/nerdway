import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { loadLocalTerms, scrubCheckSources, scrubTextErrors, validateScrubCheck } from "./types/scrub-check.ts";

const USAGE = `usage:
  node scripts/scrub-check.ts                  check every tracked file
  node scripts/scrub-check.ts --text <file>... check the text of issue, pull request or comment bodies
  node scripts/scrub-check.ts --text -         check text from stdin`;

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);

function fail(lines: string[], code: number): never {
  for (const line of lines) console.error(line);
  process.exit(code);
}

const local = loadLocalTerms(repoRoot);
if (local.errors.length > 0) fail(["scrub-check: the local deny-list is not usable:", ...local.errors.map((e) => `  - ${e}`)], 2);
const localNote = local.terms.length > 0 ? `; ${local.terms.length} local deny-list terms applied` : "";

if (args.length === 0) {
  const errors = validateScrubCheck(repoRoot, local.terms);
  if (errors.length > 0) fail(["scrub-check failed:", ...errors.map((e) => `  - ${e}`)], 1);
  console.log(
    `OK: ${scrubCheckSources(repoRoot).length} tracked files checked; no private-track strings outside the dual-track guide and this checker${localNote}`,
  );
} else if (args[0] === "--text") {
  const sources = args.slice(1);
  if (sources.length === 0 || sources.some((source) => source.startsWith("--"))) fail([USAGE], 2);
  const errors: string[] = [];
  for (const source of sources) {
    let text: string;
    try {
      text = readFileSync(source === "-" ? 0 : source, "utf8");
    } catch (error) {
      fail([`scrub-check: cannot read ${source}: ${(error as Error).message}`], 2);
    }
    errors.push(...scrubTextErrors(source === "-" ? "stdin" : source, text, local.terms));
  }
  if (errors.length > 0) {
    fail(["scrub-check --text failed; rewrite these lines, do not post the text as it is:", ...errors.map((e) => `  ${e}`)], 1);
  }
  console.log(`OK: ${sources.length} text${sources.length === 1 ? "" : "s"} checked; nothing personal or internal found${localNote}`);
} else {
  fail([USAGE], 2);
}
