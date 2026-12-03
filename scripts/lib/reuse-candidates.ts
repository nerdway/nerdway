// Candidate existing symbols for the Reuse section of a plan (issue #42): the
// exported names of tracked files, one line per file, capped in characters so
// the planning context grows by a bounded amount. Plain text matching, not a
// language-aware index.

export const DEFAULT_MAX_CHARS = 2000;

const JS_EXPORT_RE = /^export\s+(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/gm;
const PY_TOP_LEVEL_RE = /^(?:async\s+)?(?:def|class)\s+([A-Za-z][\w]*)/gm;
const GO_EXPORT_RE = /^(?:func(?:\s+\([^)]*\))?|type|var|const)\s+([A-Z]\w*)/gm;

const LANGUAGES: Array<{ extensions: string[]; pattern: RegExp }> = [
  { extensions: [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"], pattern: JS_EXPORT_RE },
  { extensions: [".py"], pattern: PY_TOP_LEVEL_RE },
  { extensions: [".go"], pattern: GO_EXPORT_RE },
];

export function isTestFile(path: string): boolean {
  return /(^|\/)(__tests__|testdata|fixtures)\//.test(path) || /[._-]test\.[a-z]+$|_test\.go$|(^|\/)test_[^/]+\.py$/.test(path);
}

// Exported names of one file in order of appearance, without duplicates; an
// unknown extension yields none.
export function exportedSymbols(path: string, text: string): string[] {
  const language = LANGUAGES.find((entry) => entry.extensions.some((extension) => path.endsWith(extension)));
  if (language === undefined) return [];
  const names: string[] = [];
  for (const match of text.replace(/\r\n/g, "\n").matchAll(language.pattern)) {
    if (!names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

export interface FileSymbols {
  path: string;
  symbols: string[];
}

// Keeps whole lines, in order, while the total (lines joined by newlines)
// stays within maxChars. When lines are left out, the last line says how
// many, inside the same cap.
export function capLines(lines: readonly string[], maxChars: number = DEFAULT_MAX_CHARS): string[] {
  const size = (kept: string[]) => kept.reduce((total, line, index) => total + line.length + (index > 0 ? 1 : 0), 0);
  const kept: string[] = [];
  for (const line of lines) {
    if (size([...kept, line]) > maxChars) break;
    kept.push(line);
  }
  if (kept.length === lines.length) return kept;
  const note = (left: number) => `+${left} more file(s) not listed (cap ${maxChars} characters)`;
  while (kept.length > 0 && size([...kept, note(lines.length - kept.length)]) > maxChars) kept.pop();
  const last = note(lines.length - kept.length);
  return size([last]) <= maxChars ? [...kept, last] : kept;
}

// One `path: a, b` line per file with symbols, sorted by path, capped by capLines.
export function formatCandidates(files: readonly FileSymbols[], maxChars: number = DEFAULT_MAX_CHARS): string[] {
  const lines = files
    .filter((file) => file.symbols.length > 0)
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((file) => `${file.path}: ${file.symbols.join(", ")}`);
  return capLines(lines, maxChars);
}
