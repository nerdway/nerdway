// Resolves one operation of one adapter to the text a skill needs to run it:
// the Operations row, the recipes below the table the row points to (followed
// transitively), and the sections it names (`## URL`, `## Status strategies`),
// plus the section its axis shares (`## CLI`, `## Paths`) unless the caller
// already has it.
// It only prints; nothing here runs an operation.

import { supportedStrategies } from "../types/platform-config.ts";
import { sectionBody, tableRows, UNSUPPORTED } from "../types/workflow-graph.ts";

export const AXES = ["trackers", "vcs", "vault", "hosts"] as const;
export type Axis = (typeof AXES)[number];

export interface RecipeBlock {
  /** Lower-case name such as "branch-name recipe", "recipe 5" or "default-states probe"; "" for a bare "`op`:" block. */
  name: string;
  ops: string[];
  text: string;
}

export interface ParsedAdapter {
  header: string;
  rows: Map<string, { raw: string; command: string; notes: string }>;
  blocks: RecipeBlock[];
  source: string;
}

export type Resolution = { ok: true; text: string; sections: string[] } | { ok: false; error: string };

const OP_ID = /`([a-z]+\.[a-z][a-z.-]*)`/g;
const SHARED_SECTION: Record<Axis, string | undefined> = { trackers: "CLI", vcs: "CLI", vault: "Paths", hosts: undefined };
const NUMBERED_BLOCK = /^### (Recipe \d+):/;
const BLOCK_START = /^(?:### |([A-Z][A-Za-z-]*(?: [a-z][a-z-]*)?) (recipe|probe)(?: for |:| —| \()|`[a-z]+\.[a-z][a-z.-]*`(?: \/ `[a-z]+\.[a-z][a-z.-]*`)*:\s*$)/;

export function parseAdapter(source: string): ParsedAdapter | undefined {
  const operations = sectionBody(source, "Operations");
  if (operations === undefined) return undefined;
  const lines = operations.split("\n");
  const tableLines = lines.filter((line) => line.startsWith("|"));
  const header = tableLines.slice(0, 2).join("\n");
  const rows = new Map<string, { raw: string; command: string; notes: string }>();
  const rawById = new Map(tableLines.slice(2).map((raw) => [tableRows(`${tableLines[0]}\n${raw}`)[0]?.[0] ?? "", raw]));
  for (const row of tableRows(operations)) {
    const id = row[0];
    rows.set(id, { raw: rawById.get(id) ?? "", command: row[1] ?? "", notes: row[2] ?? "" });
  }

  const blocks: RecipeBlock[] = [];
  let current: { start: number; lines: string[] } | undefined;
  let inFence = false;
  let previousBlank = true;
  const lastTableLine = lines.reduce((last, line, index) => (line.startsWith("|") ? index : last), -1);
  for (const [index, line] of lines.entries()) {
    if (index <= lastTableLine) continue;
    const startsBlock = !inFence && previousBlank && BLOCK_START.test(line);
    if (startsBlock) {
      if (current !== undefined) blocks.push(toBlock(current.lines));
      current = { start: index, lines: [] };
    }
    current?.lines.push(line);
    if (line.trimStart().startsWith("```")) inFence = !inFence;
    previousBlank = line.trim() === "";
  }
  if (current !== undefined) blocks.push(toBlock(current.lines));
  return { header, rows, blocks, source };
}

function toBlock(lines: string[]): RecipeBlock {
  const text = lines.join("\n").trimEnd();
  const firstParagraph = text.split(/\n\s*\n|\n```/)[0];
  const match = firstParagraph.match(/^([A-Z][A-Za-z-]*(?: [a-z][a-z-]*)?) (recipe|probe)\b/);
  const ops = [...firstParagraph.matchAll(OP_ID)].map((found) => found[1]);
  const name = NUMBERED_BLOCK.exec(firstParagraph)?.[1] ?? (match === null ? "" : `${match[1]} ${match[2]}`);
  return { name: name.toLowerCase(), ops: [...new Set(ops)], text };
}

const NAMED_POINTER = /\b(?:the |that )?([A-Za-z][A-Za-z-]*(?: [a-z][a-z-]*)?) (recipe|probe)( below)?/g;
const NUMBERED_POINTER = /\b(recipe \d+) below\b/g;
const SELF_POINTER = /\b(?:the|that) (?:loop|recipe|block|probe) below\b|\bthat block\b/;
const SECTION_POINTER = /`## ([A-Za-z][A-Za-z ]*)`/g;

/** Each "<name> recipe" / "<name> probe" mention, with its one- and two-word candidate block names. */
function namedPointers(text: string): { candidates: string[]; below: boolean }[] {
  const numbered = [...text.matchAll(NUMBERED_POINTER)].map((match) => ({ candidates: [match[1]], below: true }));
  const named = [...text.matchAll(NAMED_POINTER)].map((match) => {
    const words = match[1].toLowerCase().split(" ");
    const candidates = [words.join(" "), words[words.length - 1]].map((name) => `${name} ${match[2]}`);
    return { candidates: [...new Set(candidates)], below: match[3] !== undefined };
  });
  return [...numbered, ...named];
}

export interface ResolveOptions {
  withCli: boolean;
  axis?: Axis;
  strategy?: string;
}

const STRATEGIES = "Status strategies";

function strategySection(source: string, body: string, strategy: string): string | undefined {
  if (!supportedStrategies(source).includes(strategy)) return undefined;
  const [shared, ...subsections] = body.split(/^(?=### )/m);
  const lines = shared.trimEnd().split("\n");
  const tableStart = lines.findIndex((line) => line.startsWith("|"));
  const row = lines.filter((line) => line.startsWith(`| \`${strategy}\` |`));
  const own = subsections.find((text) => text.startsWith(`### ${strategy}\n`))?.replace(/^.*\n+/, "");
  return [...lines.slice(0, tableStart + 2), ...row, ...(own === undefined ? [] : ["", own.trimEnd()])].join("\n");
}

export function resolveOperation(adapter: ParsedAdapter, op: string, options: ResolveOptions): Resolution {
  const row = adapter.rows.get(op);
  if (row === undefined) return { ok: false, error: `unknown operation ${op}; known: ${[...adapter.rows.keys()].join(", ")}` };
  if (row.command === UNSUPPORTED || row.command === "") return { ok: false, error: `${op} is not supported by this adapter (—): ${row.notes}` };

  const headings = new Set(adapter.source.split("\n").filter((line) => line.startsWith("## ")).map((line) => line.slice(3).trim()));
  const sections = new Map<string, string>();
  const included: RecipeBlock[] = [];
  const queue = [`${row.command} | ${row.notes}`];
  const add = (blocks: RecipeBlock[]) => {
    for (const block of blocks) {
      if (included.includes(block)) continue;
      included.push(block);
      queue.push(block.text);
    }
  };
  while (queue.length > 0) {
    const text = queue.shift() as string;
    if (SELF_POINTER.test(text)) {
      const own = adapter.blocks.filter((block) => block.ops.includes(op));
      if (own.length === 0) return { ok: false, error: `${op} points to a recipe below the table, but no block below names ${op}` };
      add(own);
    }
    for (const pointer of namedPointers(text)) {
      const matched = pointer.candidates.flatMap((name) => adapter.blocks.filter((block) => block.name === name));
      // A mention without "below" may name a section recipe ("the read recipe of the resolved strategy").
      if (matched.length === 0 && pointer.below) {
        return { ok: false, error: `${op} points to the ${pointer.candidates[0]} below, which this adapter does not define` };
      }
      add(matched);
    }
    for (const match of text.matchAll(SECTION_POINTER)) {
      const heading = match[1].trim();
      if (sections.has(heading) || !headings.has(heading)) continue;
      const body = sectionBody(adapter.source, heading) ?? "";
      if (heading !== STRATEGIES) {
        sections.set(heading, body);
        continue;
      }
      const printed = options.strategy === undefined ? body : strategySection(adapter.source, body, options.strategy);
      if (printed === undefined) return { ok: false, error: `strategy ${options.strategy} is not supported by this adapter` };
      sections.set(heading, printed);
      queue.push(printed);
    }
  }

  sections.delete("Operations");
  const shared = SHARED_SECTION[options.axis ?? "trackers"];
  if (shared !== undefined) {
    sections.delete(shared);
    if (options.withCli) {
      const body = sectionBody(adapter.source, shared);
      if (body === undefined) return { ok: false, error: `${op} needs \`## ${shared}\`, which this adapter does not have` };
      sections.set(shared, body);
    }
  }
  const sectionList = [...sections.keys()].sort();
  if (options.withCli && shared !== undefined) sectionList.unshift(...sectionList.splice(sectionList.indexOf(shared), 1));
  const parts = [
    `${adapter.header}\n${row.raw}`,
    ...included.map((block) => block.text),
    ...sectionList.map((heading) => `## ${heading}\n${(sections.get(heading) as string).trimEnd()}`),
  ];
  return { ok: true, text: `${parts.join("\n\n")}\n`, sections: sectionList };
}
