// Turns a shell command or an MCP tool call into the texts it sends to a
// tracker or VCS host. Pure, apart from the `readFile` the caller passes in.
// `hooks/private-data.ts` scans what this returns with `scripts/lib/private-data.ts`.

import { resolve } from "node:path";

import { shellSegments } from "./shell-segments.ts";

export interface WriteText {
  /** `argument --body`, `argument 1`, `field body`, `file body.md`, `heredoc`, `tool_input.body`. */
  source: string;
  text: string;
}

export interface ShellWrite {
  /** The program and its subcommand words, such as `gh issue comment` or `gh api`. */
  invocation: string;
  texts: WriteText[];
  /** Owners the write targets (`-R owner/repo`, `repos/<owner>/...`), lower case. */
  owners: string[];
}

export interface McpWrite {
  /** The tool name without its server part. */
  tool: string;
  texts: WriteText[];
  owners: string[];
}

export type ReadFile = (path: string) => string | null;

/** The subcommands that send text, per CLI the adapters drive. */
const WRITE_COMMANDS: Readonly<Record<string, readonly (readonly string[])[]>> = {
  gh: [
    ["issue", "create"], ["issue", "edit"], ["issue", "comment"], ["issue", "close"],
    ["pr", "create"], ["pr", "edit"], ["pr", "comment"], ["pr", "review"], ["pr", "close"], ["pr", "merge"],
    ["api"],
  ],
  glab: [
    ["issue", "create"], ["issue", "update"], ["issue", "note"], ["issue", "close"],
    ["mr", "create"], ["mr", "update"], ["mr", "note", "create"], ["mr", "close"], ["mr", "merge"],
    ["api"],
  ],
  linearis: [["issues", "create"], ["issues", "update"], ["issues", "discuss"], ["comments", "create"]],
  acli: [["jira", "workitem", "create"], ["jira", "workitem", "edit"], ["jira", "workitem", "comment", "create"], ["jira", "workitem", "comment", "update"]],
  az: [["repos", "pr", "create"], ["repos", "pr", "update"], ["boards", "work-item", "create"], ["boards", "work-item", "update"], ["devops", "invoke"]],
};

export const WRITE_CLIS: readonly string[] = Object.keys(WRITE_COMMANDS);

const FILE_FLAGS = new Set(["--body-file", "--description-file", "--in-file", "--input", "--from-file", "--from-json"]);
const FIELD_FLAGS = new Set(["-f", "-F", "--field", "--raw-field"]);
const METHOD_FLAGS = new Set(["-X", "--method"]);
const READ_METHODS = new Set(["GET", "HEAD"]);
export const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const HEREDOC_TOKEN = /^<<HEREDOC:(\d+)$/;
const HEREDOC_MARKER = /(?<!<)<<(-?)[ \t]*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2/g;

interface Parsed {
  command: string;
  bodies: string[];
}

/** Cut heredoc bodies out of a command; each marker becomes the token `<<HEREDOC:<i>`. A marker without its end line stays as it is. */
export function extractHeredocs(command: string): Parsed {
  const lines = command.split("\n");
  const out: string[] = [];
  const bodies: string[] = [];
  let index = 0;
  while (index < lines.length) {
    let line = lines[index];
    index += 1;
    const markers = [...line.matchAll(HEREDOC_MARKER)];
    if (markers.length === 0) {
      out.push(line);
      continue;
    }
    const replacements: Array<{ at: number; length: number; token: string }> = [];
    let next = index;
    for (const marker of markers) {
      const strip = marker[1] === "-";
      const delimiter = marker[3];
      let end = -1;
      for (let at = next; at < lines.length; at += 1) {
        const candidate = (strip ? lines[at].replace(/^\t+/, "") : lines[at]).trimEnd();
        if (candidate === delimiter) {
          end = at;
          break;
        }
      }
      if (end === -1) continue;
      replacements.push({ at: marker.index, length: marker[0].length, token: `<<HEREDOC:${bodies.length}` });
      bodies.push(lines.slice(next, end).join("\n"));
      next = end + 1;
    }
    for (const { at, length, token } of replacements.reverse()) line = `${line.slice(0, at)}${token}${line.slice(at + length)}`;
    out.push(line);
    index = next;
  }
  return { command: out.join("\n"), bodies };
}

export function programName(token: string): string {
  const name = token.split(/[\\/]/).pop() ?? token;
  return name.replace(/\.(?:exe|cmd)$/i, "");
}

function matchedWords(program: string, args: readonly string[]): readonly string[] | null {
  const table = WRITE_COMMANDS[program];
  if (table === undefined) return null;
  return table.find((words) => words.every((word, at) => args[at] === word)) ?? null;
}

function flagValue(args: readonly string[], names: ReadonlySet<string>): string | null {
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at];
    if (names.has(arg)) return args[at + 1] ?? null;
    for (const name of names) {
      if (name.startsWith("--") && arg.startsWith(`${name}=`)) return arg.slice(name.length + 1);
      if (!name.startsWith("--") && arg.startsWith(name) && arg.length > name.length) return arg.slice(name.length);
    }
  }
  return null;
}

function isApiWrite(args: readonly string[]): boolean {
  const method = flagValue(args, METHOD_FLAGS);
  if (method !== null) return !READ_METHODS.has(method.toUpperCase());
  return args.some((arg) => FIELD_FLAGS.has(arg) || FILE_FLAGS.has(arg) || /^--(?:raw-)?field=|^--input=|^-[fF]./.test(arg));
}

function isInvokeWrite(args: readonly string[]): boolean {
  const method = flagValue(args, new Set(["--http-method"]));
  return method !== null && !READ_METHODS.has(method.toUpperCase());
}

function ownerOfRepo(value: string): string | null {
  const parts = value.split("/").filter((part) => part.length > 0);
  if (parts.length === 0) return null;
  const owner = parts.length >= 3 && parts[0].includes(".") ? parts[1] : parts[0];
  return owner.toLowerCase();
}

interface Context {
  cwd: string;
  bodies: string[];
  written: Map<string, string>;
  readFile: ReadFile;
}

function readPath(path: string, context: Context): string | null {
  const full = resolve(context.cwd, path);
  return context.written.get(full) ?? context.readFile(full);
}

function stdinOf(segment: readonly string[], context: Context): string | null {
  for (let at = 0; at < segment.length; at += 1) {
    const heredoc = HEREDOC_TOKEN.exec(segment[at]);
    if (heredoc !== null) return context.bodies[Number(heredoc[1])] ?? null;
    if (segment[at] === "<" && segment[at + 1] !== undefined) return readPath(segment[at + 1], context);
  }
  return null;
}

const CAT_HEREDOC = /\$\(\s*cat\s+<<HEREDOC:(\d+)\s*\)/g;
const CAT_FILE = /\$\(\s*(?:cat\s+|<\s*)([^\s()]+)\s*\)|`cat\s+([^\s`]+)\s*`/g;

/** The text of one argument: `$(cat <file>)` and `$(cat <<EOF ...)` become their own sources, the rest is text. */
function argumentTexts(value: string, label: string, context: Context): WriteText[] {
  const found: WriteText[] = [];
  let rest = value.replace(CAT_HEREDOC, (_match, index: string) => {
    const body = context.bodies[Number(index)];
    if (body !== undefined) found.push({ source: "heredoc", text: body });
    return "";
  });
  rest = rest.replace(CAT_FILE, (_match, first: string | undefined, second: string | undefined) => {
    const path = first ?? second ?? "";
    const text = readPath(path, context);
    if (text !== null) found.push({ source: `file ${path}`, text });
    return "";
  });
  if (rest.trim().length > 0) found.push({ source: label, text: rest.trim() });
  return found;
}

function fileText(path: string, segment: readonly string[], context: Context): WriteText[] {
  if (path === "-") {
    const stdin = stdinOf(segment, context);
    return stdin === null ? [] : [{ source: "heredoc", text: stdin }];
  }
  const text = readPath(path, context);
  return text === null ? [] : [{ source: `file ${path}`, text }];
}

function fieldTexts(value: string, typed: boolean, segment: readonly string[], context: Context): WriteText[] {
  const equals = value.indexOf("=");
  const key = equals === -1 ? value : value.slice(0, equals);
  const content = equals === -1 ? "" : value.slice(equals + 1);
  if (typed && content.startsWith("@")) return fileText(content.slice(1), segment, context);
  return content.length > 0 ? argumentTexts(content, `field ${key}`, context) : [];
}

function writeTexts(program: string, words: readonly string[], args: readonly string[], segment: readonly string[], context: Context): { texts: WriteText[]; owners: string[] } {
  const api = words[0] === "api";
  const fileFlags = new Set(FILE_FLAGS);
  if (program === "gh" && !api) fileFlags.add("-F");
  const texts: WriteText[] = [];
  const owners: string[] = [];
  let position = 0;
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at];
    if (HEREDOC_TOKEN.test(arg) || arg === "<") {
      if (arg === "<") at += 1;
      continue;
    }
    const glued = api && /^-[fFX]./.test(arg);
    const equals = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const flag = glued ? arg.slice(0, 2) : equals === -1 ? arg : arg.slice(0, equals);
    const inline = glued ? arg.slice(2) : equals === -1 ? null : arg.slice(equals + 1);
    const value = (): string | null => {
      if (inline !== null) return inline;
      at += 1;
      return args[at] ?? null;
    };
    if (fileFlags.has(flag)) {
      const path = value();
      if (path !== null) texts.push(...fileText(path, segment, context));
    } else if (api && FIELD_FLAGS.has(flag)) {
      const field = value();
      if (field !== null) texts.push(...fieldTexts(field, flag === "-F" || flag === "--field", segment, context));
    } else if (api && METHOD_FLAGS.has(flag)) {
      value();
    } else if (flag === "-R" || flag === "--repo") {
      const repo = value();
      const owner = repo === null ? null : ownerOfRepo(repo);
      if (owner !== null) owners.push(owner);
    } else if (arg.startsWith("-") && arg !== "-") {
      if (inline !== null) texts.push(...argumentTexts(inline, `argument ${flag}`, context));
      else {
        const next = args[at + 1];
        if (next !== undefined && !next.startsWith("-") && !HEREDOC_TOKEN.test(next) && next !== "<") {
          at += 1;
          texts.push(...argumentTexts(next, `argument ${arg}`, context));
        }
      }
    } else {
      position += 1;
      if (api) {
        const repos = /^\/?repos\/([^/]+)\//.exec(arg);
        if (repos !== null) owners.push(repos[1].toLowerCase());
      }
      texts.push(...argumentTexts(arg, `argument ${position}`, context));
    }
  }
  const stdin = stdinOf(segment, context);
  if (stdin !== null && !texts.some((entry) => entry.source === "heredoc" && entry.text === stdin)) texts.push({ source: "heredoc", text: stdin });
  return { texts, owners };
}

function redirectTarget(segment: readonly string[]): string | null {
  for (let at = 0; at < segment.length; at += 1) {
    const token = segment[at];
    if (token === ">" || token === ">>") return segment[at + 1] ?? null;
    const glued = /^>>?(.+)$/.exec(token);
    if (glued !== null) return glued[1];
  }
  return null;
}

/** The writes of a shell command, in order, with the text each one sends. */
export function shellWrites(command: string, cwd: string, readFile: ReadFile): ShellWrite[] {
  const parsed = extractHeredocs(command);
  const context: Context = { cwd, bodies: parsed.bodies, written: new Map(), readFile };
  const writes: ShellWrite[] = [];
  for (const segment of shellSegments(parsed.command)) {
    let start = 0;
    while (start < segment.length && ASSIGNMENT.test(segment[start])) start += 1;
    const program = programName(segment[start] ?? "");
    const args = segment.slice(start + 1);
    if (program === "cd") {
      if (args[0] !== undefined && args[0] !== "-") context.cwd = resolve(context.cwd, args[0]);
      continue;
    }
    if (program === "cat" || program === "tee") {
      const heredoc = segment.map((token) => HEREDOC_TOKEN.exec(token)).find((match) => match !== null);
      const target = program === "tee" ? (args.find((arg) => !arg.startsWith("-") && !arg.startsWith(">") && !HEREDOC_TOKEN.test(arg)) ?? null) : redirectTarget(args);
      if (heredoc !== undefined && heredoc !== null && target !== null) context.written.set(resolve(context.cwd, target), context.bodies[Number(heredoc[1])] ?? "");
      continue;
    }
    const words = matchedWords(program, args);
    if (words === null) continue;
    const rest = args.slice(words.length);
    if (words[0] === "api" && !isApiWrite(rest)) continue;
    if (words[0] === "devops" && !isInvokeWrite(rest)) continue;
    const { texts, owners } = writeTexts(program, words, rest, segment, context);
    writes.push({ invocation: [program, ...words].join(" "), texts, owners });
  }
  return writes;
}

const VERBS = new Set(["create", "update", "edit", "add", "post", "write", "reply", "submit", "save"]);
const NOUNS = new Set(["issue", "pull", "merge", "review", "comment", "pr", "mr", "workitem"]);

/** The tool name without its server part (`<prefix>__<server>__<tool>` gives `<tool>`). */
export function toolName(name: string): string {
  const parts = name.split("__").filter((part) => part.length > 0);
  return parts.length === 0 ? name : parts[parts.length - 1];
}

export function toolWords(name: string): string[] {
  return toolName(name)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word.length > 0)
    .map((word) => word.toLowerCase());
}

function singular(word: string): string {
  return word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word;
}

/** A tool that creates or changes an issue, a pull or merge request, a review or a comment, by the words of its name. */
export function isTrackerWriteTool(name: string): boolean {
  const words = toolWords(name).map(singular);
  const nouns = words.map((word, at) => (word === "work" && words[at + 1] === "item" ? "workitem" : word));
  return words.some((word) => VERBS.has(word)) && nouns.some((word) => NOUNS.has(word));
}

const MCP_STRING_LIMIT = 500;

function walk(value: unknown, path: string, out: WriteText[], depth: number): void {
  if (out.length >= MCP_STRING_LIMIT || depth > 8) return;
  if (typeof value === "string") {
    if (value.length > 0) out.push({ source: path, text: value });
  } else if (Array.isArray(value)) {
    value.forEach((item, at) => walk(item, `${path}[${at}]`, out, depth + 1));
  } else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) walk(item, `${path}.${key}`, out, depth + 1);
  }
}

/** The texts of an MCP tool call that writes to a tracker; null for any other tool. A JSON string input (Cursor) is parsed first. */
export function mcpWrite(name: string, input: unknown): McpWrite | null {
  if (!isTrackerWriteTool(name)) return null;
  let value = input;
  if (typeof input === "string") {
    try {
      value = JSON.parse(input);
    } catch {
      value = input;
    }
  }
  const texts: WriteText[] = [];
  walk(value, "tool_input", texts, 0);
  const owners: string[] = [];
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const owner = (value as Record<string, unknown>).owner;
    if (typeof owner === "string" && owner.length > 0) owners.push(owner.toLowerCase());
  }
  return { tool: toolName(name), texts, owners };
}
