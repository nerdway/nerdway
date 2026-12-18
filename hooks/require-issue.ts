import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { cacheDir } from "../scripts/lib/cache-dir.ts";
import { renderAllow, renderDeny } from "../scripts/lib/hook-decision.ts";
import { renderContextOutput, type Runtime } from "../scripts/lib/install-check.ts";
import { BUILTIN_ISSUE_GATE, readIssueGate, type IssueGate } from "../scripts/lib/issue-gate.ts";
import { readPlatformFile } from "../scripts/lib/platform-read.ts";

export type Platform = Record<string, unknown>;

export interface GitInvocation {
  subcommand: "commit" | "push";
  args: string[];
  dir: string | null;
}

export interface Probe {
  platformFor: (dir: string) => Platform | null;
  /** The `issue_gate` settings of the repo at `dir`; null when the section is invalid (the gate then fails open). */
  gateFor: (dir: string) => IssueGate | null;
  branchFor: (dir: string) => string | null;
  refExists: (dir: string, ref: string) => boolean;
  /** At most MESSAGE_FILE_LIMIT bytes of the file at an absolute path; null when it cannot be read. */
  readFile: (path: string) => string | null;
  reminded: (sessionId: string) => boolean;
  remember: (sessionId: string) => void;
}

export type MessageSource = { kind: "text"; text: string } | { kind: "file"; path: string } | { kind: "unknown" };

export type GateDecision = { decision: "allow" } | { decision: "deny"; agent: string; user: string };

const OPTIONS_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"]);
const SEPARATORS = new Set([";", "&", "|", "\n", "(", ")", "`"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const PUSH_OPTIONS_WITH_VALUE = new Set(["-o", "--push-option", "--receive-pack", "--exec", "--repo"]);
const PUSH_BEYOND_REFSPECS = new Set(["--all", "--branches", "--mirror"]);
const COMMIT_OPTIONS_WITH_VALUE = new Set([
  "-c",
  "-C",
  "-t",
  "--author",
  "--date",
  "--template",
  "--reuse-message",
  "--reedit-message",
  "--fixup",
  "--squash",
  "--trailer",
  "--cleanup",
  "--pathspec-from-file",
]);
// Short commit options whose value may be glued to them (`-CHEAD`, `-S<keyid>`, `-uno`): the rest of the cluster is that value.
const COMMIT_SHORT_WITH_VALUE = new Set(["c", "C", "t", "S", "u"]);
export const MESSAGE_FILE_LIMIT = 64 * 1024;
export const STAMP_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const YEAR_MONTH = /^(?:19|20)[0-9]{2}-(?:0[1-9]|1[0-2])(?![0-9])/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function trackerOf(platform: Platform): string {
  return typeof platform.tracker === "string" ? platform.tracker : "none";
}

function keyTrackerPrefix(platform: Platform): string | null {
  const tracker = trackerOf(platform);
  const block = tracker === "linear" ? platform.linear : tracker === "jira" ? platform.jira : undefined;
  const raw = isRecord(block) ? (tracker === "linear" ? block.team : block.project) : undefined;
  if (tracker !== "linear" && tracker !== "jira") return null;
  return typeof raw === "string" && /^[A-Za-z][A-Za-z0-9_]*$/.test(raw) ? escapeRegExp(raw) : "[a-z][a-z0-9_]*";
}

export function enforced(platform: Platform | null): platform is Platform {
  return platform !== null && trackerOf(platform) !== "none";
}

function issueNumberAt(name: string, start: number): boolean {
  const digits = /^[0-9]+/.exec(name.slice(start));
  if (digits === null) return false;
  const after = name.slice(start + digits[0].length);
  if (/^\.[0-9]/.test(after)) return false;
  return !YEAR_MONTH.test(name.slice(start));
}

function numberBranchHasIssue(branch: string): boolean {
  const name = branch.startsWith("refs/heads/") ? branch.slice("refs/heads/".length) : branch;
  for (const match of name.matchAll(/(?:^|\/)(?=[0-9])/g)) {
    if (issueNumberAt(name, match.index + match[0].length)) return true;
  }
  for (const match of name.matchAll(/(?<![a-z0-9])issue[-_/#]?(?=[0-9])/gi)) {
    if (issueNumberAt(name, match.index + match[0].length)) return true;
  }
  return false;
}

export function branchHasIssue(branch: string, platform: Platform): boolean {
  const prefix = keyTrackerPrefix(platform);
  if (prefix !== null) {
    return new RegExp(`(?<![a-z0-9])${prefix}-[0-9]+(?![0-9])`, "i").test(branch);
  }
  return numberBranchHasIssue(branch);
}

export function messageHasIssue(message: string, platform: Platform): boolean {
  if (keyTrackerPrefix(platform) !== null) return branchHasIssue(message, platform);
  return /(?<![A-Za-z0-9])(?:AB)?#[0-9]+/.test(message);
}

export function example(platform: Platform): string {
  const tracker = trackerOf(platform);
  if (tracker === "linear") {
    const linear = platform.linear;
    const team = isRecord(linear) && typeof linear.team === "string" ? linear.team : "TEAM";
    return `${team.toLowerCase()}-123-short-title`;
  }
  if (tracker === "jira") {
    const jira = platform.jira;
    const project = isRecord(jira) && typeof jira.project === "string" ? jira.project : "PROJ";
    return `${project.toLowerCase()}-123-short-title`;
  }
  return "123-short-title";
}

export function shellSegments(command: string): string[][] {
  const segments: string[][] = [];
  let tokens: string[] = [];
  let token = "";
  let started = false;
  let quote: "'" | '"' | null = null;
  const endToken = () => {
    if (started) tokens.push(token);
    token = "";
    started = false;
  };
  const endSegment = () => {
    endToken();
    if (tokens.length > 0) segments.push(tokens);
    tokens = [];
  };
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (quote !== null) {
      if (char === quote) quote = null;
      else if (char === "\\" && quote === '"' && index + 1 < command.length) {
        index += 1;
        token += command[index];
      } else token += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (char === "\\" && index + 1 < command.length) {
      index += 1;
      if (command[index] !== "\n") {
        token += command[index];
        started = true;
      }
    } else if (char === "$" && command[index + 1] === "(") {
      endSegment();
      index += 1;
    } else if (SEPARATORS.has(char)) {
      endSegment();
    } else if (char === " " || char === "\t" || char === "\r") {
      endToken();
    } else {
      token += char;
      started = true;
    }
  }
  endSegment();
  return segments;
}

export function gitInvocations(command: string): GitInvocation[] {
  const found: GitInvocation[] = [];
  for (const segment of shellSegments(command)) {
    let index = 0;
    while (index < segment.length && ASSIGNMENT.test(segment[index])) index += 1;
    const program = segment[index] ?? "";
    if (program !== "git" && !program.endsWith("/git")) continue;
    index += 1;
    let dir: string | null = null;
    while (index < segment.length && segment[index].startsWith("-")) {
      const option = segment[index];
      if (OPTIONS_WITH_VALUE.has(option)) {
        if (option === "-C") dir = dir === null ? segment[index + 1] ?? null : resolve(dir, segment[index + 1] ?? ".");
        index += 2;
      } else index += 1;
    }
    const subcommand = segment[index];
    if (subcommand === "commit" || subcommand === "push") {
      found.push({ subcommand, args: segment.slice(index + 1), dir });
    }
  }
  return found;
}

/**
 * Where the message of a `git commit` comes from: the text of `-m`, the file of
 * `-F`, or unknown when the command line does not carry it (the editor, `-F -`,
 * `-C`/`-c`, `--fixup`, `--no-edit`).
 */
export function commitMessageSource(args: string[]): MessageSource {
  const parts: string[] = [];
  let file: string | null = null;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--") break;
    if (arg === "--message" || arg === "--file") {
      const value = args[index + 1] ?? "";
      if (arg === "--message") parts.push(value);
      else file = value;
      index += 1;
    } else if (arg.startsWith("--message=")) {
      parts.push(arg.slice("--message=".length));
    } else if (arg.startsWith("--file=")) {
      file = arg.slice("--file=".length);
    } else if (COMMIT_OPTIONS_WITH_VALUE.has(arg)) {
      index += 1;
    } else if (/^-[A-Za-z]/.test(arg) && !arg.startsWith("--")) {
      for (let at = 1; at < arg.length; at += 1) {
        const flag = arg[at];
        if (flag === "m" || flag === "F") {
          const glued = arg.slice(at + 1);
          const value = glued.length > 0 ? glued : (args[index + 1] ?? "");
          if (glued.length === 0) index += 1;
          if (flag === "m") parts.push(value);
          else file = value;
          break;
        }
        if (COMMIT_SHORT_WITH_VALUE.has(flag)) {
          if (at === arg.length - 1 && (flag === "c" || flag === "C" || flag === "t")) index += 1;
          break;
        }
      }
    }
  }
  if (parts.length > 0) return { kind: "text", text: parts.join("\n") };
  if (file !== null && file.length > 0 && file !== "-") return { kind: "file", path: file };
  return { kind: "unknown" };
}

function commitMessageText(args: string[], dir: string, probe: Probe): string | null {
  const source = commitMessageSource(args);
  if (source.kind === "text") return source.text;
  if (source.kind === "file") return probe.readFile(resolve(dir, source.path));
  return null;
}

interface PushArgs {
  flags: string[];
  refspecs: string[];
}

function pushArgs(args: string[]): PushArgs {
  const flags: string[] = [];
  const positional: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg.startsWith("-")) {
      flags.push(arg);
      if (PUSH_OPTIONS_WITH_VALUE.has(arg)) index += 1;
    } else positional.push(arg);
  }
  return { flags, refspecs: positional.slice(1) };
}

export function pushRefs(args: string[]): string[] {
  return pushArgs(args).refspecs.flatMap((refspec) => refspec.replace(/^\+/, "").split(":"));
}

function isTagSide(name: string, isTag: (name: string) => boolean): boolean {
  if (name.startsWith("refs/tags/")) return name.length > "refs/tags/".length;
  return !name.startsWith("refs/") && name !== "HEAD" && name.length > 0 && isTag(name);
}

function refspecIsTag(refspec: string, isTag: (name: string) => boolean): boolean {
  const spec = refspec.replace(/^\+/, "");
  const colon = spec.indexOf(":");
  if (colon === -1) return isTagSide(spec, isTag);
  const src = spec.slice(0, colon);
  const dst = spec.slice(colon + 1);
  if (dst.startsWith("refs/")) return isTagSide(dst, isTag);
  if (src.length === 0) return isTagSide(dst, isTag);
  return dst.length > 0 && isTagSide(src, isTag);
}

export function tagOnlyPush(args: string[], isTag: (name: string) => boolean): boolean {
  const { flags, refspecs } = pushArgs(args);
  if (flags.some((flag) => PUSH_BEYOND_REFSPECS.has(flag))) return false;
  const specs: string[] = [];
  for (let index = 0; index < refspecs.length; index += 1) {
    if (refspecs[index] === "tag" && index + 1 < refspecs.length) {
      specs.push(`refs/tags/${refspecs[index + 1]}`);
      index += 1;
    } else specs.push(refspecs[index]);
  }
  if (!specs.every((spec) => refspecIsTag(spec, isTag))) return false;
  return specs.length > 0 || flags.includes("--tags");
}

/** An entry is a prefix; one without a trailing `/` (such as `main`) thereby also matches the whole name. */
export function exemptBranch(branch: string, prefixes: readonly string[] = BUILTIN_ISSUE_GATE.exemptPrefixes): boolean {
  const name = branch.startsWith("refs/heads/") ? branch.slice("refs/heads/".length) : branch;
  return prefixes.some((prefix) => prefix.length > 0 && name.startsWith(prefix) && (name.length > prefix.length || !prefix.endsWith("/")));
}

export function noIssueOverride(env: NodeJS.ProcessEnv): boolean {
  return env.NERDWAY_NO_ISSUE === "1";
}

function prefixList(prefixes: readonly string[]): string {
  return prefixes.map((prefix) => `\`${prefix}\``).join(" or ");
}

const CONFIG_KEY = "`issue_gate.enabled: false`";

function denyMessages(invocation: GitInvocation, branch: string, platform: Platform, prefixes: readonly string[]): { agent: string; user: string } {
  const tracker = trackerOf(platform);
  const agent =
    `nerdway blocked git ${invocation.subcommand}: this repository tracks work in ${tracker} (nerdway platform config) ` +
    `and the branch \`${branch}\` carries no issue ID (expected a name like \`${example(platform)}\`). ` +
    "Every change needs an issue first: find or create it (nerdway:issue-writer), tell the user its number, " +
    "then work on its branch (nerdway:issue-start) and commit there. " +
    "Do not rename the branch to a made-up ID. If the user explicitly wants this change without an issue, " +
    `ask them to set ${CONFIG_KEY} in the nerdway config (or add the branch's prefix to \`issue_gate.exempt_prefixes\`), ` +
    "or NERDWAY_NO_ISSUE=1 in the environment the agent runs in and restart the session; do not change either yourself." +
    (prefixes.length > 0 ? ` Commits and pushes on a branch starting with ${prefixList(prefixes)} pass without an issue ID.` : "") +
    (invocation.subcommand === "push"
      ? " A push of tags only always passes (git push origin refs/tags/<tag>, git push origin <tag>, git push --tags); " +
        "--follow-tags pushes the branch as well, so it is judged by the branch."
      : "");
  const user =
    `nerdway: git ${invocation.subcommand} blocked, branch ${branch} has no ${tracker} issue ID ` +
    `(${CONFIG_KEY} in the nerdway config or NERDWAY_NO_ISSUE=1 turns the check off).`;
  return { agent, user };
}

export function decideGate(command: string, cwd: string, env: NodeJS.ProcessEnv, probe: Probe): GateDecision {
  if (noIssueOverride(env)) return { decision: "allow" };
  for (const invocation of gitInvocations(command)) {
    const dir = invocation.dir === null ? cwd : resolve(cwd, invocation.dir);
    const gate = probe.gateFor(dir);
    if (gate === null || !gate.enabled) continue;
    const platform = probe.platformFor(dir);
    if (!enforced(platform)) continue;
    const branch = probe.branchFor(dir);
    if (branch === null || branch.length === 0) continue;
    const exempt = (name: string) => exemptBranch(name, gate.exemptPrefixes);
    if (branchHasIssue(branch, platform) || exempt(branch)) continue;
    if (invocation.subcommand === "commit") {
      const message = commitMessageText(invocation.args, dir, probe);
      if (message === null || messageHasIssue(message, platform)) continue;
    }
    if (invocation.subcommand === "push") {
      const isTag = (name: string) => probe.refExists(dir, `refs/tags/${name}`) && !probe.refExists(dir, `refs/heads/${name}`);
      if (tagOnlyPush(invocation.args, isTag)) continue;
      const refs = pushRefs(invocation.args);
      if (refs.some((ref) => branchHasIssue(ref, platform) || exempt(ref))) continue;
    }
    return { decision: "deny", ...denyMessages(invocation, branch, platform, gate.exemptPrefixes) };
  }
  return { decision: "allow" };
}

export function reminderText(dir: string, env: NodeJS.ProcessEnv, probe: Probe): string {
  if (noIssueOverride(env)) return "";
  const gate = probe.gateFor(dir);
  if (gate === null || !gate.enabled) return "";
  const platform = probe.platformFor(dir);
  if (!enforced(platform)) return "";
  const branch = probe.branchFor(dir);
  if (branch === null || branch.length === 0 || branchHasIssue(branch, platform) || exemptBranch(branch, gate.exemptPrefixes)) return "";
  const exemptBranches = gate.exemptPrefixes.length > 0 ? `branches starting with ${prefixList(gate.exemptPrefixes)} (commit and push), and ` : "";
  return (
    `nerdway: this repository tracks work in ${trackerOf(platform)} (nerdway platform config) and the current branch ` +
    `\`${branch}\` carries no issue ID. If the user's request will change the repository, the first step is an issue ` +
    "in the tracker: find or create it (nerdway:issue-writer) and tell the user its number before you start, " +
    "then work on its branch (nerdway:issue-start). Questions, analysis and reading code need no issue. " +
    `git commit and git push are blocked on a branch without an issue ID unless the user sets ${CONFIG_KEY} ` +
    "in the nerdway config or NERDWAY_NO_ISSUE=1. " +
    `Exempt: ${exemptBranches}a push of tags only ` +
    "(git push origin <tag>, git push origin refs/tags/<tag>, git push --tags) from any branch."
  );
}

export function readInput(raw: string): Record<string, unknown> {
  if (raw.trim().length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function commandOf(input: Record<string, unknown>): string {
  if (typeof input.command === "string") return input.command;
  const toolInput = input.tool_input;
  if (isRecord(toolInput) && typeof toolInput.command === "string") return toolInput.command;
  return "";
}

export function directoryOf(input: Record<string, unknown>, env: NodeJS.ProcessEnv, fallback: string): string {
  if (typeof input.cwd === "string" && input.cwd.length > 0) return input.cwd;
  const roots = input.workspace_roots;
  if (Array.isArray(roots) && typeof roots[0] === "string" && roots[0].length > 0) return roots[0];
  return env.CURSOR_PROJECT_DIR ?? env.CLAUDE_PROJECT_DIR ?? fallback;
}

export function sessionIdOf(input: Record<string, unknown>): string | null {
  return typeof input.session_id === "string" && input.session_id.length > 0 ? input.session_id : null;
}

export type Event = "reminder" | "gate";

export function runHook(runtime: Runtime, event: Event, raw: string, env: NodeJS.ProcessEnv, cwd: string, probe: Probe): string {
  try {
    const input = readInput(raw);
    const dir = directoryOf(input, env, cwd);
    if (event === "reminder") {
      const session = sessionIdOf(input);
      if (session !== null && probe.reminded(session)) return "";
      const text = reminderText(dir, env, probe);
      if (text.length > 0 && session !== null) probe.remember(session);
      return renderContextOutput(text, runtime, { event: "UserPromptSubmit" });
    }
    const decision = decideGate(commandOf(input), dir, env, probe);
    return decision.decision === "deny" ? renderDeny(runtime, decision) : renderAllow(runtime);
  } catch {
    return event === "gate" ? renderAllow(runtime) : "";
  }
}

function git(dir: string, args: string[]): string | null {
  try {
    return execFileSync("git", ["-C", dir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    }).trim();
  } catch {
    return null;
  }
}

export function stampPath(cache: string, sessionId: string): string {
  return join(cache, "reminder", createHash("sha256").update(sessionId).digest("hex"));
}

/** Write the stamp of a reminded session and remove stamps older than STAMP_MAX_AGE_MS; a failure only means a later reminder. */
export function writeStamp(cache: string, sessionId: string, now: number): void {
  try {
    const path = stampPath(cache, sessionId);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "");
    for (const name of readdirSync(dirname(path))) {
      const other = join(dirname(path), name);
      try {
        if (now - statSync(other).mtimeMs > STAMP_MAX_AGE_MS) unlinkSync(other);
      } catch {
        // a stamp removed meanwhile, or one that cannot be read, is left alone
      }
    }
  } catch {
    // an unwritable cache falls back to reminding on every prompt
  }
}

function readHead(path: string, limit: number): string | null {
  let fd: number | null = null;
  try {
    fd = openSync(path, "r");
    const buffer = Buffer.alloc(limit);
    const read = readSync(fd, buffer, 0, limit, 0);
    return buffer.subarray(0, read).toString("utf8");
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

export function gitProbe(pluginRoot: string, env: NodeJS.ProcessEnv = process.env, home: string = homedir()): Probe {
  const tops = new Map<string, string | null>();
  const topOf = (dir: string): string | null => {
    if (!tops.has(dir)) {
      const top = git(dir, ["rev-parse", "--show-toplevel"]);
      tops.set(dir, top === null || top.length === 0 ? null : top);
    }
    return tops.get(dir) ?? null;
  };
  const cache = cacheDir(env, home);
  return {
    platformFor(dir) {
      const top = topOf(dir);
      if (top === null) return null;
      const read = readPlatformFile(pluginRoot, top, env);
      return read.status === "found" ? read.value : null;
    },
    gateFor(dir) {
      const top = topOf(dir);
      if (top === null) return { enabled: true, exemptPrefixes: [...BUILTIN_ISSUE_GATE.exemptPrefixes] };
      const read = readIssueGate(top, env);
      return read.status === "ok" ? read.value : null;
    },
    branchFor(dir) {
      return git(dir, ["branch", "--show-current"]);
    },
    refExists(dir, ref) {
      return git(dir, ["show-ref", "--verify", "--quiet", ref]) !== null;
    },
    readFile(path) {
      return readHead(path, MESSAGE_FILE_LIMIT);
    },
    reminded(sessionId) {
      return existsSync(stampPath(cache, sessionId));
    },
    remember(sessionId) {
      writeStamp(cache, sessionId, Date.now());
    },
  };
}

function argument(args: string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

const invoked = process.argv[1];
if (invoked !== undefined && import.meta.url === pathToFileURL(resolve(invoked)).href) {
  const args = process.argv.slice(2);
  const runtime: Runtime = argument(args, "--runtime") === "cursor" ? "cursor" : "claude";
  const event: Event = argument(args, "--event") === "reminder" ? "reminder" : "gate";
  let output = event === "gate" ? renderAllow(runtime) : "";
  try {
    const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
    output = runHook(runtime, event, readFileSync(0, "utf8"), process.env, process.cwd(), gitProbe(pluginRoot));
  } catch {
    // fail open: the allow (or silence) chosen above stands
  }
  if (output.length > 0) process.stdout.write(`${output}\n`);
}
