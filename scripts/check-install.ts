import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CACHE_FILE,
  detectVersionDrift,
  findSkillCopies,
  renderHookOutput,
  resolveReleaseVersion,
  type Finding,
  type Runtime,
  type SkillDot,
  type SkillEntry,
} from "./lib/install-check.ts";

const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

function runtimeFromArgs(argv: string[]): Runtime {
  const index = argv.indexOf("--runtime");
  return argv[index + 1] === "cursor" ? "cursor" : "claude";
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  return raw;
}

function projectDir(stdin: string): string {
  try {
    const input = JSON.parse(stdin) as { cwd?: unknown; workspace_roots?: unknown };
    if (typeof input.cwd === "string" && input.cwd.length > 0) return input.cwd;
    const roots = input.workspace_roots;
    if (Array.isArray(roots) && typeof roots[0] === "string" && roots[0].length > 0) return roots[0];
  } catch {
    return process.cwd();
  }
  return process.cwd();
}

function installedVersion(): string {
  const manifest = JSON.parse(readFileSync(join(pluginRoot, ".claude-plugin", "plugin.json"), "utf8")) as {
    version: string;
  };
  return manifest.version;
}

function cacheDir(): string {
  if (process.env.NERDWAY_CACHE_DIR) return process.env.NERDWAY_CACHE_DIR;
  if (process.env.CLAUDE_PLUGIN_DATA) return process.env.CLAUDE_PLUGIN_DATA;
  return join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "nerdway");
}

async function releaseVersion(): Promise<string | null> {
  const cacheFile = join(cacheDir(), CACHE_FILE);
  const { version, cacheWrite } = await resolveReleaseVersion({
    env: process.env,
    readCache: () => (existsSync(cacheFile) ? readFileSync(cacheFile, "utf8") : null),
    now: Date.now(),
    fetchImpl: fetch,
  });
  if (cacheWrite !== null) writeCache(cacheFile, cacheWrite);
  return version;
}

function writeCache(cacheFile: string, text: string): void {
  try {
    mkdirSync(dirname(cacheFile), { recursive: true });
    writeFileSync(cacheFile, text);
  } catch {
    return;
  }
}

type SkillDir = { dir: string; dot?: SkillDot };

const SKILL_DOTS: SkillDot[] = [".claude", ".cursor", ".agents"];

function skillDirs(project: string): SkillDir[] {
  const override = process.env.NERDWAY_SKILL_DIRS;
  if (override !== undefined) {
    return override
      .split(delimiter)
      .filter((dir) => dir.length > 0)
      .map((dir) => ({ dir }));
  }
  const home = homedir();
  return SKILL_DOTS.flatMap((dot) => [
    { dir: join(home, dot, "skills"), dot },
    { dir: join(project, dot, "skills"), dot },
  ]);
}

function skillEntries(dirs: SkillDir[]): SkillEntry[] {
  const entries: SkillEntry[] = [];
  for (const { dir, dot } of dirs) {
    if (!existsSync(dir)) continue;
    for (const child of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, child.name);
      const skillFile = join(path, "SKILL.md");
      if (!existsSync(skillFile)) continue;
      entries.push({ path, text: readFileSync(skillFile, "utf8"), dot });
    }
  }
  return entries;
}

function currentSkillNames(): string[] {
  return readdirSync(join(pluginRoot, "skills"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

async function main(): Promise<void> {
  const runtime = runtimeFromArgs(process.argv.slice(2));
  const project = projectDir(await readStdin());

  const findings: Finding[] = [];
  const drift = detectVersionDrift(installedVersion(), await releaseVersion());
  if (drift) findings.push(drift);
  findings.push(...findSkillCopies(skillEntries(skillDirs(project)), currentSkillNames(), runtime));

  const output = renderHookOutput(findings, runtime, pluginRoot);
  if (output.length > 0) process.stdout.write(`${output}\n`);
}

main().catch(() => undefined);
