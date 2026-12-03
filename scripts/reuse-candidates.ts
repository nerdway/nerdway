import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { DEFAULT_MAX_CHARS, exportedSymbols, formatCandidates, isTestFile, type FileSymbols } from "./lib/reuse-candidates.ts";

const USAGE = `usage: node scripts/reuse-candidates.ts [--max-chars <n>] [--include-tests] <path>...

Lists the exported names (TypeScript/JavaScript export, Python top-level def/class,
Go exported func/type/var/const) of the git-tracked files under each path, one line
per file ("path: name, name"), sorted by path and capped at --max-chars characters in
total (default ${DEFAULT_MAX_CHARS}). Test files are skipped unless --include-tests.
Run it from the repository root. It only warns: any problem is reported on stderr
and the exit code stays 0, so a planning run never stops on it.`;

const argv = process.argv.slice(2);
let maxChars = DEFAULT_MAX_CHARS;
let includeTests = false;
const paths: string[] = [];
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (arg === "--help" || arg === "-h") {
    console.log(USAGE);
    process.exit(0);
  } else if (arg === "--max-chars" && /^\d+$/.test(argv[i + 1] ?? "")) maxChars = Number(argv[++i]);
  else if (arg === "--include-tests") includeTests = true;
  else if (arg.startsWith("--")) {
    console.error(`warning: unknown argument ${arg}\n\n${USAGE}`);
    process.exit(0);
  } else paths.push(arg);
}
if (paths.length === 0) {
  console.error(`warning: no path given\n\n${USAGE}`);
  process.exit(0);
}

let tracked: string[];
try {
  tracked = execFileSync("git", ["ls-files", "-z", "--", ...paths], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\0")
    .filter((path) => path.length > 0);
} catch {
  console.error("warning: git ls-files failed (not a git repository?); no candidates listed");
  process.exit(0);
}

const files: FileSymbols[] = [];
for (const path of tracked) {
  if (!includeTests && isTestFile(path)) continue;
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    continue;
  }
  files.push({ path, symbols: exportedSymbols(path, text) });
}
for (const line of formatCandidates(files, maxChars)) console.log(line);
