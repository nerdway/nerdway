import { homedir } from "node:os";
import { resolve } from "node:path";

import { remotePath } from "./config-location.ts";
import { MERGE_METHODS } from "./merge-method.ts";
import { shellSegments } from "./shell-segments.ts";
import { ASSIGNMENT, extractHeredocs, programName, toolName, toolWords } from "./tracker-write.ts";

export interface MergeCall {
  label: string;
  vcs: "github" | "gitlab" | "ado" | null;
  methods: string[];
  dir: string;
  repo: string | null;
}

interface Script {
  text: string;
  substitutions: Script[];
}

interface Arguments {
  words: string[];
  flags: Map<string, string>;
}

interface FlagTable {
  shorts: Readonly<Record<string, string>>;
  valued: ReadonlySet<string>;
}

type Reading = Pick<MergeCall, "label" | "methods" | "repo">;

const SUBSTITUTION = /\0(\d+)\0/g;
const WORD_BREAK = /[\s;&|()`]/;
const REDIRECT_START = /(?:^|[\s;&|()`<>])\d*$/;

function readScript(command: string): Script {
  let at = 0;
  const read = (closer: string | null): Script => {
    const substitutions: Script[] = [];
    let text = "";
    let quote: string | null = null;
    while (at < command.length) {
      const char = command[at];
      if (char === "\\" && quote !== "'") {
        text += command.slice(at, at + 2);
        at += 2;
        continue;
      }
      const parenthesis = (char === "$" && command[at + 1] === "(") || (char === "(" && quote === null);
      const opens = char === "`" && closer !== "`" ? "`" : parenthesis ? ")" : null;
      if (opens !== null && quote !== "'") {
        at += char === "$" ? 2 : 1;
        text += `\0${substitutions.length}\0`;
        substitutions.push(read(opens));
        continue;
      }
      at += 1;
      if (quote !== null) {
        if (char === quote) quote = null;
      } else if (char === closer) {
        break;
      } else if (char === "'" || char === '"') {
        quote = char;
      } else if (char === "#" && (text === "" || WORD_BREAK.test(text.slice(-1)))) {
        while (at < command.length && command[at] !== "\n") at += 1;
        continue;
      } else if (char === "&" && (text.endsWith(">") || command[at] === ">")) {
        continue;
      } else if ((char === "<" || char === ">") && !REDIRECT_START.test(text)) {
        text += " ";
      }
      text += char;
    }
    return { text, substitutions };
  };
  return read(null);
}

const GH_FLAGS: FlagTable = {
  shorts: { m: "merge", s: "squash", r: "rebase", A: "author-email", b: "body", F: "body-file", t: "subject", R: "repo", h: "help" },
  valued: new Set(["author-email", "body", "body-file", "subject", "match-head-commit", "repo"]),
};

const GLAB_FLAGS: FlagTable = {
  shorts: { s: "squash", r: "rebase", m: "message", R: "repo", h: "help" },
  valued: new Set(["message", "squash-message", "sha", "repo"]),
};

function readFlags(args: readonly string[], table: FlagTable): Arguments {
  const words: string[] = [];
  const flags = new Map<string, string>();
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at];
    if (arg === "--") {
      words.push(...args.slice(at + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const [name] = arg.slice(2).split("=", 1);
      if (arg.includes("=")) flags.set(name, arg.slice(name.length + 3));
      else if (table.valued.has(name)) flags.set(name, args[(at += 1)] ?? "");
      else flags.set(name, "true");
    } else if (arg.startsWith("-") && arg.length > 1) {
      for (let index = 1; index < arg.length; index += 1) {
        const name = table.shorts[arg[index]] ?? arg[index];
        const rest = arg.slice(index + 1);
        if (table.valued.has(name)) flags.set(name, rest.length > 0 ? rest.replace(/^=/, "") : (args[(at += 1)] ?? ""));
        else flags.set(name, rest.startsWith("=") ? rest.slice(1) : "true");
        if (table.valued.has(name) || rest.startsWith("=")) break;
      }
    } else words.push(arg);
  }
  return { words, flags };
}

function readAzFlags(args: readonly string[]): Arguments {
  const words: string[] = [];
  const flags = new Map<string, string>();
  let bare: string | null = null;
  for (const arg of args) {
    const flag = /^--?([A-Za-z][\w-]*)(?:=([\s\S]*))?$/.exec(arg);
    if (flag !== null) {
      flags.set(flag[1], flag[2] ?? "true");
      bare = flag[2] === undefined ? flag[1] : null;
    } else if (/^\d*[<>]/.test(arg)) bare = null;
    else if (bare !== null) {
      flags.set(bare, arg);
      bare = null;
    } else if (flags.size === 0) words.push(arg);
  }
  return { words, flags };
}

class Unreadable extends Error {}

function isOn(flags: ReadonlyMap<string, string>, name: string): boolean {
  const value = flags.get(name) ?? "false";
  if (/^(?:1|t|true)$/i.test(value)) return true;
  if (/^(?:0|f|false)$/i.test(value)) return false;
  throw new Unreadable(name);
}

function repoName(value: string): string {
  const parts = remotePath(value.replace(/\/(?:pull|-\/merge_requests)\/.*$/, "")).split("/");
  return (parts.length > 2 && parts[0].includes(".") ? parts.slice(1) : parts).join("/");
}

function namedRepo({ words, flags }: Arguments, fallback?: string): string | null {
  const named = words.find((word) => /^https?:\/\//i.test(word)) ?? flags.get("repo") ?? fallback;
  return named === undefined ? null : repoName(named);
}

function ghMerge(args: readonly string[], assignments: readonly string[]): Reading | null {
  const read = readFlags(args, GH_FLAGS);
  if (read.words[0] !== "pr" || read.words[1] !== "merge") return null;
  if (isOn(read.flags, "help") || isOn(read.flags, "disable-auto")) return null;
  const variable = assignments.findLast((assignment) => assignment.startsWith("GH_REPO="))?.slice("GH_REPO=".length);
  return { label: "gh pr merge", methods: MERGE_METHODS.filter((name) => isOn(read.flags, name)), repo: namedRepo(read, variable) };
}

function glabMerge(args: readonly string[]): Reading | null {
  const read = readFlags(args, GLAB_FLAGS);
  const [group, verb] = read.words;
  if (group !== "mr" || (verb !== "merge" && verb !== "accept") || isOn(read.flags, "help")) return null;
  const methods = ["squash", "rebase"].filter((name) => isOn(read.flags, name));
  return { label: `glab mr ${verb}`, methods: methods.length > 0 ? methods : ["merge"], repo: namedRepo(read) };
}

function azMerge(args: readonly string[]): Reading | null {
  const { words, flags } = readAzFlags(args);
  if (words.join(" ") !== "repos pr update" || flags.has("h") || flags.has("help")) return null;
  if (flags.get("status")?.toLowerCase() !== "completed" && !isOn(flags, "auto-complete")) return null;
  const organization = flags.get("org") ?? flags.get("organization");
  const legacy = /^https?:\/\/([^./]+)\.visualstudio\.com/i.exec(organization ?? "");
  const repo = organization === undefined ? null : (legacy?.[1] ?? repoName(organization));
  return { label: "az repos pr update", methods: [isOn(flags, "squash") ? "squash" : "merge"], repo };
}

const CLIS = {
  gh: { vcs: "github", read: ghMerge },
  glab: { vcs: "gitlab", read: glabMerge },
  az: { vcs: "ado", read: azMerge },
} as const;

function readOrNull(read: () => Reading | null): Reading | null {
  try {
    return read();
  } catch (error) {
    if (error instanceof Unreadable) return null;
    throw error;
  }
}

const PREFIX = /^(?:if|then|elif|else|while|until|do|\{|!|env|command|nice|nohup|time|timeout|-.*|\d+(?:\.\d+)?[smhd]?)$/;

function cdTarget(args: readonly string[], home: string): string {
  const target = args.find((arg) => arg === "-" || !arg.startsWith("-")) ?? "~";
  return target.replace(/^~(?=\/|$)/, () => home);
}

function scriptMerges(script: Script, cwd: string, home: string): MergeCall[] {
  const merges: MergeCall[] = [];
  let dir = cwd;
  for (const segment of shellSegments(script.text)) {
    for (const [, index] of segment.join(" ").matchAll(SUBSTITUTION)) merges.push(...scriptMerges(script.substitutions[Number(index)], dir, home));
    const start = segment.findIndex((token) => !ASSIGNMENT.test(token) && !PREFIX.test(token));
    if (start === -1) continue;
    const program = programName(segment[start]);
    const args = segment.slice(start + 1);
    if (program === "cd") dir = resolve(dir, cdTarget(args, home));
    if (program !== "gh" && program !== "glab" && program !== "az") continue;
    const { vcs, read } = CLIS[program];
    const merge = readOrNull(() => read(args, segment.slice(0, start)));
    if (merge !== null) merges.push({ ...merge, vcs, dir });
  }
  return merges;
}

export function shellMerges(command: string, cwd: string, home: string = homedir()): MergeCall[] {
  return scriptMerges(readScript(extractHeredocs(command).command), cwd, home);
}

const REQUEST_NOUN = /\b(?:pull requests?|merge requests?|prs?|mrs?)\b/;
const MERGE_VERB = /\b(?:merge|automerge|accept|complete)\b/;
const OTHER_VERB = /\b(?:get|list|read|check|create|update|disable|cancel)\b/;
const UPDATE_VERB = /\b(?:update|edit|write)\b/;
const MERGED_STATE = /^(?:completed?|merged?)$/i;
const METHOD_KEYS = ["merge_method", "mergeMethod", "method", "merge_strategy", "mergeStrategy"];
const MCP_METHODS: Readonly<Record<string, string>> = {
  merge: "merge",
  nofastforward: "merge",
  squash: "squash",
  rebase: "rebase",
  rebasemerge: "rebase-merge",
  fastforward: "fast-forward",
};

function completesRequest(fields: Record<string, unknown>): boolean {
  const states = [fields.action, fields.status, fields.state];
  const switches = [fields.autoComplete, fields.auto_complete, fields.autoMerge, fields.auto_merge];
  return states.some((value) => typeof value === "string" && MERGED_STATE.test(value)) || switches.includes(true);
}

function isMerge(name: string, fields: Record<string, unknown>): boolean {
  const words = toolWords(name).join(" ");
  const rest = words.replace(REQUEST_NOUN, "");
  if (rest === words) return false;
  return (MERGE_VERB.test(rest) && !OTHER_VERB.test(rest)) || (UPDATE_VERB.test(rest) && completesRequest(fields));
}

function mcpFields(input: unknown): Record<string, unknown> | null {
  try {
    const value: unknown = typeof input === "string" ? JSON.parse(input) : (input ?? {});
    if (typeof value !== "object" || value === null) return null;
    return Object.assign({}, value, (value as Record<string, unknown>).completionOptions);
  } catch {
    return null;
  }
}

function mcpRepo(fields: Record<string, unknown>): string | null {
  const named = [fields.repo, fields.repository, fields.project_id].find((value) => typeof value === "string");
  if (named === undefined) return null;
  const path = repoName(named as string);
  if (path.includes("/")) return path;
  return typeof fields.owner === "string" ? `${fields.owner}/${path}` : null;
}

export function mcpMerge(name: string, input: unknown, dir: string): MergeCall | null {
  const fields = mcpFields(input);
  if (fields === null || !isMerge(name, fields)) return null;
  const named = METHOD_KEYS.map((key) => fields[key]).find((value) => typeof value === "string") as string | undefined;
  const method = named === undefined ? undefined : MCP_METHODS[named.toLowerCase().replace(/[_-]/g, "")];
  if (named !== undefined && method === undefined) return null;
  const methods = method === undefined ? [] : [method];
  if (fields.squash === true) methods.push("squash");
  return { label: `the MCP tool ${toolName(name)}`, vcs: null, methods: methods.length > 0 ? methods : ["merge"], dir, repo: mcpRepo(fields) };
}
