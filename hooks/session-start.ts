import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

import { cacheDir } from "../scripts/lib/cache-dir.ts";
import { renderContextOutput, type Runtime } from "../scripts/lib/install-check.ts";
import { hasProjectConfigPath, projectConfigLocation, resolveSlugMovingFile } from "../scripts/lib/config-location.ts";
import { migrateLegacyProjectConfigs, resolveConfigDir, resolveSlug, resolveVault } from "../scripts/lib/nerdway-config.ts";
import { detectMachine } from "../scripts/lib/workstation.ts";

const ALWAYS = new Set(["Purpose", "Stack", "Commands", "Conventions", "Active context"]);

/** What the drain nudge needs; the hook asks the tracker nothing. */
export interface DrainProbe {
  workstation: boolean;
  configured: boolean;
  stampPath: string;
  now: number;
}

export interface SessionOptions {
  vault: string;
  connector?: string | null;
  enabled?: boolean;
  drain?: DrainProbe;
  aliasesPath: string;
  killSwitchPath: string;
  budget: number;
  projectDir: string;
  gitRemote?: (projectDir: string) => string;
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function pythonString(text: string): string {
  let out = '"';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (char === '"') out += '\\"';
    else if (char === "\\") out += "\\\\";
    else if (char === "\b") out += "\\b";
    else if (char === "\f") out += "\\f";
    else if (char === "\n") out += "\\n";
    else if (char === "\r") out += "\\r";
    else if (char === "\t") out += "\\t";
    else if (code < 0x20 || code > 0x7e) out += pythonCodePoint(code);
    else out += char;
  }
  return `${out}"`;
}

function pythonCodePoint(code: number): string {
  if (code <= 0xffff) return `\\u${code.toString(16).padStart(4, "0")}`;
  const rest = code - 0x10000;
  const high = 0xd800 + (rest >> 10);
  const low = 0xdc00 + (rest & 0x3ff);
  return `\\u${high.toString(16).padStart(4, "0")}\\u${low.toString(16).padStart(4, "0")}`;
}

function sessionJson(context: string): string {
  return `{${pythonString("additional_context")}: ${pythonString(context)}}\n`;
}

function rstripNewlines(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === "\n") end -= 1;
  return text.slice(0, end);
}

export function trimPage(content: string, path: string): string {
  const blocks: Array<{ head: string | null; lines: string[] }> = [];
  let head: string | null = null;
  let lines: string[] = [];
  for (const line of content.split(/(?<=\n)/)) {
    if (line.startsWith("## ")) {
      blocks.push({ head, lines });
      head = line.slice(3).trim();
      lines = [line];
    } else {
      lines.push(line);
    }
  }
  blocks.push({ head, lines });

  const kept: string[] = [];
  const omitted: string[] = [];
  for (const block of blocks) {
    if (block.head === null || ALWAYS.has(block.head)) kept.push(...block.lines);
    else omitted.push(block.head);
  }
  let out = `${rstripNewlines(kept.join(""))}\n`;
  if (omitted.length > 0) {
    out += `\n[omitted: ${omitted.join(", ")} — read ${path} before debugging or when a decision's rationale matters]\n`;
  }
  return out;
}

function decodeDropIncomplete(bytes: Buffer): string {
  let end = bytes.length;
  if (end === 0) return "";
  let index = end - 1;
  let continuation = 0;
  while (index >= 0 && (bytes[index] & 0xc0) === 0x80) {
    continuation += 1;
    index -= 1;
  }
  if (index < 0) return "";
  const lead = bytes[index] ?? 0;
  const needed = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
  if (continuation + 1 < needed) end = index;
  return bytes.subarray(0, end).toString("utf8");
}

export function enforceBudget(content: string, budget: number, path: string): string {
  const raw = Buffer.from(content, "utf8");
  if (raw.length <= budget) return content;
  const marker = `\n[truncated — read full page: ${path}]\n`;
  const cut = Math.max(0, budget - Buffer.byteLength(marker));
  return decodeDropIncomplete(raw.subarray(0, cut)) + marker;
}

function insideVault(projectDir: string, vault: string): boolean {
  if (!isDir(vault)) return false;
  try {
    const projectReal = realpathSync(projectDir);
    const vaultReal = realpathSync(vault);
    return `${projectReal}${sep}`.startsWith(`${vaultReal}${sep}`);
  } catch {
    return false;
  }
}

const DRAIN_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const DRAIN_LINE = "nerdway: this workstation has the live wiki; drain pending guides: `/nerdway:nerd-personal-docs drain`";

function drainNudge(options: SessionOptions): string {
  const drain = options.drain;
  if (drain === undefined || !drain.workstation || !drain.configured || !isDir(options.vault)) return "";
  try {
    if (drain.now - statSync(drain.stampPath).mtimeMs < DRAIN_INTERVAL_MS) return "";
  } catch {
    // no stamp yet
  }
  try {
    mkdirSync(dirname(drain.stampPath), { recursive: true });
    writeFileSync(drain.stampPath, `${new Date(drain.now).toISOString()}\n`);
    const seconds = drain.now / 1000;
    utimesSync(drain.stampPath, seconds, seconds);
  } catch {
    return "";
  }
  return DRAIN_LINE;
}

export const TRIGGERS_FILE = "skills/nerdbrain-wiki/triggers.md";

function buildContext(options: SessionOptions): string {
  if (options.enabled === false) return "";
  if (isFile(options.killSwitchPath) || isFile(join(options.projectDir, ".nerdbrain-disabled"))) return "";
  if (insideVault(options.projectDir, options.vault)) return "";

  const slug = resolveSlug(options.projectDir, {
    aliasesPath: options.aliasesPath,
    gitRemote: options.gitRemote,
  });
  const tier = isDir(options.vault) ? "file" : "none";
  const pagePath = join(options.vault, "entities", "projects", `${slug}.md`);
  let page = readText(pagePath) ?? "";
  if (page.length > 0) page = rstripNewlines(trimPage(page, pagePath));

  let ctx = "## Nerdbrain second brain — session context\n\n";
  ctx += `slug: \`${slug}\`\n`;
  ctx += `tier: \`${tier}\`\n`;
  ctx += "\n";
  if (page.length > 0) {
    ctx += "## Project page from nerdbrain wiki\n\n";
    ctx += `${page}\n\n`;
    ctx += `_Path: \`entities/projects/${slug}.md\` in the wiki directory \`${options.vault}\`. To update it, follow the write triggers in the nerdway plugin's \`${TRIGGERS_FILE}\` and invoke the \`nerdbrain-wiki\` skill for the procedure._\n`;
  } else if (tier === "none") {
    ctx += "## Nerdbrain vault not on this machine\n\n";
    const reach = options.connector
      ? `The vault connector \`${options.connector}\` (\`wiki.connector\` names \`${options.connector}\`), an MCP server that reads and writes the wiki under whatever name the user gave it, makes the tier \`mcp\` when it is connected`
      : "No vault connector is named. A connected MCP server that reads and writes the wiki, under whatever name the user gave it, is never used on its tools alone: the probe asks the user once, before the first wiki read or write, and only after a yes the tier is \`mcp\`";
    ctx += `No vault directory here. ${reach}; the probe is \`## Tier\` of the nerdway plugin's \`adapters/vault/mcp.md\`. Then read the sections ${[...ALWAYS].join(", ")} of \`<WIKI>/entities/projects/${slug}.md\` (\`<WIKI>\` as the adapter's \`## Paths\` finds it in the connector vault) with the operation \`page.read-section\` of that adapter, one section at a time, by the heading path \`<H1>::<Section>\`, where \`<H1>\` is the page's H1 text from the document map (\`page.read\`), not the slug. Without one the tier stays \`none\` and the wiki is unreachable for this session.\n`;
  } else {
    ctx += "## Project not yet in nerdbrain wiki\n\n";
    ctx += `No page at \`entities/projects/${slug}.md\` in the wiki directory \`${options.vault}\` yet. Build understanding during the session and, when a write trigger fires (the nerdway plugin's \`${TRIGGERS_FILE}\`), invoke the \`nerdbrain-wiki\` skill to create it.\n`;
  }
  const nudge = drainNudge(options);
  const body = rstripNewlines(enforceBudget(ctx, options.budget, pagePath));
  return nudge.length > 0 ? `${body}\n\n${nudge}` : body;
}

export function renderSession(options: SessionOptions): string {
  return sessionJson(buildContext(options));
}

export function renderSessionOutput(options: SessionOptions, runtime: Runtime): string {
  if (runtime === "cursor") return renderSession(options);
  return renderContextOutput(buildContext(options), "claude", { event: "SessionStart" });
}

export function projectDirectory(raw: string, cwd: string): string {
  if (raw.trim().length === 0) return cwd;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return cwd;
    const input = parsed as { cwd?: unknown; workspace_roots?: unknown };
    if (typeof input.cwd === "string" && input.cwd.length > 0) return input.cwd;
    const roots = input.workspace_roots;
    if (Array.isArray(roots) && typeof roots[0] === "string" && roots[0].length > 0) return roots[0];
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  return cwd;
}

function budgetFrom(value: string | undefined): number {
  if (value === undefined || value.length === 0) return 8192;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) return 8192;
  return parsed;
}

/** True when the project has a config file in its location (user or repo strategy). */
export function projectConfigured(projectDir: string, env: NodeJS.ProcessEnv, home: string, aliasesPath: string): boolean {
  const location = projectConfigLocation(projectDir, env, { home, aliasesPath });
  return hasProjectConfigPath(location) && existsSync(location.path);
}

function drainProbe(projectDir: string, env: NodeJS.ProcessEnv, home: string, runtime: Runtime, aliasesPath: string): DrainProbe {
  const drainDir = join(cacheDir(env, home), "drain");
  const slug = resolveSlugMovingFile(projectDir, { aliasesPath }, drainDir, ".stamp");
  return {
    workstation: detectMachine({ env, host: runtime === "cursor" ? "cursor" : "claude-code" }).kind === "workstation",
    configured: projectConfigured(projectDir, env, home, aliasesPath),
    stampPath: join(drainDir, `${slug}.stamp`),
    now: Date.now(),
  };
}

function sessionVault(projectDir: string, env: NodeJS.ProcessEnv, home: string): { vault: string; connector: string | null; enabled: boolean } {
  const result = resolveVault(projectDir, env, { home });
  if (result.status === "ok") return { vault: result.path, connector: result.connector, enabled: result.enabled };
  return { vault: join(resolveConfigDir(env, process.platform, home), "wiki"), connector: null, enabled: false };
}

const invoked = process.argv[1];
if (invoked !== undefined && import.meta.url === pathToFileURL(resolve(invoked)).href) {
  const raw = readFileSync(0, "utf8");
  const home = homedir();
  const args = process.argv.slice(2);
  const runtime: Runtime = args[args.indexOf("--runtime") + 1] === "cursor" ? "cursor" : "claude";
  const projectDir = projectDirectory(raw, process.cwd());
  const configDir = resolveConfigDir(process.env, process.platform, home);
  const legacyMoved = migrateLegacyProjectConfigs(configDir);
  const aliasesPath = process.env.NERDBRAIN_ALIASES ?? join(home, ".claude", "nerdbrain.aliases");
  const options: SessionOptions = {
    ...sessionVault(projectDir, process.env, home),
    drain: drainProbe(projectDir, process.env, home, runtime, aliasesPath),
    aliasesPath,
    killSwitchPath: join(home, ".claude", "nerdbrain.disabled"),
    budget: budgetFrom(process.env.NERDBRAIN_INJECT_BUDGET),
    projectDir,
  };
  process.stdout.write(renderSessionOutput(options, runtime));
}
