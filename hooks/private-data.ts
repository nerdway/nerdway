import { execFileSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { cacheDir } from "../scripts/lib/cache-dir.ts";
import { resolveConfigDir, projectsDir } from "../scripts/lib/config-location.ts";
import { renderAllow, renderDeny, type DenyMessages } from "../scripts/lib/hook-decision.ts";
import { CACHE_TTL_MS, type Runtime } from "../scripts/lib/install-check.ts";
import { readPlatformFile } from "../scripts/lib/platform-read.ts";
import {
  EMPTY_CONTEXT,
  findingLine,
  KIND_LABELS,
  otherProjectKeys,
  parsePrivateTerms,
  projectIds,
  scanText,
  type Finding,
  type ScanContext,
} from "../scripts/lib/private-data.ts";
import { mcpWrite, shellWrites, type WriteText } from "../scripts/lib/tracker-write.ts";
import { parseConfig } from "../scripts/lib/yaml.ts";
import { commandOf, directoryOf, readInput } from "./require-issue.ts";

export type Event = "shell" | "mcp";

export interface GhUser {
  login: string | null;
  email: string | null;
}

export interface PrivateProbe {
  /** The project's nerdway platform config, null when there is none or it cannot be read. */
  platformFor: (dir: string) => Record<string, unknown> | null;
  /** The parsed project configs in the user's config directory. */
  otherConfigs: () => unknown[];
  /** The user's deny-list, `<config dir>/private-terms`. */
  privateTerms: () => string[];
  /** The authenticated `gh` user; null when the lookup failed. */
  ghUser: () => GhUser | null;
  /** At most FILE_LIMIT bytes of the file at an absolute path; null when it cannot be read. */
  readFile: (path: string) => string | null;
}

export const FILE_LIMIT = 256 * 1024;
export const GH_TIMEOUT_MS = 2000;
const MESSAGE_LIMIT = 20;
const CACHE_FILE = "gh-user.json";

export function noPrivateCheck(env: NodeJS.ProcessEnv): boolean {
  return env.NERDWAY_NO_PRIVATE_CHECK === "1";
}

interface Write {
  label: string;
  texts: WriteText[];
  owners: string[];
}

function writesOf(event: Event, input: Record<string, unknown>, dir: string, probe: PrivateProbe): Write[] {
  if (event === "shell") {
    return shellWrites(commandOf(input), dir, probe.readFile).map((write) => ({ label: write.invocation, texts: write.texts, owners: write.owners }));
  }
  const name = typeof input.tool_name === "string" ? input.tool_name : "";
  const write = mcpWrite(name, input.tool_input);
  return write === null ? [] : [{ label: `the MCP tool ${write.tool}`, texts: write.texts, owners: write.owners }];
}

function scan(writes: readonly Write[], context: ScanContext): Finding[] {
  return writes.flatMap((write) => {
    const scoped = { ...context, targetOwners: [...context.targetOwners, ...write.owners] };
    return write.texts.flatMap((entry) => scanText(entry.text, entry.source, scoped));
  });
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function denyMessages(label: string, findings: readonly Finding[]): DenyMessages {
  const shown = findings.slice(0, MESSAGE_LIMIT).map((finding) => `- ${findingLine(finding)}`);
  if (findings.length > MESSAGE_LIMIT) shown.push(`- and ${findings.length - MESSAGE_LIMIT} more`);
  const kinds = [...new Set(findings.map((finding) => KIND_LABELS[finding.kind]))].join(", ");
  const agent =
    `nerdway blocked ${label}: its text holds private data that must not reach the tracker or the code host.\n` +
    `${shown.join("\n")}\n` +
    "Remove each item, or replace it with a placeholder such as <host>, <path> or <token>, and send the text again. " +
    "A private term comes from the user's own list (private-terms in the nerdway config directory). " +
    "If the user wants the text sent as written, ask the user: they can start the agent with NERDWAY_NO_PRIVATE_CHECK=1 " +
    "in its environment, or change their list; do not set the variable or edit the list yourself, and do not send the text another way.";
  const user = `nerdway: ${label} blocked, its text holds ${plural(findings.length, "finding")} of private data (${kinds}); NERDWAY_NO_PRIVATE_CHECK=1 turns the check off.`;
  return { agent, user };
}

export type Decision = { decision: "allow" } | { decision: "deny"; agent: string; user: string };

export function decidePrivate(event: Event, input: Record<string, unknown>, env: NodeJS.ProcessEnv, cwd: string, probe: PrivateProbe): Decision {
  if (noPrivateCheck(env)) return { decision: "allow" };
  const dir = directoryOf(input, env, cwd);
  const writes = writesOf(event, input, dir, probe).filter((write) => write.texts.length > 0);
  if (writes.length === 0) return { decision: "allow" };
  const platform = probe.platformFor(dir);
  const project = platform === null ? null : projectIds(platform);
  const context: ScanContext = {
    ...EMPTY_CONTEXT,
    project,
    otherKeys: project === null ? [] : otherProjectKeys(probe.otherConfigs(), project),
    terms: probe.privateTerms(),
  };
  let findings = scan(writes, context);
  if (findings.some((finding) => finding.kind === "other-owner" || finding.kind === "private-term")) {
    const user = probe.ghUser();
    // A failed lookup leaves the owner unknown, so a repository link may be the user's own: let it pass.
    findings = user === null ? findings.filter((finding) => finding.kind !== "other-owner") : scan(writes, { ...context, allowed: user });
  }
  if (findings.length === 0) return { decision: "allow" };
  return { decision: "deny", ...denyMessages(writes[0].label, findings) };
}

export function runHook(runtime: Runtime, event: Event, raw: string, env: NodeJS.ProcessEnv, cwd: string, probe: PrivateProbe): string {
  try {
    const decision = decidePrivate(event, readInput(raw), env, cwd, probe);
    return decision.decision === "deny" ? renderDeny(runtime, decision) : renderAllow(runtime);
  } catch {
    return renderAllow(runtime);
  }
}

/** The gh user from the cache text: the user, null for a cached failed lookup, undefined when the cache is stale or unreadable. */
export function ghUserFromCache(text: string, now: number): GhUser | null | undefined {
  try {
    const entry = JSON.parse(text) as { checkedAt?: unknown; login?: unknown; email?: unknown };
    if (typeof entry.checkedAt !== "number" || now - entry.checkedAt >= CACHE_TTL_MS || now < entry.checkedAt) return undefined;
    const login = typeof entry.login === "string" && entry.login.length > 0 ? entry.login : null;
    const email = typeof entry.email === "string" && entry.email.length > 0 ? entry.email : null;
    return login === null && email === null ? null : { login, email };
  } catch {
    return undefined;
  }
}

function lookupGhUser(): GhUser | null {
  try {
    const out = execFileSync("gh", ["api", "user", "--jq", "{login: .login, email: .email}"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: GH_TIMEOUT_MS,
    });
    const parsed = JSON.parse(out) as { login?: unknown; email?: unknown };
    const login = typeof parsed.login === "string" && parsed.login.length > 0 ? parsed.login : null;
    const email = typeof parsed.email === "string" && parsed.email.length > 0 ? parsed.email : null;
    return login === null && email === null ? null : { login, email };
  } catch {
    return null;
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

function git(dir: string, args: string[]): string | null {
  try {
    const out = execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).trim();
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

export function privateProbe(pluginRoot: string, env: NodeJS.ProcessEnv = process.env, home: string = homedir(), now: () => number = Date.now): PrivateProbe {
  const configDir = resolveConfigDir(env, process.platform, home);
  const cacheFile = join(cacheDir(env, home), CACHE_FILE);
  return {
    platformFor(dir) {
      const top = git(dir, ["rev-parse", "--show-toplevel"]);
      if (top === null) return null;
      const read = readPlatformFile(pluginRoot, top, env);
      return read.status === "found" ? read.value : null;
    },
    otherConfigs() {
      const configs: unknown[] = [];
      try {
        const root = projectsDir(configDir);
        for (const name of readdirSync(root)) {
          const text = readHead(join(root, name, "config.yml"), FILE_LIMIT);
          if (text === null) continue;
          const parsed = parseConfig(text);
          if (parsed.value !== undefined) configs.push(parsed.value);
        }
      } catch {
        // no projects directory: no other keys
      }
      return configs;
    },
    privateTerms() {
      const text = readHead(join(configDir, "private-terms"), FILE_LIMIT);
      return text === null ? [] : parsePrivateTerms(text);
    },
    ghUser() {
      const cached = readHead(cacheFile, 4096);
      const fromCache = cached === null ? undefined : ghUserFromCache(cached, now());
      if (fromCache !== undefined) return fromCache;
      const user = lookupGhUser();
      try {
        mkdirSync(dirname(cacheFile), { recursive: true });
        writeFileSync(cacheFile, JSON.stringify({ checkedAt: now(), login: user?.login ?? null, email: user?.email ?? null }));
      } catch {
        // an unwritable cache only means another lookup next time
      }
      return user;
    },
    readFile(path) {
      return readHead(path, FILE_LIMIT);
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
  const event: Event = argument(args, "--event") === "mcp" ? "mcp" : "shell";
  let output = renderAllow(runtime);
  try {
    const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
    output = runHook(runtime, event, readFileSync(0, "utf8"), process.env, process.cwd(), privateProbe(pluginRoot));
  } catch {
    // fail open: the allow chosen above stands
  }
  if (output.length > 0) process.stdout.write(`${output}\n`);
}
