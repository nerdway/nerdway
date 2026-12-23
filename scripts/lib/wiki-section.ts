export type WikiSection =
  | { found: true; firstLine: number; lastLine: number; lines: string[]; duplicates: number[] }
  | { found: false; headingLine?: number; openFenceLine?: number };

const FENCE_OPEN = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

export function findWikiSection(text: string, heading: string): WikiSection {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();

  const headingIndexes: number[] = [];
  let openFence: { marker: string; line: number } | undefined;
  for (const [index, line] of lines.entries()) {
    if (openFence !== undefined) {
      const closing = line.match(FENCE_CLOSE)?.[1];
      if (closing?.startsWith(openFence.marker)) openFence = undefined;
      continue;
    }
    const opening = line.match(FENCE_OPEN)?.[1];
    if (opening !== undefined) openFence = { marker: opening, line: index + 1 };
    else if (line.startsWith("## ")) headingIndexes.push(index);
  }

  const [start, ...duplicates] = headingIndexes.filter((index) => lines[index].trimEnd() === `## ${heading}`);
  if (start === undefined) return openFence === undefined ? { found: false } : { found: false, openFenceLine: openFence.line };
  const nextHeading = headingIndexes.find((index) => index > start);
  if (nextHeading === undefined && openFence !== undefined) return { found: false, headingLine: start + 1, openFenceLine: openFence.line };
  const end = nextHeading ?? lines.length;
  return { found: true, firstLine: start + 1, lastLine: end, lines: lines.slice(start, end), duplicates: duplicates.map((index) => index + 1) };
}
